import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import {
	chooseDefaults,
	type DefaultResult,
	effectiveRef,
	effectiveWorkflow,
	pinTasks,
	resolveEffective,
} from "../src/defaults";
import { readMachineConfig } from "../src/machine-config";
import { createTask, readTask, type Task } from "../src/state";
import { demoProject, initRepo, tmp, writeTree } from "./helpers";

const STEPS = "steps:\n  - id: draw\n    agent: spec\n";
const OTHER = "steps:\n  - id: sketch\n    agent: spec\n";

/** One target through chooseDefaults, throwing its error as the CLI reports it. */
function chooseDefault(
	ctx: { cwd: string; home: string },
	choice: { scope: "project" | "machine"; root: string; value: string | null },
): DefaultResult {
	const [result] = chooseDefaults(ctx, {
		value: choice.value,
		machine: choice.scope === "machine",
		roots: choice.scope === "project" ? [choice.root] : [],
		from: choice.root,
	});
	if (!result) throw new Error("no result");
	if (result.error) throw new Error(result.error);
	return result;
}

function configOf(root: string) {
	const config = loadConfig(root);
	if (!config) throw new Error("no config");
	return config;
}

/** A task as factory wrote it before workflow_ref was always recorded. */
function oldTask(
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
		workflow: "default",
		progress: { step: "spec", status: "active", failed_reviews: 0 },
		task_dir: join(home, "worktrees/demo", branch),
		worktrees: [],
		last_report: null,
		...extra,
	});
}

// Spec: AC-3 (where the effective workflow comes from), AC-16 (project, else machine, else default).
describe("effectiveWorkflow", () => {
	test("the project's workflow wins over the machine's", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\n",
		});
		writeTree(home, { "config.yaml": "workflow: strict\n" });
		expect(effectiveWorkflow(configOf(root), home)).toEqual({
			ref: "web",
			from: "project",
			file: join(root, ".factory/config.yaml"),
		});
	});

	test("without a project workflow, the machine's", () => {
		const { root, home } = demoProject();
		writeTree(home, { "config.yaml": "workflow: strict\n" });
		expect(effectiveWorkflow(configOf(root), home)).toEqual({
			ref: "strict",
			from: "machine",
			file: join(home, "config.yaml"),
		});
	});

	test("without either, the built-in one", () => {
		const { root, home } = demoProject();
		expect(effectiveWorkflow(configOf(root), home)).toEqual({
			ref: null,
			from: "built-in",
		});
	});

	test("effectiveRef: project value, else machine value, else null", () => {
		const { root, home } = demoProject();
		expect(effectiveRef("web", "strict", root, home)).toBe("web");
		expect(effectiveRef(null, "strict", root, home)).toBe("strict");
		expect(effectiveRef(null, null, root, home)).toBeNull();
	});

	test("resolveEffective loads the machine default", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/factory-workflow-web/process.yaml": STEPS,
		});
		expect(resolveEffective(configOf(root), home).dir).toBe(
			join(home, "workflows/factory-workflow-web"),
		);
	});

	test("a machine default no longer on the machine: workflow not found, naming the machine config", () => {
		const { root, home } = demoProject();
		writeTree(home, { "config.yaml": "workflow: ghost\n" });
		expect(() => resolveEffective(configOf(root), home)).toThrow(
			/workflow not found: ghost/,
		);
		expect(() => resolveEffective(configOf(root), home)).toThrow(
			join(home, "config.yaml"),
		);
	});
});

// Spec: AC-4, AC-5 (project default written like --default, cleared without touching the rest), AC-7 (checked first).
describe("chooseDefaults for one project", () => {
	test("writes the short name of an installed workflow", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": STEPS });
		const chosen = chooseDefault(
			{ cwd: root, home },
			{ scope: "project", root, value: "factory-workflow-web" },
		);
		const file = join(root, ".factory/config.yaml");
		expect(chosen.file).toBe(file);
		expect(chosen.ref).toBe("web");
		expect(readFileSync(file, "utf8")).toBe(
			"workflow: web\nbase_branch: main\n",
		);
	});

	test("Not set removes the workflow line and keeps the rest", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\nbase_branch: main\n",
		});
		const chosen = chooseDefault(
			{ cwd: root, home },
			{ scope: "project", root, value: null },
		);
		expect(chosen.ref).toBeNull();
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			"base_branch: main\n",
		);
	});

	test("an invalid workflow is refused, naming the file at fault, and nothing is written", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/bad/process.yaml": "steps: []\n" });
		const file = join(root, ".factory/config.yaml");
		const before = readFileSync(file, "utf8");
		expect(() =>
			chooseDefault(
				{ cwd: root, home },
				{ scope: "project", root, value: "bad" },
			),
		).toThrow(/bad\/process\.yaml: the process must have at least one step/);
		expect(readFileSync(file, "utf8")).toBe(before);
	});
});

