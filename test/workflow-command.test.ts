import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { uninstall, workflow } from "../src/commands/workflow";
import { setWorkflowInConfig } from "../src/config";
import { changesUrl } from "../src/find-workflow";
import { createTask, readTask, saveTask } from "../src/state";
import {
	demoProject,
	git,
	initRepo,
	marketplace,
	restoreEnv,
	tmp,
	writeTree,
} from "./helpers";

const AGENT = "---\nname: security\nrole: Checks security\n---\nYou check.\n";

describe("setWorkflowInConfig", () => {
	test("replaces the workflow line and keeps the rest of the file", () => {
		const dir = tmp();
		writeTree(dir, {
			"c.yaml": "# my config\nbase_branch: main\nworkflow: ./old   # comment\n",
		});
		setWorkflowInConfig(join(dir, "c.yaml"), "team");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"# my config\nbase_branch: main\nworkflow: team\n",
		);
	});

	test("adds the workflow line when missing", () => {
		const dir = tmp();
		writeTree(dir, { "c.yaml": "base_branch: main\n" });
		setWorkflowInConfig(join(dir, "c.yaml"), "./p");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"workflow: ./p\nbase_branch: main\n",
		);
	});
});

describe("factory workflow", () => {
	test("a local folder is checked, and the project's workflow stays as it is", () => {
		const { root, home } = demoProject({
			"workflows/house/agents/security.md": AGENT,
			"workflows/house/agents/builder.md":
				"---\nname: builder\nrole: Builds\n---\nx\n",
		});
		const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const out = workflow({ cwd: root, home }, "workflows/house");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			before,
		);
		expect(out).toContain("workflow: house\n");
		expect(out).toContain("default: false\n");
		expect(out).toContain("# Workflow house ready");
		expect(out).toContain(
			'Run a task with it: `/factory workflow ./workflows/house "<request>"`',
		);
		expect(out).toContain(
			"The project's workflow is unchanged. To make this one the project's workflow: `factory workflow ./workflows/house --default`.",
		);
		expect(out).toContain(
			"- agents/builder.md (replaces the default workflow's)",
		);
		expect(out).toContain("- agents/security.md");
		expect(out).toContain("Everything else comes from the default workflow");
	});

	test("--default selects a local folder in the config as a relative path", () => {
		const { root, home } = demoProject({
			"workflows/house/agents/security.md": AGENT,
		});
		const out = workflow({ cwd: root, home }, "workflows/house", {
			makeDefault: true,
		});
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: ./workflows/house\n",
		);
		expect(out).toContain("default: true\n");
		expect(out).toContain(
			"Selected in .factory/config.yaml: `workflow: ./workflows/house`.",
		);
	});

	test("a git repo is cloned into ~/.factory/workflows, without changing the project's workflow", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "team-workflow"), {
			"agents/security.md": AGENT,
		});
		const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const out1 = workflow({ cwd: root, home }, `file://${source}`);
		expect(
			existsSync(join(home, "workflows/team-workflow/agents/security.md")),
		).toBe(true);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			before,
		);
		expect(out1).toContain(
			'Run a task with it: `/factory workflow team-workflow "<request>"`',
		);

		writeTree(source, {
			"reviews.yaml": "reviews:\n  - id: t\n    script: echo ok\n",
		});
		git(source, "add", "-A");
		git(source, "commit", "-q", "-m", "reviews");
		const out = workflow({ cwd: root, home }, `file://${source}`);
		expect(existsSync(join(home, "workflows/team-workflow/reviews.yaml"))).toBe(
			true,
		);
		expect(out).toContain("updated");
	});

	test("--default selects a git workflow by its name", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "team-workflow"), {
			"agents/security.md": AGENT,
		});
		workflow({ cwd: root, home }, `file://${source}`, { makeDefault: true });
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: team-workflow\n",
		);
	});

	test.each([
		[
			{ "p/README.md": "x" },
			/is not a workflow: none of process.yaml, reviews.yaml, agents\//,
		],
		[
			{ "p/process.yaml": "steps: []\n" },
			/p\/process.yaml: the process must have at least one step/,
		],
		[
			{ "p/process.yaml": "steps:\n  - id: a\n    agent: ghost\n" },
			/step a: unknown agent: ghost/,
		],
		[
			{ "p/reviews.yaml": "reviews:\n  - id: a\n" },
			/review a: script or command is required/,
		],
		[
			{
				"p/process.yaml": "steps:\n  - id: a\n    reviews: ux.yaml\n",
				"p/ux.yaml": "reviews:\n  - id: r\n",
			},
			/p\/ux.yaml: review r: script or command is required/,
		],
		[
			{ "p/process.yaml": "steps:\n  - id: a\n    reviews: absent.yaml\n" },
			/step a: reviews file not found: absent.yaml/,
		],
		[{ "p/agents/x.md": "no header" }, /x.md: missing YAML header/],
	])(
		"refuses an invalid workflow without touching the config (%#)",
		(files, message) => {
			const { root, home } = demoProject(files as Record<string, string>);
			const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
			expect(() => workflow({ cwd: root, home }, "./p")).toThrow(message);
			expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
				before,
			);
		},
	);

	test("refuses to mix two repos of the same name", () => {
		const { root, home } = demoProject();
		const files = { "agents/security.md": AGENT };
		const a = initRepo(join(tmp(), "team-workflow"), files);
		const b = initRepo(join(tmp(), "team-workflow"), files);
		workflow({ cwd: root, home }, `file://${a}`);
		expect(() => workflow({ cwd: root, home }, `file://${b}`)).toThrow(
			`team-workflow is already installed from file://${a}`,
		);
	});

	test("refuses a missing folder", () => {
		const { root, home } = demoProject();
		expect(() => workflow({ cwd: root, home }, "./absent")).toThrow(
			/workflow not found: .\/absent/,
		);
	});
});

