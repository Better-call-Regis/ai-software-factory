import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { installSkill } from "../src/skill";
import { createTask, readTask, saveTask } from "../src/state";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

const CLI = join(import.meta.dir, "../src/cli.ts");

function run(
	args: string[],
	cwd: string,
	home: string,
	extra: Record<string, string> = {},
) {
	const env: Record<string, string | undefined> = {
		...process.env,
		FACTORY_HOME: home,
		FACTORY_CLAUDE_DIR: join(home, "claude"),
		// No GitHub call in tests: the latest release is the running version.
		FACTORY_LATEST_VERSION: pkg.version,
		...extra,
	};
	for (const name of Object.keys(env))
		if (/^(CLAUDECODE|OPENCODE|CODEX_)/.test(name) && !(name in extra))
			delete env[name];
	const proc = Bun.spawnSync(["bun", CLI, ...args], { cwd, env });
	return {
		code: proc.exitCode,
		out: proc.stdout.toString(),
		err: proc.stderr.toString(),
	};
}

function project(config = "max_failed_reviews: 10\n") {
	const root = join(tmp(), "demo");
	writeTree(root, { ".factory/config.yaml": config });
	return root;
}

const task = (
	branch: string,
	step: string,
	status = "active",
	failed_reviews = 0,
	name = "demo",
) => ({
	project: name,
	project_root: `/src/${name}`,
	branch,
	request: `request ${branch}`,
	workflow: "default",
	progress: { step, status, failed_reviews } as never,
	task_dir: `/w/${name}/${branch}`,
	worktrees: [],
	last_report: null,
});

