import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { readTask, saveTask, taskFile } from "../src/state";
import { load } from "../src/task";
import {
	demoProject,
	git,
	initRepo,
	marketplace,
	restoreEnv,
	tmp,
	writeTree,
} from "./helpers";

describe("factory start", () => {
	test("creates the task and its worktree on the branch, and returns the first step", () => {
		const { root, home } = demoProject();
		const out = start(
			{ cwd: root, home },
			"add a PDF export",
			"feat/export-pdf",
		);

		const taskDir = join(home, "worktrees/demo/feat/export-pdf");
		const worktree = join(taskDir, "demo");
		expect(git(worktree, "branch", "--show-current")).toBe("feat/export-pdf");
		expect(existsSync(join(worktree, ".factory/config.yaml"))).toBe(true);

		expect(readTask(home, "demo", "feat/export-pdf")).toMatchObject({
			project: "demo",
			project_root: root,
			branch: "feat/export-pdf",
			request: "add a PDF export",
			workflow: "default",
			progress: { step: "spec", status: "active", failed_reviews: 0 },
			task_dir: taskDir,
			worktrees: [{ repo: ".", path: worktree }],
			last_report: null,
		});
		expect(out).toStartWith(
			"---\ntask: feat/export-pdf\nstep: spec\ntype: agent\n",
		);
		expect(out).toContain("# Step: spec");
	});

	test("finds the config from a project subfolder", () => {
		const { root, home } = demoProject({ "src/app.ts": "" });
		start({ cwd: join(root, "src"), home }, "request", "feat/a");
		expect(readTask(home, "demo", "feat/a")).not.toBeNull();
	});

	test.each([
		["", "feat/a", /the request is empty/],
		["request", undefined, /the branch name is required: --branch/],
		["request", "feat a", /invalid branch name/],
	])("refuses invalid input (%p, %p)", (request, branch, message) => {
		const { root, home } = demoProject();
		expect(() => start({ cwd: root, home }, request, branch)).toThrow(message);
	});

	test("refuses a branch that already exists in the repo", () => {
		const { root, home } = demoProject();
		git(root, "branch", "feat/a");
		expect(() => start({ cwd: root, home }, "request", "feat/a")).toThrow(
			/branch feat\/a already exists in demo/,
		);
	});

	test("refuses a project without config", () => {
		expect(() =>
			start({ cwd: tmp(), home: tmp() }, "request", "feat/a"),
		).toThrow(/no factory config found/);
	});

	test("refuses a project that is not a git repo", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "" });
		expect(() =>
			start({ cwd: root, home: tmp() }, "request", "feat/a"),
		).toThrow(/is not a git repo/);
	});

	test("leaves no state and no folder when the worktree fails", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "base_branch: develop\n",
		});
		expect(() => start({ cwd: root, home }, "request", "feat/a")).toThrow(
			/base branch not found: develop/,
		);
		expect(readTask(home, "demo", "feat/a")).toBeNull();
		expect(existsSync(join(home, "worktrees/demo/feat/a"))).toBe(false);
	});

	describe("--workflow", () => {
		const AUDIT =
			"steps:\n  - id: audit\n    agent: spec\n  - id: pr\n    agent: pr\n";
		const TEAM = "steps:\n  - id: draft\n    agent: spec\n";

		function installed() {
			const project = demoProject({
				".factory/config.yaml": "workflow: team\n",
			});
			writeTree(project.home, {
				"workflows/team/process.yaml": TEAM,
				"workflows/audit-by-someone/process.yaml": AUDIT,
			});
			return project;
		}

		test("runs the task with the chosen installed workflow, not the config's", () => {
			const { root, home } = installed();
			const out = start(
				{ cwd: root, home },
				"audit the API",
				"audit/api",
				undefined,
				"audit-by-someone",
			);
			expect(out).toContain("step: audit\n");
			const task = readTask(home, "demo", "audit/api");
			expect(task).toMatchObject({
				workflow: "audit-by-someone",
				workflow_ref: "audit-by-someone",
				progress: { step: "audit" },
			});
			const loaded = load(task as NonNullable<typeof task>, home);
			expect(loaded.workflow.name).toBe("audit-by-someone");
			expect(loaded.process.steps.map((s) => s.id)).toEqual(["audit", "pr"]);
		});

		test("without it, the task follows the config's workflow", () => {
			const { root, home } = installed();
			start({ cwd: root, home }, "request", "feat/a");
			const task = readTask(home, "demo", "feat/a");
			expect(task?.workflow).toBe("team");
			// Spec AC-14: the project's workflow is recorded too, so a later default change does not move the task.
			expect(task?.workflow_ref).toBe("team");
			expect(task?.progress.step).toBe("draft");
		});

		test("an unknown workflow names where it looked and the installed ones, and creates nothing", () => {
			const { root, home } = installed();
			expect(() =>
				start({ cwd: root, home }, "request", "feat/a", undefined, "nope"),
			).toThrow(
				/workflow not found: nope [\s\S]*Installed: audit-by-someone, team\./,
			);
			expect(readTask(home, "demo", "feat/a")).toBeNull();
			expect(git(root, "branch", "--list", "feat/a")).toBe("");
		});
	});

	describe("worktrees to clean up", () => {
		const DAY = 24 * 60 * 60 * 1000;
		const open = () => "open" as const;

		/** Starts `branch`, then saves it as last updated `days` ago. */
		function aged(
			ctx: { cwd: string; home: string },
			branch: string,
			days: number,
		) {
			start(ctx, `request ${branch}`, branch, undefined, undefined, {
				prState: open,
			});
			const task = readTask(ctx.home, "demo", branch);
			if (!task) throw new Error(`missing task ${branch}`);
			saveTask(ctx.home, task, new Date(Date.now() - days * DAY));
		}

		// Spec: AC-1 (section added after the task is created), AC-4 (instruction for
		// the agent), AC-5 (`cleanup: <n>` in the header).
		test("an old task adds `cleanup: 1` to the header and the section, ending with the factory clean instruction", () => {
			const { root, home } = demoProject();
			const ctx = { cwd: root, home };
			aged(ctx, "feat/old", 20);
			const out = start(
				ctx,
				"a new request",
				"feat/new",
				undefined,
				undefined,
				{
					prState: open,
				},
			);

			expect(readTask(home, "demo", "feat/new")).not.toBeNull();
			const header = out.split("\n---\n")[0] as string;
			expect(header).toContain("\ncleanup: 1");
			const at = out.indexOf("## Worktrees to clean up");
			expect(at).toBeGreaterThan(-1);
			const section = out.slice(at);
			expect(section).toContain("feat/old");
			expect(section).toContain("inactive for 20 days");
			expect(section).not.toContain("feat/new");
			const table = section.lastIndexOf("| feat/old");
			const instruction = section.slice(table);
			expect(instruction).toContain("factory clean <branch>");
			expect(instruction).toMatch(/\bnone\b/);
			expect(instruction).toMatch(/meanwhile/);
		});

		// Spec: AC-1 and AC-5 (no candidate: no section, no header field).
		test("the section and the header field appear only when there is a candidate", () => {
			const { root, home } = demoProject();
			const ctx = { cwd: root, home };
			aged(ctx, "feat/recent", 2);
			const first = start(ctx, "request", "feat/a", undefined, undefined, {
				prState: open,
			});
			expect(first).not.toContain("cleanup:");
			expect(first).not.toContain("Worktrees to clean up");

			aged(ctx, "feat/old", 20);
			const second = start(ctx, "request", "feat/b", undefined, undefined, {
				prState: open,
			});
			expect(second).toContain("\ncleanup: 1\n");
			expect(second).toContain("## Worktrees to clean up");
		});

		// Spec: AC-1 and Edge cases (gh unavailable: one line in the section; starting
		// the task never fails because of the lookup).
		test("start never fails because of the lookup: PR states unknown, unreadable state file", () => {
			const { root, home } = demoProject();
			const ctx = { cwd: root, home };
			aged(ctx, "feat/old", 20);
			start(ctx, "request", "feat/pr", undefined, undefined, { prState: open });
			const pr = readTask(home, "demo", "feat/pr");
			if (!pr) throw new Error("missing task");
			saveTask(home, { ...pr, prs: ["https://github.com/o/r/pull/1"] });

			const out = start(ctx, "request", "feat/a", undefined, undefined, {
				prState: () => null,
			});
			expect(out).toContain("## Worktrees to clean up");
			expect(out).toMatch(/PR states could not be checked/);
			expect(readTask(home, "demo", "feat/a")).not.toBeNull();

			writeFileSync(taskFile(home, "demo", "feat/broken"), "{ not json");
			const after = start(ctx, "request", "feat/b", undefined, undefined, {
				prState: open,
			});
			expect(after).toContain("# Step: spec");
			expect(after).not.toContain("Worktrees to clean up");
			expect(readTask(home, "demo", "feat/b")).not.toBeNull();
		});
	});
});