describe("finding a workflow by its name", () => {
	const before = process.env.FACTORY_MARKETPLACE_URL;
	afterEach(() => {
		restoreEnv("FACTORY_MARKETPLACE_URL", before);
	});
	const STEPS = "steps:\n  - id: draw\n    agent: spec\n";
	const repo = (name = "factory-workflow-web", files = {}) =>
		`file://${initRepo(join(tmp(), name), { "process.yaml": STEPS, ...files })}`;
	const market = (repos: Record<string, string>) => {
		process.env.FACTORY_MARKETPLACE_URL = marketplace(repos);
	};

	test("the project's workflows folder comes first, without asking the marketplace", () => {
		const { root, home } = demoProject({ "workflows/web/process.yaml": STEPS });
		writeTree(home, { "workflows/web/process.yaml": STEPS });
		market({ "acme/factory-workflow-web": "file:///absent" });
		const out = workflow({ cwd: root, home }, "web");
		expect(out).toContain("origin: local\n");
		expect(out).toContain('`/factory workflow ./workflows/web "<request>"`');
	});

	test("then the installed ones, as they are", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": STEPS });
		const out = workflow({ cwd: root, home }, "web");
		expect(out).toContain("origin: local\n");
		expect(out).toContain('`/factory workflow web "<request>"`');
	});

	test("then the marketplace: downloads factory-workflow-<name> and says from where", () => {
		const { root, home } = demoProject();
		const url = repo();
		market({
			"acme/factory-workflow-web": url,
			"acme/factory-workflow-web-audit": "file:///absent",
		});
		const out = workflow({ cwd: root, home }, "web");
		expect(out).toContain("origin: downloaded\n");
		expect(out).toContain(`source: ${url}\n`);
		expect(
			existsSync(join(home, "workflows/factory-workflow-web/process.yaml")),
		).toBe(true);
	});

	test("factory start downloads it too, and says from where", () => {
		const { root, home } = demoProject();
		const url = repo();
		market({ "acme/factory-workflow-web": url });
		const ctx = { cwd: root, home };
		const out = start(ctx, "request", "feat/x", undefined, "web");
		expect(out).toContain("step: draw\n");
		expect(out).toContain(`## Workflow\n\nDownloaded web from ${url}`);
		expect(readTask(home, "demo", "feat/x")?.workflow_ref).toBe("web");
	});

	test("the workflow named by the config is downloaded at the first task", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\n",
		});
		market({ "acme/factory-workflow-web": repo() });
		const out = start({ cwd: root, home }, "request", "feat/x");
		expect(out).toContain("step: draw\n");
	});

	// Review fix: a clone named default could never be chosen by name.
	test("a git repo named default is refused: the name is the built-in workflow's", () => {
		const { root, home } = demoProject();
		const url = `file://${initRepo(join(tmp(), "default"), { "process.yaml": DRAW })}`;
		expect(() => workflow({ cwd: root, home }, url)).toThrow(
			/default always names the built-in workflow/,
		);
		expect(existsSync(join(home, "workflows/default"))).toBe(false);
	});

	test("a task started with a git URL keeps the installed workflow", () => {
		const { root, home } = demoProject();
		start({ cwd: root, home }, "request", "feat/x", undefined, repo());
		expect(readTask(home, "demo", "feat/x")?.workflow_ref).toBe("web");
	});

	test("not found anywhere: tells the agent to ask the developer for the git URL", () => {
		const { root, home } = demoProject();
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(
			/workflow not found: web .*marketplace[\s\S]*Ask the developer for its git URL/,
		);
	});

	test("not found, in a terminal: asks for the URL and installs it", () => {
		const { root, home } = demoProject();
		const url = repo("my-flow");
		const asked: string[] = [];
		const out = workflow({ cwd: root, home }, "web", {
			ask: (question) => {
				asked.push(question);
				return url;
			},
		});
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain("web");
		expect(out).toContain("workflow: my-flow\n");
	});

	test("no answer in the terminal stops there", () => {
		const { root, home } = demoProject();
		expect(() =>
			workflow({ cwd: root, home }, "web", { ask: () => null }),
		).toThrow(/workflow not found: web/);
	});

	test("several repos of that name: lists them and downloads none", () => {
		const { root, home } = demoProject();
		const [a, b] = [repo(), repo()];
		market({ "acme/factory-workflow-web": a, "other/factory-workflow-web": b });
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(
			`- acme/factory-workflow-web: ${a}\n- other/factory-workflow-web: ${b}`,
		);
		expect(existsSync(join(home, "workflows"))).toBe(false);
	});

	test("an unreachable marketplace is not reported as an unknown workflow", () => {
		const { root, home } = demoProject();
		process.env.FACTORY_MARKETPLACE_URL = "file:///absent.json";
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(
			/the marketplace could not be searched/,
		);
	});

	test("an invalid downloaded workflow is not kept", () => {
		const { root, home } = demoProject();
		market({
			"acme/factory-workflow-web": repo(undefined, {
				"process.yaml": "steps: []\n",
			}),
		});
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(/at least one/);
		expect(existsSync(join(home, "workflows/factory-workflow-web"))).toBe(
			false,
		);
	});
});