describe("factory status", () => {
	test("without a task, says so in a Markdown document with a header", () => {
		const r = run(["status"], project(), tmp());
		expect(r.code).toBe(0);
		expect(r.out).toBe(
			"---\nproject: demo\nworkflow: default\ntasks: 0\n---\n# Tasks of demo\n\nNo open task.\n",
		);
	});

	test("lists the project's open tasks with their step and failed reviews", () => {
		const home = tmp();
		createTask(
			home,
			task("feat/a", "build", "active", 3),
			new Date("2026-12-16T10:00:00Z"),
		);
		createTask(
			home,
			task("feat/b", "build", "blocked", 10),
			new Date("2026-12-16T11:00:00Z"),
		);
		createTask(
			home,
			task("feat/c", "pr", "done"),
			new Date("2026-12-16T12:00:00Z"),
		);
		createTask(home, task("feat/d", "spec", "active", 0, "autre"));
		const r = run(["status"], project(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("tasks: 2\n");
		expect(r.out).toContain(
			[
				"| Branch | Workflow | Step | Status | Failed reviews | Title |",
				"| --- | --- | --- | --- | --- | --- |",
				"| feat/b | default | build | blocked: the developer decides whether to continue | 10/10 | request feat/b |",
				"| feat/a | default | build | in progress | 3/10 | request feat/a |",
			].join("\n"),
		);
	});

	test("outside a project, lists the tasks of all projects", () => {
		const home = tmp();
		createTask(home, task("feat/a", "build"));
		createTask(home, task("feat/d", "spec", "active", 0, "autre"));
		const r = run(["status"], tmp(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("project: null\n");
		expect(r.out).toContain("| Project | Branch |");
		expect(r.out).toContain("| autre | feat/d | default | spec |");
	});

	test("an invalid config gives a readable error and exit code 1", () => {
		const r = run(["status"], project("unknown: 1\n"), tmp());
		expect(r.code).toBe(1);
		expect(r.err).toContain("unknown key: unknown");
	});
});

describe("factory", () => {
	test("--version prints the version", () => {
		expect(run(["--version"], tmp(), tmp()).out.trim()).toMatch(
			/^\d+\.\d+\.\d+$/,
		);
	});

	test("an unknown command prints the help and exit code 2", () => {
		const r = run(["bogus"], tmp(), tmp());
		expect(r.code).toBe(2);
		expect(r.err).toContain("unknown command: bogus");
		expect(r.err).toContain("factory status");
	});

	test("start, step and done chain from the terminal", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: ./p\n",
			"p/process.yaml":
				"steps:\n  - id: build\n    agent: builder\n  - id: doc\n    agent: spec\n",
		});
		const s = run(
			["start", "add a PDF export", "--branch", "feat/x"],
			root,
			home,
		);
		expect(s.err).toBe("");
		expect(s.code).toBe(0);
		expect(s.out).toContain("step: build\n");
		expect(run(["step"], root, home).out).toBe(s.out);
		const d = run(["done", "--branch", "feat/x"], root, home);
		expect(d.code).toBe(0);
		expect(d.out).toContain("step: doc\n");
		expect(d.out).toContain("last_step: build\n");
	});

	test("workflow with a request runs the task with that installed workflow, and every later step follows it", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/audit-by-someone/process.yaml":
				"steps:\n  - id: audit\n    agent: spec\n  - id: report\n    agent: pr\n",
			"workflows/team/process.yaml": "steps:\n  - id: draft\n    agent: spec\n",
		});
		const s = run(
			[
				"workflow",
				"audit-by-someone",
				"audit the API",
				"--branch",
				"audit/api",
			],
			root,
			home,
		);
		expect(s.err).toBe("");
		expect(s.out).toContain("step: audit\n");
		const d = run(["done"], root, home);
		expect(d.out).toContain("step: report\n");
		const st = run(["status"], root, home);
		expect(st.out).toContain("| audit/api | audit-by-someone | report |");
	});

	test("workflow with an unknown name lists the installed workflows, exit code 1", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/team/process.yaml": "steps: []\n" });
		const r = run(
			["workflow", "audit", "request", "--branch", "feat/x"],
			root,
			home,
		);
		expect(r.code).toBe(1);
		expect(r.err).toContain("workflow not found: audit ");
		expect(r.err).toContain(join(home, "workflows"));
		expect(r.err).toContain("Installed: team.");
	});

	// Spec: AC-13 (factory workflow <name> --uninstall, same checks and messages as the dashboard).
	test("workflow --uninstall deletes an installed workflow, in Markdown with a YAML header", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(["workflow", "web", "--uninstall"], root, home);
		expect(r.err).toBe("");
		expect(r.code).toBe(0);
		expect(r.out).toStartWith("---\ntype: workflow\nuninstalled: web\n");
		expect(r.out).toContain(join(home, "workflows/web"));
		expect(existsSync(join(home, "workflows/web"))).toBe(false);
	});

	// Review round 2: the short name finds the folder, and the output names the folder deleted.
	test("workflow <short name> --uninstall deletes the installed folder it names", () => {
		const home = tmp();
		writeTree(home, {
			"workflows/factory-workflow-web/process.yaml":
				"steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(["workflow", "web", "--uninstall"], tmp(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("uninstalled: factory-workflow-web\n");
		expect(r.out).toContain("# Workflow factory-workflow-web uninstalled");
		expect(existsSync(join(home, "workflows/factory-workflow-web"))).toBe(
			false,
		);
	});

	// Beyond the plan: uninstalling needs no project, so it does not start the init.
	test("workflow --uninstall works outside a project", () => {
		const home = tmp();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(["workflow", "web", "--uninstall"], tmp(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("uninstalled: web\n");
		expect(existsSync(join(home, "workflows/web"))).toBe(false);
	});

	test("workflow --uninstall of the machine default is refused with the reason, exit code 1", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(["workflow", "web", "--uninstall"], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toContain(
			`web is the machine default (${join(home, "config.yaml")}): clear or change the machine default first`,
		);
		expect(existsSync(join(home, "workflows/web"))).toBe(true);
	});

	test.each([
		[["--uninstall", "--default"], /--uninstall does not go with --default/],
		[["--uninstall", "--global"], /--uninstall does not go with --global/],
		[["--uninstall", "--update"], /--uninstall does not go with --update/],
		[["a request", "--uninstall"], /--uninstall does not go with a request/],
	])("workflow web %p is refused, nothing deleted", (extra, message) => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(["workflow", "web", ...extra], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toMatch(message);
		expect(existsSync(join(home, "workflows/web"))).toBe(true);
	});

	// Spec: AC-15 (factory workflow <name> --global makes it the machine default).
	test("workflow --global writes the machine default and names the file", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const r = run(["workflow", "web", "--global"], root, home);
		expect(r.err).toBe("");
		expect(r.out).toContain("global: true\n");
		expect(r.out).toContain(`machine_config: ${join(home, "config.yaml")}\n`);
		expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe(
			"workflow: web\n",
		);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			before,
		);
	});

	test("workflow --default --global writes both defaults", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(["workflow", "web", "--default", "--global"], root, home);
		expect(r.err).toBe("");
		expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe(
			"workflow: web\n",
		);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: web\n",
		);
	});

	test("workflow --global with a request is refused", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(
			["workflow", "web", "a request", "--branch", "feat/x", "--global"],
			root,
			home,
		);
		expect(r.code).toBe(1);
		expect(r.err).toContain("--global does not go with a request");
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
	});

	test("start keeps the --title", () => {
		const { root, home } = demoProject();
		const r = run(
			[
				"start",
				"a long request",
				"--branch",
				"feat/x",
				"--title",
				"Short title",
			],
			root,
			home,
		);
		expect(r.code).toBe(0);
		expect(readTask(home, "demo", "feat/x")?.title).toBe("Short title");
	});

	test("start without --branch fails with exit code 1", () => {
		const { root, home } = demoProject();
		const r = run(["start", "request"], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toContain("--branch");
	});

	test("approve and feedback from the terminal", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: ./p\n",
			"p/process.yaml":
				"steps:\n  - id: spec\n    agent: spec\n  - id: v\n    human: approve\n  - id: build\n    agent: builder\n",
		});
		run(["start", "request", "--branch", "feat/x"], root, home);
		run(["done"], root, home);
		const f = run(
			["feedback", "add", "a", "case", "--branch", "feat/x"],
			root,
			home,
		);
		expect(f.code).toBe(0);
		expect(f.out).toContain("step: spec\n");
		expect(f.out).toContain("add a case");
		run(["done"], root, home);
		const a = run(["approve"], root, home);
		expect(a.code).toBe(0);
		expect(a.out).toContain("step: build\n");
		const g = run(["feedback", "x"], root, home);
		expect(g.code).toBe(1);
		expect(g.err).toContain("add --goto <step>");
		const q = run(["feedback", "x", "--goto", "spec"], root, home);
		expect(q.code).toBe(0);
		expect(q.out).toContain("outcome: queued\n");
	});

	test("done --pr records the PR URLs", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: ./p\n",
			"p/process.yaml": "steps:\n  - id: pr\n    agent: pr\n",
		});
		run(["start", "request", "--branch", "feat/x"], root, home);
		const wt = join(home, "worktrees/demo/feat/x/demo");
		Bun.spawnSync(["sh", "-c", "echo x > f && git add f && git commit -qm f"], {
			cwd: wt,
		});
		const r = run(["done", "--pr", "https://example.com/pr/1"], root, home);
		expect(r.err).toBe("");
		expect(r.out).toContain("- https://example.com/pr/1");
	});
});