// Spec: AC-6 (machine default in <FACTORY_HOME>/config.yaml), AC-15 (same find and check as --default).
describe("chooseDefaults for the machine alone", () => {
	test("writes <FACTORY_HOME>/config.yaml and leaves the project config alone", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": STEPS });
		const project = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const chosen = chooseDefault(
			{ cwd: root, home },
			{ scope: "machine", root, value: "web" },
		);
		expect(chosen.file).toBe(join(home, "config.yaml"));
		expect(readMachineConfig(home).workflow).toBe("web");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			project,
		);
	});

	test("Not set clears it", () => {
		const { root, home } = demoProject();
		writeTree(home, { "config.yaml": "workflow: web\n" });
		chooseDefault({ cwd: root, home }, { scope: "machine", root, value: null });
		expect(readMachineConfig(home).workflow).toBeNull();
	});

	test.each(["house", "./workflows/house"])(
		"refuses a project's own workflow (%p): it would break the other projects",
		(value) => {
			const { root, home } = demoProject({
				"workflows/house/process.yaml": STEPS,
			});
			expect(() =>
				chooseDefault({ cwd: root, home }, { scope: "machine", root, value }),
			).toThrow(/machine default/);
			expect(existsSync(join(home, "config.yaml"))).toBe(false);
		},
	);
});

// Spec: AC-14 (changing a default never changes the workflow of a task already started).
describe("open tasks keep their workflow when a default changes", () => {
	// Review round 3: a done task's detail page must keep showing its own workflow too.
	test("a task without workflow_ref, open or done, gets its current workflow recorded", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": STEPS });
		oldTask(home, root, "feat/old");
		oldTask(home, root, "feat/finished", {
			progress: { step: "pr", status: "done", failed_reviews: 0 },
		});
		oldTask(home, root, "feat/chosen", { workflow_ref: "strict" });
		chooseDefault(
			{ cwd: root, home },
			{ scope: "project", root, value: "web" },
		);
		expect(readTask(home, "demo", "feat/old")?.workflow_ref).toBe("default");
		expect(readTask(home, "demo", "feat/finished")?.workflow_ref).toBe(
			"default",
		);
		expect(readTask(home, "demo", "feat/chosen")?.workflow_ref).toBe("strict");
	});

	test("the machine default changing: pinned with the project's own value when it is the machine's that changes", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/factory-workflow-web/process.yaml": STEPS,
			"workflows/strict/process.yaml": OTHER,
		});
		oldTask(home, root, "feat/old");
		chooseDefault(
			{ cwd: root, home },
			{ scope: "machine", root, value: "strict" },
		);
		expect(readTask(home, "demo", "feat/old")?.workflow_ref).toBe("web");
	});

	test("a task whose workflow stays the same gets nothing new", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\n",
		});
		writeTree(home, {
			"workflows/factory-workflow-web/process.yaml": STEPS,
			"workflows/strict/process.yaml": OTHER,
		});
		oldTask(home, root, "feat/old");
		// The project's own default wins: the machine's changing does not move the task.
		chooseDefault(
			{ cwd: root, home },
			{ scope: "machine", root, value: "strict" },
		);
		expect(readMachineConfig(home).workflow).toBe("strict");
		expect(readTask(home, "demo", "feat/old")?.workflow_ref).toBeUndefined();
	});

	// Review: only the project file is written, so a broken machine config does not block it.
	test("an invalid machine config does not block a project default change", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: strict\nbase_branch: main\n",
		});
		writeTree(home, {
			"config.yaml": "workflow: [x\n",
			"workflows/factory-workflow-web/process.yaml": STEPS,
			"workflows/strict/process.yaml": OTHER,
		});
		oldTask(home, root, "feat/old");
		chooseDefault(
			{ cwd: root, home },
			{ scope: "project", root, value: "web" },
		);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			"workflow: web\nbase_branch: main\n",
		);
		// The project's own value did not depend on the machine: still pinned.
		expect(readTask(home, "demo", "feat/old")?.workflow_ref).toBe("strict");
	});

	test("an invalid machine config still blocks a machine default change", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: [x\n",
			"workflows/strict/process.yaml": OTHER,
		});
		expect(() =>
			chooseDefault(
				{ cwd: root, home },
				{ scope: "machine", root, value: "strict" },
			),
		).toThrow(join(home, "config.yaml"));
	});
});