describe("a newer version of a downloaded workflow", () => {
	const STEPS = "steps:\n  - id: draw\n    agent: spec\n";
	/** A project with the workflow web installed, then changed in its repo. */
	function outdated() {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "factory-workflow-web"), {
			"process.yaml": STEPS,
		});
		const ctx = { cwd: root, home };
		workflow(ctx, `file://${source}`);
		writeTree(source, { "process.yaml": STEPS.replace("draw", "sketch") });
		git(source, "commit", "-q", "-am", "sketch");
		const dir = join(home, "workflows/factory-workflow-web");
		const steps = () => readFileSync(join(dir, "process.yaml"), "utf8");
		return { ctx, source, dir, steps };
	}

	test("starts nothing and tells the agent to ask, with the link to the repo", () => {
		const { ctx, source, steps } = outdated();
		const run = () => start(ctx, "request", "feat/x", undefined, "web");
		expect(run).toThrow(/workflow web has an update/);
		expect(run).toThrow(`See the changes: file://${source}`);
		expect(run).toThrow(/Ask the developer[\s\S]*--update[\s\S]*--no-update/);
		expect(readTask(ctx.home, "demo", "feat/x")).toBeNull();
		expect(steps()).toContain("draw");
	});

	test("--update pulls it, then starts the task", () => {
		const { ctx, source } = outdated();
		const out = start(ctx, "request", "feat/x", undefined, "web", {
			update: true,
		});
		expect(out).toContain("step: sketch\n");
		expect(out).toContain(`Updated web from file://${source}`);
	});

	test("--no-update keeps the installed version", () => {
		const { ctx } = outdated();
		const out = start(ctx, "request", "feat/x", undefined, "web", {
			update: false,
		});
		expect(out).toContain("step: draw\n");
	});

	test("checks without a request too", () => {
		const { ctx } = outdated();
		expect(() => workflow(ctx, "web")).toThrow(/has an update/);
		expect(workflow(ctx, "web", { update: true })).toContain(
			"origin: updated\n",
		);
		expect(workflow(ctx, "web")).toContain("origin: local\n");
	});

	test.each([
		["y", "sketch"],
		["", "draw"],
	])("in a terminal, asks the developer: answer %p", (answer, step) => {
		const { ctx, source, steps } = outdated();
		const asked: string[] = [];
		workflow(ctx, "web", {
			ask: (question) => {
				asked.push(question);
				return answer;
			},
		});
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain(`file://${source}`);
		expect(steps()).toContain(step);
	});

	test("a workflow with commits of its own on top of the latest is up to date", () => {
		const { ctx, dir } = outdated();
		workflow(ctx, "web", { update: true });
		git(dir, "config", "user.email", "test@example.com");
		git(dir, "config", "user.name", "Test");
		git(dir, "config", "commit.gpgsign", "false");
		git(dir, "commit", "-q", "--allow-empty", "-m", "mine");
		expect(workflow(ctx, "web")).toContain("origin: local\n");
	});

	test("an unreachable repo does not block the installed workflow", () => {
		const { ctx, dir } = outdated();
		git(dir, "remote", "set-url", "origin", "file:///absent");
		expect(workflow(ctx, "web")).toContain("origin: local\n");
	});

	test("the project's own workflow starts without this check", () => {
		const { ctx } = outdated();
		setWorkflowInConfig(join(ctx.cwd, ".factory/config.yaml"), "web");
		expect(start(ctx, "request", "feat/x")).toContain("step: draw\n");
	});
});