const MACHINE_STEPS = "steps:\n  - id: draw\n    agent: spec\n";

// Spec: AC-16 (a project without workflow: uses the machine default, else default).
describe("factory start with a machine default", () => {
	test("a project without workflow: uses the machine default", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/factory-workflow-web/process.yaml": MACHINE_STEPS,
		});
		start({ cwd: root, home }, "request", "feat/a");
		expect(readTask(home, "demo", "feat/a")).toMatchObject({
			workflow: "factory-workflow-web",
			progress: { step: "draw" },
		});
	});

	test("loading a task without workflow_ref follows the machine default", () => {
		const { root, home } = demoProject();
		start({ cwd: root, home }, "request", "feat/a");
		const task = readTask(home, "demo", "feat/a");
		if (!task) throw new Error("missing task");
		// As a task started before workflow_ref was always recorded.
		const { workflow_ref: _, ...old } = task;
		saveTask(home, old);
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/factory-workflow-web/process.yaml": MACHINE_STEPS,
		});
		expect(load(old, home).workflow.dir).toBe(
			join(home, "workflows/factory-workflow-web"),
		);
	});

	// Spec: AC-16, edge case "the machine default names a workflow that was deleted by hand".
	test("a machine default no longer on the machine fails, naming <FACTORY_HOME>/config.yaml", () => {
		const { root, home } = demoProject();
		writeTree(home, { "config.yaml": "workflow: ghost\n" });
		expect(() => start({ cwd: root, home }, "request", "feat/a")).toThrow(
			/workflow not found: ghost/,
		);
		expect(() => start({ cwd: root, home }, "request", "feat/b")).toThrow(
			join(home, "config.yaml"),
		);
		expect(readTask(home, "demo", "feat/a")).toBeNull();
	});

	// Spec: AC-16: the marketplace is never searched for a machine default.
	test("a machine default no longer on the machine is not downloaded from the marketplace", () => {
		const { root, home } = demoProject();
		writeTree(home, { "config.yaml": "workflow: ghost\n" });
		const url = `file://${initRepo(join(tmp(), "factory-workflow-ghost"), {
			"process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		})}`;
		const before = process.env.FACTORY_MARKETPLACE_URL;
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"someone/factory-workflow-ghost": url,
		});
		try {
			expect(() => start({ cwd: root, home }, "request", "feat/a")).toThrow(
				`${join(home, "config.yaml")}: machine default: workflow not found: ghost`,
			);
		} finally {
			restoreEnv("FACTORY_MARKETPLACE_URL", before);
		}
		expect(existsSync(join(home, "workflows/factory-workflow-ghost"))).toBe(
			false,
		);
		expect(readTask(home, "demo", "feat/a")).toBeNull();
	});

	// Spec: edge case "<FACTORY_HOME>/config.yaml invalid".
	test("an invalid machine config fails, naming it", () => {
		const { root, home } = demoProject();
		writeTree(home, { "config.yaml": "workflow: [web\n" });
		expect(() => start({ cwd: root, home }, "request", "feat/a")).toThrow(
			`${join(home, "config.yaml")}: invalid YAML`,
		);
	});
});

// Spec: AC-14 (factory start always records the task's workflow_ref).
describe("factory start records the workflow of the task", () => {
	test("from the project default", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\n",
		});
		writeTree(home, {
			"workflows/factory-workflow-web/process.yaml": MACHINE_STEPS,
		});
		start({ cwd: root, home }, "request", "feat/a");
		expect(readTask(home, "demo", "feat/a")?.workflow_ref).toBe("web");
	});

	test("from the machine default", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/factory-workflow-web/process.yaml": MACHINE_STEPS,
		});
		start({ cwd: root, home }, "request", "feat/a");
		expect(readTask(home, "demo", "feat/a")?.workflow_ref).toBe("web");
	});

	test("the built-in one is recorded as default", () => {
		const { root, home } = demoProject();
		start({ cwd: root, home }, "request", "feat/a");
		expect(readTask(home, "demo", "feat/a")?.workflow_ref).toBe("default");
	});
});