describe("factory workflow", () => {
	test("adds a local workflow from the terminal", () => {
		const { root, home } = demoProject({
			"p/agents/builder.md": "---\nname: builder\nrole: Builds\n---\nx\n",
		});
		const r = run(["workflow", "./p"], root, home);
		expect(r.err).toBe("");
		expect(r.out).toContain("# Workflow p ready");
	});

	test("--default makes it the project's workflow", () => {
		const { root, home } = demoProject({
			"p/agents/builder.md": "---\nname: builder\nrole: Builds\n---\nx\n",
		});
		const r = run(["workflow", "./p", "--default"], root, home);
		expect(r.err).toBe("");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: ./p\n",
		);
	});

	test("an update of a downloaded workflow waits for --update or --no-update", () => {
		const { root, home } = demoProject();
		const steps = "steps:\n  - id: draw\n    agent: spec\n";
		const source = initRepo(join(tmp(), "factory-web"), {
			"process.yaml": steps,
		});
		run(["workflow", `file://${source}`], root, home);
		writeTree(source, { "process.yaml": steps.replace("draw", "sketch") });
		git(source, "commit", "-q", "-am", "sketch");
		const task = (branch: string, ...flags: string[]) =>
			run(
				["workflow", "web", "request", "--branch", branch, ...flags],
				root,
				home,
			);
		const asked = task("feat/a");
		expect(asked.code).toBe(1);
		expect(asked.err).toContain("workflow web has an update");
		expect(readTask(home, "demo", "feat/a")).toBeNull();
		expect(task("feat/a", "--update", "--no-update").err).toContain(
			"--update and --no-update do not go together",
		);
		expect(task("feat/a", "--no-update").out).toContain("step: draw\n");
		expect(task("feat/b", "--update").out).toContain("step: sketch\n");
	});

	test("an unknown command gives the usage", () => {
		const { root, home } = demoProject();
		const r = run(["add-preset", "p"], root, home);
		expect(r.code).toBe(2);
		expect(r.err).toContain("unknown command: add-preset");
	});

	test("without a folder, gives the usage", () => {
		const { root, home } = demoProject();
		const r = run(["workflow"], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toContain("factory workflow <name, folder or git URL>");
	});

	test("with a request, starts a task with that workflow", () => {
		const { root, home } = demoProject({
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const r = run(
			["workflow", "web", "a page", "--branch", "feat/x", "--title", "Page"],
			root,
			home,
		);
		expect(r.err).toBe("");
		expect(r.out).toContain("step: draw\n");
		expect(readTask(home, "demo", "feat/x")).toMatchObject({
			request: "a page",
			title: "Page",
			workflow_ref: "./workflows/web",
		});
	});

	test("--default does not go with a request", () => {
		const { root, home } = demoProject();
		const r = run(["workflow", "web", "a page", "--default"], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toContain("--default");
	});

	test("the old ways point to factory workflow", () => {
		const { root, home } = demoProject();
		for (const old of [
			["add-workflow", "./p"],
			["start", "x", "--branch", "feat/x", "--workflow", "web"],
		]) {
			const r = run(old, root, home);
			expect(r.code).toBe(1);
			expect(r.err).toContain("factory workflow <name, folder or git URL>");
		}
	});
});

describe("factory --init", () => {
	const fakeClaude = () => {
		const dir = tmp();
		const bin = join(dir, "claude");
		writeTree(dir, {
			claude: `#!/bin/sh\nprintf '%s' "$1" > "${dir}/prompt.txt"\n`,
		});
		Bun.spawnSync(["chmod", "+x", bin]);
		return { bin, prompt: join(dir, "prompt.txt") };
	};

	test("inside Claude Code, returns the init prompt and installs the skill", () => {
		const { root, home } = demoProject();
		const r = run(["--init"], root, home, { CLAUDECODE: "1" });
		expect(r.code).toBe(0);
		expect(r.out).toContain("type: init\n");
		expect(r.out).toContain("# factory setup");
		expect(
			Bun.file(join(home, "claude/skills/factory/SKILL.md")).size,
		).toBeGreaterThan(0);
	});

	test("inside Codex or OpenCode, returns the init prompt too", () => {
		const agents: Record<string, string>[] = [
			{ CODEX_THREAD_ID: "019f" },
			{ OPENCODE: "1" },
		];
		for (const agent of agents) {
			const { root, home } = demoProject();
			const r = run(["--init"], root, home, agent);
			expect(r.code).toBe(0);
			expect(r.out).toContain("type: init\n");
		}
	});

	test("in Codex's sandbox, a command that needs more asks to run outside it", () => {
		const { root, home } = demoProject();
		const sandbox = { CODEX_SANDBOX: "seatbelt" };
		const r = run(["run", "--branch", "feat/x"], root, home, sandbox);
		expect(r.code).toBe(1);
		expect(r.err).toContain("Codex's sandbox");
		expect(r.err).toContain("factory run");
		expect(run(["status"], root, home, sandbox).code).toBe(0);
	});

	test("factory ask is for subagents: the orchestrator is sent to factory run", () => {
		const { root, home } = demoProject();
		const r = run(["ask", "Which colour?"], root, home, {
			CODEX_THREAD_ID: "019f",
		});
		expect(r.code).toBe(1);
		expect(r.err).toContain("factory ask is for the subagents");
		expect(r.err).toContain("`factory run`");
		const headless = run(["ask", "Which colour?"], root, home, {
			CODEX_THREAD_ID: "019f",
			FACTORY_HEADLESS: "1",
		});
		expect(headless.err).not.toContain("is for the subagents");
	});

	test("from a terminal, opens a Claude Code session with the prompt", () => {
		const { root, home } = demoProject();
		const claude = fakeClaude();
		const r = run(["--init", "--project"], root, home, {
			FACTORY_CLAUDE_BIN: claude.bin,
		});
		expect(r.code).toBe(0);
		expect(require("node:fs").readFileSync(claude.prompt, "utf8")).toContain(
			"# factory setup",
		);
	});

	test("a command run without a config starts the init", () => {
		const root = join(tmp(), "neuf");
		require("./helpers").initRepo(root);
		const home = tmp();
		const r = run(["start", "request", "--branch", "feat/x"], root, home, {
			CLAUDECODE: "1",
		});
		expect(r.code).toBe(0);
		expect(r.out).toContain("type: init\n");
		expect(r.out).toContain("reason: no factory config found\n");
		const claude = fakeClaude();
		expect(run([], root, home, { FACTORY_CLAUDE_BIN: claude.bin }).code).toBe(
			0,
		);
		expect(require("node:fs").readFileSync(claude.prompt, "utf8")).toContain(
			"factory setup",
		);
	});

	test("workflow without a config starts the init too", () => {
		const root = join(tmp(), "neuf");
		require("./helpers").initRepo(root);
		const r = run(["workflow", "./p"], root, tmp(), { CLAUDECODE: "1" });
		expect(r.out).toContain("reason: no factory config found\n");
	});

	test("without arguments, with a config, prints the help", () => {
		const { root, home } = demoProject();
		expect(run([], root, home).out).toContain("Usage");
	});

	test("a missing coding agent binary gives a readable error", () => {
		const { root, home } = demoProject();
		const r = run(["--init"], root, home, {
			FACTORY_CLAUDE_BIN: "/absent/claude",
		});
		expect(r.code).toBe(1);
		expect(r.err).toContain(
			"cannot start the coding agent /absent/claude (FACTORY_CLAUDE_BIN",
		);
	});
});

describe("update notice", () => {
	const NOTICE =
		"> **Update available:** factory 9.9.9 (installed: " +
		pkg.version +
		"). Run `factory update`.\n\n";

	test("a newer release shows on the first line, before the header", () => {
		const r = run(["status"], project(), tmp(), {
			FACTORY_LATEST_VERSION: "9.9.9",
		});
		expect(r.code).toBe(0);
		expect(r.out.startsWith(`${NOTICE}---\nproject: demo\n`)).toBe(true);
	});

	test("outdated skills show on the first line", () => {
		const home = tmp();
		installSkill(join(home, "claude"));
		writeFileSync(join(home, "claude/skills/factory/SKILL.md"), "old");
		const r = run(["status"], project(), home);
		expect(r.out.split("\n")[0]).toBe(
			"> **Update available:** skills factory. Run `factory update`.",
		);
	});

	test("shows even when the command fails", () => {
		const r = run(["step"], project(), tmp(), {
			FACTORY_LATEST_VERSION: "9.9.9",
		});
		expect(r.code).toBe(1);
		expect(r.out).toBe(NOTICE);
	});

	test("--version and update print no notice", () => {
		const r = run(["--version"], tmp(), tmp(), {
			FACTORY_LATEST_VERSION: "9.9.9",
		});
		expect(r.out).toBe(`${pkg.version}\n`);
	});
});

describe("factory update", () => {
	test("with an up-to-date CLI, installs the skills", () => {
		const home = tmp();
		const r = run(["update"], tmp(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("cli: up to date");
		expect(r.out).toContain("skills: installed");
		expect(r.out).toContain("factory step");
	});

	test("run from source, says to pull instead of replacing anything", () => {
		const r = run(["update"], tmp(), tmp(), {
			FACTORY_LATEST_VERSION: "9.9.9",
		});
		expect(r.code).toBe(0);
		expect(r.out).toContain("cli: from source");
	});
});

describe("factory clean", () => {
	// Spec: AC-7 (new command in the CLI usage).
	test("is in the usage", () => {
		const r = run(["--help"], tmp(), tmp());
		expect(r.out).toContain("factory clean [<branch>…]");
	});

	// TEST-35. Spec: AC-9b (factory clean takes no option: it fails before listing or
	// removing anything, naming the option and the right form).
	test("refuses any option, naming it, and neither lists nor removes", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "base_branch: main\ncleanup_after_days: 0\n",
		});
		expect(
			run(["start", "request", "--branch", "feat/x"], root, home).code,
		).toBe(0);
		const worktree = join(home, "worktrees/demo/feat/x/demo");
		const before = readFileSync(join(home, "tasks/demo/feat%2Fx.json"), "utf8");

		for (const [option, name] of [
			["--branch", "--branch"],
			["--foo=1", "--foo"],
		] as const) {
			const r = run(["clean", option, "feat/x"], root, home);
			expect(r.code).not.toBe(0);
			expect(r.err).toContain(
				`factory clean takes no option ${name}: name the branches as arguments, e.g. factory clean feat/x`,
			);
			expect(r.out).not.toContain("type: cleanup");
			expect(existsSync(worktree)).toBe(true);
			expect(readFileSync(join(home, "tasks/demo/feat%2Fx.json"), "utf8")).toBe(
				before,
			);
		}
	});

	// Spec: AC-9 and AC-11 (an unknown branch is refused, exit code non-zero).
	test("an unknown branch exits non-zero with the reason", () => {
		const { root, home } = demoProject();
		const r = run(["clean", "feat/nope"], root, home);
		expect(r.code).toBe(1);
		expect(r.out).toContain("failed: 1");
		expect(r.out).toContain("no task on branch feat/nope in demo");
	});

	// Spec: Definitions (PR closed, as `gh` reports it), AC-7; the PR lookup is
	// injectable so no test calls GitHub (Constraints).
	test("asks gh for the PR state: a recent task whose PR is merged is a candidate", () => {
		const { root, home } = demoProject();
		const gh = join(tmp("factory-gh-"), "gh");
		writeFileSync(gh, `#!/bin/sh\necho "$*" >> "${gh}.calls"\necho MERGED\n`);
		Bun.spawnSync(["chmod", "+x", gh]);
		const env = { FACTORY_GH_BIN: gh };
		expect(
			run(["start", "request", "--branch", "feat/a"], root, home, env).code,
		).toBe(0);
		const task = readTask(home, "demo", "feat/a");
		if (!task) throw new Error("missing task");
		saveTask(home, { ...task, prs: ["https://github.com/o/r/pull/7"] });

		const r = run(["clean"], root, home, env);
		expect(r.err).toBe("");
		expect(r.code).toBe(0);
		expect(r.out).toContain("candidates: 1");
		expect(r.out).toContain("feat/a");
		expect(r.out).toContain("PR merged");
		expect(readFileSync(`${gh}.calls`, "utf8")).toContain(
			"pr view https://github.com/o/r/pull/7",
		);
	});
});