describe("changesUrl", () => {
	test.each([
		[
			"https://github.com/Acme/flow.git",
			"https://github.com/Acme/flow/compare/a1...b2",
		],
		[
			"git@github.com:Acme/flow.git",
			"https://github.com/Acme/flow/compare/a1...b2",
		],
		[
			"https://token@github.com/Acme/flow",
			"https://github.com/Acme/flow/compare/a1...b2",
		],
		["git@git.acme.com:team/flow.git", "https://git.acme.com/team/flow"],
		["file:///tmp/flow", "file:///tmp/flow"],
	])("%s", (url, link) => {
		expect(changesUrl(url, "a1", "b2")).toBe(link);
	});
});

// Spec: AC-1 (`factory workflow <name> "<request>"` starts a task too, and proposes
// the worktrees to clean up the same way).
test("starting a task with another workflow shows the worktrees to clean up too", () => {
	const { root, home } = demoProject();
	writeTree(home, {
		"workflows/audit/process.yaml": "steps:\n  - id: audit\n    agent: spec\n",
	});
	const ctx = { cwd: root, home };
	const open = () => "open" as const;
	start(ctx, "old request", "feat/old", undefined, undefined, {
		prState: open,
	});
	const old = readTask(home, "demo", "feat/old");
	if (!old) throw new Error("missing task");
	saveTask(home, old, new Date(Date.now() - 20 * 24 * 60 * 60 * 1000));

	const out = start(ctx, "audit the API", "audit/api", undefined, "audit", {
		prState: open,
	});
	expect(out).toContain("step: audit\n");
	expect(out).toContain("\ncleanup: 1\n");
	expect(out).toContain("## Worktrees to clean up");
	expect(out).toContain("feat/old");
});

const DRAW = "steps:\n  - id: draw\n    agent: spec\n";

