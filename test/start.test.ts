import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { readTask } from "../src/state";
import { load } from "../src/task";
import { demoProject, git, tmp, writeTree } from "./helpers";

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
			expect(task?.workflow_ref).toBeUndefined();
			expect(task?.progress.step).toBe("draft");
		});

		test("an unknown workflow names where it looked and the installed ones, and creates nothing", () => {
			const { root, home } = installed();
			expect(() =>
				start({ cwd: root, home }, "request", "feat/a", undefined, "nope"),
			).toThrow(
				`workflow not found: nope (looked in ${join(home, "workflows")}). Installed: audit-by-someone, team.`,
			);
			expect(readTask(home, "demo", "feat/a")).toBeNull();
			expect(git(root, "branch", "--list", "feat/a")).toBe("");
		});
	});
});