// Review fix: the machine default is an installed workflow, never a project's own folder of the same name.
describe("the machine default in a project with a folder of the same name", () => {
	test("resolveEffective loads the installed workflow, not the project's folder", () => {
		const { root, home } = demoProject({ "workflows/web/process.yaml": OTHER });
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/web/process.yaml": STEPS,
		});
		expect(resolveEffective(configOf(root), home).dir).toBe(
			join(home, "workflows/web"),
		);
	});

	test("effectiveRef gives the installed folder when the project's own would win by name", () => {
		const { root, home } = demoProject({ "workflows/web/process.yaml": OTHER });
		writeTree(home, { "workflows/web/process.yaml": STEPS });
		expect(effectiveRef(null, "web", root, home)).toBe(
			join(home, "workflows/web"),
		);
		expect(effectiveRef("web", "strict", root, home)).toBe("web");
	});

	test("an open task is pinned to the installed workflow it ran with", () => {
		const { root, home } = demoProject({ "workflows/web/process.yaml": OTHER });
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/web/process.yaml": STEPS,
			"workflows/strict/process.yaml": OTHER,
		});
		oldTask(home, root, "feat/old");
		chooseDefault(
			{ cwd: home, home },
			{ scope: "machine", root: home, value: "strict" },
		);
		expect(readTask(home, "demo", "feat/old")?.workflow_ref).toBe(
			join(home, "workflows/web"),
		);
	});
});

describe("a task started with the machine default", () => {
	test("runs the installed workflow even when the project has a folder of that name", async () => {
		const { start } = await import("../src/commands/start");
		const { root, home } = demoProject({ "workflows/web/process.yaml": OTHER });
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/web/process.yaml": STEPS,
		});
		const out = start({ cwd: root, home }, "a request", "feat/x");
		expect(out).toContain("step: draw\n");
	});
});

/** A second project "shop", not known by any task. */
function shopProject(config = "base_branch: main\n"): string {
	const root = join(tmp(), "shop");
	initRepo(root, { ".factory/config.yaml": config });
	return root;
}

const read = (file: string) =>
	existsSync(file) ? readFileSync(file, "utf8") : null;

