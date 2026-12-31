import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createTask, type Task } from "../src/state";
import { uninstallWorkflow } from "../src/uninstall-workflow";
import { demoProject, writeTree } from "./helpers";

const STEPS = "steps:\n  - id: draw\n    agent: spec\n";
const NAME = "factory-workflow-web";

/** demo project, and factory-workflow-web installed with a skill of its own. */
function setup(files: Record<string, string> = {}) {
	const { root, home } = demoProject(files);
	writeTree(home, {
		[`workflows/${NAME}/process.yaml`]: STEPS,
		[`workflows/${NAME}/.agents/skills/draw/SKILL.md`]: "# draw\n",
	});
	return { root, home, dir: join(home, "workflows", NAME) };
}

function task(
	home: string,
	root: string,
	branch: string,
	extra: Partial<Task> = {},
): Task {
	return createTask(home, {
		project: "demo",
		project_root: root,
		branch,
		request: "something",
		workflow: NAME,
		progress: { step: "draw", status: "active", failed_reviews: 0 },
		task_dir: join(home, "worktrees/demo", branch),
		worktrees: [],
		last_report: null,
		...extra,
	});
}

// Spec: AC-11 (deletes <FACTORY_HOME>/workflows/<name> with everything in it), AC-12 (refusals).
describe("uninstallWorkflow", () => {
	test("deletes the installed folder, its skills with it", () => {
		const { home, dir } = setup();
		expect(uninstallWorkflow(home, NAME)).toEqual({ dir, warnings: [] });
		expect(existsSync(dir)).toBe(false);
	});

	test("refused for the machine default, deleting nothing", () => {
		const { home, dir } = setup();
		writeTree(home, { "config.yaml": "workflow: web\n" });
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			`${NAME} is the machine default (${join(home, "config.yaml")}): clear or change the machine default first`,
		);
		expect(existsSync(join(dir, ".agents/skills/draw/SKILL.md"))).toBe(true);
	});

	test("refused for the default of a project the factory knows, named with its config file", () => {
		const { root, home, dir } = setup({
			".factory/config.yaml": "workflow: web\n",
		});
		task(home, root, "feat/old", {
			progress: { step: "draw", status: "done", failed_reviews: 0 },
		});
		const file = join(root, ".factory/config.yaml");
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			`${NAME} is the default of demo (${file}): change the default of demo in ${file} first`,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("run inside a project: that project's default counts even without a task", () => {
		const { root, home, dir } = setup({
			".factory/config.yaml": "workflow: web\n",
		});
		const file = join(root, ".factory/config.yaml");
		expect(() => uninstallWorkflow(home, NAME, { cwd: root })).toThrow(
			`${NAME} is the default of demo (${file}): change the default of demo in ${file} first`,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("run inside a project whose default is another workflow: deleted", () => {
		const { root, home, dir } = setup({
			".factory/config.yaml": "workflow: default\n",
		});
		expect(uninstallWorkflow(home, NAME, { cwd: root })).toEqual({
			dir,
			warnings: [],
		});
		expect(existsSync(dir)).toBe(false);
	});

	test("run inside a project whose config cannot be read: a warning, not a refusal", () => {
		const { root, home, dir } = setup({
			".factory/config.yaml": "workflow: [web\n",
		});
		const { warnings } = uninstallWorkflow(home, NAME, { cwd: root });
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain(join(root, ".factory/config.yaml"));
		expect(existsSync(dir)).toBe(false);
	});

	test("run inside a known project whose config cannot be read: one warning, not two", () => {
		const { root, home } = setup({
			".factory/config.yaml": "workflow: [web\n",
		});
		task(home, root, "feat/old", {
			progress: { step: "draw", status: "done", failed_reviews: 0 },
		});
		const { warnings } = uninstallWorkflow(home, NAME, {
			cwd: join(root, ".factory"),
		});
		expect(warnings).toHaveLength(1);
	});

	test("without cwd, a project with no task is not checked (the dashboard)", () => {
		const { home, dir } = setup({
			".factory/config.yaml": "workflow: web\n",
		});
		uninstallWorkflow(home, NAME);
		expect(existsSync(dir)).toBe(false);
	});

	test("refused when an open task uses it, named by project and branch", () => {
		const { root, home, dir } = setup();
		task(home, root, "feat/x", { workflow_ref: "web" });
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			`${NAME} is used by the open task demo feat/x: finish or remove the task first`,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("an open task naming it by its folder name counts too", () => {
		const { root, home, dir } = setup();
		// workflow_ref as factory start writes it for a folder that has no shorter name.
		task(home, root, "feat/x", { workflow_ref: NAME });
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			/used by the open task demo feat\/x/,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test.each([
		"https://github.com/team/factory-workflow-web.git",
		"git@github.com:team/factory-workflow-web.git",
	])("refused for a project default written as the git URL %s", (url) => {
		const { root, home, dir } = setup({
			".factory/config.yaml": `workflow: ${url}\n`,
		});
		task(home, root, "feat/old", {
			progress: { step: "draw", status: "done", failed_reviews: 0 },
		});
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			/is the default of demo/,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("refused when an open task names it by its git URL", () => {
		const { root, home, dir } = setup();
		task(home, root, "feat/x", {
			workflow: "web",
			workflow_ref: "https://github.com/team/factory-workflow-web",
		});
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			/used by the open task demo feat\/x/,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("a git URL of another repo does not block it", () => {
		const { root, home, dir } = setup({
			".factory/config.yaml":
				"workflow: https://github.com/team/factory-workflow-api.git\n",
		});
		task(home, root, "feat/old", {
			progress: { step: "draw", status: "done", failed_reviews: 0 },
		});
		uninstallWorkflow(home, NAME);
		expect(existsSync(dir)).toBe(false);
	});

	test.each([
		["the built-in workflow", "default"],
		["a project's own workflow", "house"],
		["an unknown name", "ghost"],
	])("refused for %s: only installed workflows go", (_, name) => {
		const { home } = setup({ "workflows/house/process.yaml": STEPS });
		expect(() => uninstallWorkflow(home, name)).toThrow(
			`${name} is not an installed workflow (${join(home, "workflows")}): only installed workflows can be uninstalled`,
		);
	});

	// Review round 2: every other `factory workflow web …` form takes the short name.
	test("the short name finds the installed folder", () => {
		const { home, dir } = setup();
		expect(uninstallWorkflow(home, "web")).toEqual({ dir, warnings: [] });
		expect(existsSync(dir)).toBe(false);
	});

	test("a short name that two installed folders share is refused, naming both", () => {
		const { home, dir } = setup();
		writeTree(home, { "workflows/factory-web/process.yaml": STEPS });
		expect(() => uninstallWorkflow(home, "web")).toThrow(
			"web names several installed workflows: factory-web, factory-workflow-web. Give the folder name",
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("an unknown name is refused, listing the installed folders", () => {
		const { home } = setup();
		expect(() => uninstallWorkflow(home, "ghost")).toThrow(
			"Installed workflows: factory-workflow-web",
		);
	});

	// Spec: AC-12 (a project config that cannot be read does not block, it is a warning).
	test("a known project whose config cannot be read is a warning, not a refusal", () => {
		const { root, home, dir } = setup({
			".factory/config.yaml": "workflow: [web\n",
		});
		task(home, root, "feat/old", {
			progress: { step: "draw", status: "done", failed_reviews: 0 },
		});
		const { warnings } = uninstallWorkflow(home, NAME);
		expect(existsSync(dir)).toBe(false);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain(join(root, ".factory/config.yaml"));
	});

	// Spec: edge case "uninstalling the workflow of a done task: allowed".
	// Review round 3: with the machine default unknown, an older task's guessed workflow
	// cannot be trusted; the workflow it started with counts.
	test("a machine config that cannot be read: an older open task started with it still refuses", () => {
		const { root, home, dir } = setup();
		writeTree(home, { "config.yaml": "workflow: [\n" });
		task(home, root, "feat/old");
		expect(() => uninstallWorkflow(home, NAME)).toThrow(
			/used by the open task demo feat\/old/,
		);
		expect(existsSync(dir)).toBe(true);
	});

	test("a machine config that cannot be read: an older open task started with another workflow does not refuse", () => {
		const { root, home, dir } = setup();
		writeTree(home, { "config.yaml": "workflow: [\n" });
		task(home, root, "feat/old", { workflow: "default" });
		const result = uninstallWorkflow(home, NAME);
		expect(result.warnings[0]).toMatch(/machine default could not be checked/);
		expect(existsSync(dir)).toBe(false);
	});

	test("the workflow of a done task can go", () => {
		const { root, home, dir } = setup();
		task(home, root, "feat/old", {
			workflow_ref: "web",
			progress: { step: "draw", status: "done", failed_reviews: 0 },
		});
		uninstallWorkflow(home, NAME);
		expect(existsSync(dir)).toBe(false);
	});
});