// Spec: AC-15 (--global makes it the machine default; output says so and gives the file).
describe("factory workflow --global", () => {
	test("writes the machine default; the output says so and names the file", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		const out = workflow({ cwd: root, home }, "web", { makeGlobal: true });
		const file = join(home, "config.yaml");
		expect(readFileSync(file, "utf8")).toBe("workflow: web\n");
		expect(out).toContain("global: true\n");
		expect(out).toContain("default: false\n");
		expect(out).toContain(`machine_config: ${file}\n`);
		expect(out).toContain(
			`Selected for this machine in ${file}: \`workflow: web\`.`,
		);
	});

	test("with --default too, both files are written and named", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		const out = workflow({ cwd: root, home }, "web", {
			makeDefault: true,
			makeGlobal: true,
		});
		expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe(
			"workflow: web\n",
		);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: web\n",
		);
		expect(out).toContain("Selected in .factory/config.yaml: `workflow: web`.");
		expect(out).toContain(
			`Selected for this machine in ${join(home, "config.yaml")}: \`workflow: web\`.`,
		);
	});

	// Spec: AC-4c, AC-15 (plan T26): one target that fails names its file; the other is still written.
	test("with --default too, a project config that cannot be written: the error names it, the machine default is written", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": DRAW,
			"config.yaml": "workflow: default\n",
		});
		const file = join(root, ".factory/config.yaml");
		chmodSync(file, 0o444);
		try {
			expect(() =>
				workflow({ cwd: root, home }, "web", {
					makeDefault: true,
					makeGlobal: true,
				}),
			).toThrow(file);
		} finally {
			chmodSync(file, 0o644);
		}
		expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe(
			"workflow: web\n",
		);
		expect(readFileSync(file, "utf8")).toBe("base_branch: main\n");
	});

	// Spec: AC-7, AC-15: the workflow is checked once, before either file is written.
	test("with --default too, an invalid workflow writes neither file", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/bad/process.yaml": "steps: []\n" });
		const file = join(root, ".factory/config.yaml");
		const before = readFileSync(file, "utf8");
		expect(() =>
			workflow({ cwd: root, home }, "bad", {
				makeDefault: true,
				makeGlobal: true,
			}),
		).toThrow(/bad\/process\.yaml: the process must have at least one step/);
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
		expect(readFileSync(file, "utf8")).toBe(before);
	});

	// Review round 2: the machine refusal fails only the machine, and does not advise --default.
	test("with --default too, a project's own workflow is written for the project and refused for the machine", () => {
		const { root, home } = demoProject({
			"workflows/house/process.yaml": DRAW,
		});
		const file = join(root, ".factory/config.yaml");
		let error = "";
		try {
			workflow({ cwd: root, home }, "house", {
				makeDefault: true,
				makeGlobal: true,
			});
		} catch (e) {
			error = (e as Error).message;
		}
		expect(error).toContain("cannot be the machine default");
		expect(error).not.toContain("with --default");
		expect(error).toContain(
			`${file} was written: \`workflow: ./workflows/house\`.`,
		);
		expect(readFileSync(file, "utf8")).toBe(
			"workflow: ./workflows/house\nbase_branch: main\n",
		);
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
	});

	test("without it, the header says global: false and the machine config is untouched", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		const out = workflow({ cwd: root, home }, "web", { makeDefault: true });
		expect(out).toContain("global: false\n");
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
	});

	// Spec: AC-14 (pins the open tasks before writing a new default, from the CLI too).
	test("an open task without workflow_ref keeps its workflow", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		createTask(home, {
			project: "demo",
			project_root: root,
			branch: "feat/old",
			request: "x",
			workflow: "default",
			progress: { step: "spec", status: "active", failed_reviews: 0 },
			task_dir: join(home, "worktrees/demo/feat/old"),
			worktrees: [],
			last_report: null,
		});
		workflow({ cwd: root, home }, "web", { makeGlobal: true });
		expect(readTask(home, "demo", "feat/old")?.workflow_ref).toBe("default");
	});
});

// Spec: AC-13 (factory workflow <name> --uninstall: same checks, Markdown with a YAML header).
describe("factory workflow --uninstall", () => {
	test("says what was deleted", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		const out = uninstall({ cwd: root, home }, "web");
		expect(out).toStartWith("---\ntype: workflow\nuninstalled: web\n");
		expect(out).toContain(`folder: ${join(home, "workflows/web")}\n`);
		expect(out).not.toContain("## Warnings");
		expect(existsSync(join(home, "workflows/web"))).toBe(false);
	});

	test("lists the warnings, such as a project config it could not read", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: [web\n",
		});
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		createTask(home, {
			project: "demo",
			project_root: root,
			branch: "feat/old",
			request: "x",
			workflow: "web",
			progress: { step: "draw", status: "done", failed_reviews: 0 },
			task_dir: join(home, "worktrees/demo/feat/old"),
			worktrees: [],
			last_report: null,
		});
		const out = uninstall({ cwd: home, home }, "web");
		expect(out).toContain("## Warnings");
		expect(out).toContain(join(root, ".factory/config.yaml"));
	});

	test("refused for the default of the project it runs in, even without a task", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\n",
		});
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		const file = join(root, ".factory/config.yaml");
		expect(() => uninstall({ cwd: root, home }, "web")).toThrow(
			`web is the default of demo (${file}): change the default of demo in ${file} first`,
		);
		expect(existsSync(join(home, "workflows/web"))).toBe(true);
	});

	test("a refusal says why, with the same message as the dashboard", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/web/process.yaml": DRAW,
		});
		expect(() => uninstall({ cwd: root, home }, "web")).toThrow(
			`web is the machine default (${join(home, "config.yaml")}): clear or change the machine default first`,
		);
	});
});