// Spec: AC-4c (checked once, then each ticked target written; one failing does not stop
// the others), AC-5, AC-6, AC-7, edge case "popup confirmed with one project read-only".
describe("chooseDefaults", () => {
	test("writes the machine and two projects, answering per target", () => {
		const { root, home } = demoProject();
		const shop = shopProject();
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": STEPS });
		const results = chooseDefaults(
			{ cwd: home, home },
			{ value: "factory-workflow-web", machine: true, roots: [root, shop] },
		);
		const demoFile = join(root, ".factory/config.yaml");
		const shopFile = join(shop, ".factory/config.yaml");
		expect(results).toEqual([
			{
				scope: "machine",
				target: "machine",
				file: join(home, "config.yaml"),
				ref: "web",
				written: true,
			},
			{
				scope: "project",
				target: "demo",
				file: demoFile,
				ref: "web",
				written: true,
			},
			{
				scope: "project",
				target: "shop",
				file: shopFile,
				ref: "web",
				written: true,
			},
		]);
		expect(readMachineConfig(home).workflow).toBe("web");
		expect(read(demoFile)).toBe("workflow: web\nbase_branch: main\n");
		expect(read(shopFile)).toBe("workflow: web\nbase_branch: main\n");
	});

	test("projects only: the machine config is not written", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": STEPS });
		const results = chooseDefaults(
			{ cwd: home, home },
			{ value: "web", machine: false, roots: [root] },
		);
		expect(results.map((r) => [r.target, r.written])).toEqual([["demo", true]]);
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
	});

	test("an invalid workflow is refused once, naming the file at fault, and nothing is written", () => {
		const { root, home } = demoProject();
		const shop = shopProject();
		writeTree(home, { "workflows/bad/process.yaml": "steps: []\n" });
		const demoBefore = read(join(root, ".factory/config.yaml"));
		const shopBefore = read(join(shop, ".factory/config.yaml"));
		expect(() =>
			chooseDefaults(
				{ cwd: home, home },
				{ value: "bad", machine: true, roots: [root, shop] },
			),
		).toThrow(/bad\/process\.yaml: the process must have at least one step/);
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
		expect(read(join(root, ".factory/config.yaml"))).toBe(demoBefore);
		expect(read(join(shop, ".factory/config.yaml"))).toBe(shopBefore);
	});

	test("a project config that cannot be written: its error names the file, the machine and the other project are written", () => {
		const { root, home } = demoProject();
		const shop = shopProject();
		writeTree(home, { "workflows/web/process.yaml": STEPS });
		const demoFile = join(root, ".factory/config.yaml");
		chmodSync(demoFile, 0o444);
		let results: ReturnType<typeof chooseDefaults>;
		try {
			results = chooseDefaults(
				{ cwd: home, home },
				{ value: "web", machine: true, roots: [root, shop] },
			);
		} finally {
			chmodSync(demoFile, 0o644);
		}
		expect(results.map((r) => [r.target, r.written])).toEqual([
			["machine", true],
			["demo", false],
			["shop", true],
		]);
		expect(results[1]?.error).toContain(demoFile);
		expect(read(demoFile)).toBe("base_branch: main\n");
		expect(readMachineConfig(home).workflow).toBe("web");
		expect(read(join(shop, ".factory/config.yaml"))).toBe(
			"workflow: web\nbase_branch: main\n",
		);
	});

	test("an invalid project config: its error names the file, the others are written", () => {
		const { root, home } = demoProject();
		const shop = shopProject("workflow: [x\n");
		writeTree(home, { "workflows/web/process.yaml": STEPS });
		const results = chooseDefaults(
			{ cwd: home, home },
			{ value: "web", machine: false, roots: [root, shop] },
		);
		expect(results.map((r) => [r.target, r.written])).toEqual([
			["demo", true],
			["shop", false],
		]);
		expect(results[1]?.error).toContain(join(shop, ".factory/config.yaml"));
		expect(read(join(shop, ".factory/config.yaml"))).toBe("workflow: [x\n");
	});

	// Review round 2: the machine restriction fails the machine target only.
	test("a project's own workflow for the machine and its project: only the machine fails, the project is written", () => {
		const { root, home } = demoProject({
			"workflows/house/process.yaml": STEPS,
		});
		const results = chooseDefaults(
			{ cwd: root, home },
			{ value: "house", machine: true, roots: [root], from: root },
		);
		expect(results.map((r) => [r.target, r.written])).toEqual([
			["machine", false],
			["demo", true],
		]);
		expect(results[0]?.error).toContain("cannot be the machine default");
		expect(results[0]?.error).not.toContain("--default");
		expect(existsSync(join(home, "config.yaml"))).toBe(false);
		expect(read(join(root, ".factory/config.yaml"))).toBe(
			"workflow: house\nbase_branch: main\n",
		);
	});

	test("a project's own workflow for the machine alone still advises --default", () => {
		const { root, home } = demoProject({
			"workflows/house/process.yaml": STEPS,
		});
		const results = chooseDefaults(
			{ cwd: root, home },
			{ value: "house", machine: true, roots: [], from: root },
		);
		expect(results.map((r) => [r.target, r.written])).toEqual([
			["machine", false],
		]);
		expect(results[0]?.error).toContain("with --default");
	});

	test("Not set clears each target", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\nbase_branch: main\n",
		});
		const shop = shopProject("workflow: web\n");
		writeTree(home, { "config.yaml": "workflow: web\n" });
		const results = chooseDefaults(
			{ cwd: home, home },
			{ value: null, machine: true, roots: [root, shop] },
		);
		expect(results.map((r) => [r.target, r.ref, r.written])).toEqual([
			["machine", null, true],
			["demo", null, true],
			["shop", null, true],
		]);
		expect(readMachineConfig(home).workflow).toBeNull();
		expect(read(join(root, ".factory/config.yaml"))).toBe(
			"base_branch: main\n",
		);
		expect(read(join(shop, ".factory/config.yaml"))).toBe("");
	});
});

// Spec: AC-14 (tasks without workflow_ref, open or done, keep their workflow).
describe("pinTasks", () => {
	test("a done task whose workflow would change is pinned; one whose workflow stays is not", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\nbase_branch: main\n",
		});
		const shop = shopProject();
		writeTree(home, {
			"workflows/web/process.yaml": STEPS,
			"workflows/strict/process.yaml": OTHER,
		});
		const done = { step: "pr", status: "done" as const, failed_reviews: 0 };
		oldTask(home, root, "feat/stays", { progress: done });
		oldTask(home, shop, "feat/moves", { project: "shop", progress: done });
		pinTasks(home, { scope: "machine", root: home, value: "strict" });
		// demo has its own default: the machine's changing does not move its task.
		expect(readTask(home, "demo", "feat/stays")?.workflow_ref).toBeUndefined();
		expect(readTask(home, "shop", "feat/moves")?.workflow_ref).toBe("default");
	});
});
