import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseProcess } from "../src/process";
import { createTask, saveTask } from "../src/state";
import { projectRoot } from "../src/ui/server";
import { defaultDir } from "../src/workflow";
import {
	defaultsInfo,
	knownProjects,
	listWorkflows,
} from "../src/workflows-list";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

const DRAW = "steps:\n  - id: draw\n    agent: spec\n";
const TWO =
	"steps:\n  - id: build\n    agent: builder\n  - id: check\n    script: sh c.sh\n    on_fail: build\n";

/** Makes the factory know a project: one task in it. */
function task(home: string, project: string, root: string, branch = "feat/x") {
	return createTask(home, {
		project,
		project_root: root,
		branch,
		request: "something",
		workflow: "default",
		workflow_ref: "default",
		progress: { step: "spec", status: "active", failed_reviews: 0 },
		task_dir: join(home, "worktrees", project, branch),
		worktrees: [],
		last_report: null,
	});
}

/** A second project "shop" in the same FACTORY_HOME, known by one task. */
function shop(home: string, files: Record<string, string> = {}) {
	const root = join(tmp(), "shop");
	initRepo(root, { ".factory/config.yaml": "base_branch: main\n", ...files });
	task(home, "shop", root);
	return root;
}

/**
 * demo project (known by a task) with its own workflows house and web; installed: web
 * (a plain folder, shadowed by the project's), factory-workflow-api (cloned from a
 * repo) and broken.
 */
function machine(config = "base_branch: main\n") {
	const { root, home } = demoProject({
		".factory/config.yaml": config,
		"workflows/house/process.yaml": DRAW,
		"workflows/web/process.yaml": DRAW,
	});
	task(home, "demo", root);
	writeTree(home, {
		"workflows/web/process.yaml": DRAW,
		"workflows/broken/process.yaml": "steps: nope\n",
	});
	const source = initRepo(join(tmp(), "factory-workflow-api"), {
		"process.yaml": TWO,
	});
	git(
		home,
		"clone",
		"-q",
		`file://${source}`,
		join(home, "workflows/factory-workflow-api"),
	);
	return { root, home, source: `file://${source}` };
}

type Rows = ReturnType<typeof listWorkflows>;

const row = (rows: Rows, kind: string, name: string, project?: string) => {
	const found = rows.find(
		(r) =>
			r.kind === kind &&
			r.name === name &&
			(project === undefined || r.project === project),
	);
	if (!found) throw new Error(`no ${kind} row ${name}`);
	return found;
};

const rowsOf = (home: string) => listWorkflows(home, knownProjects(home));

// Spec: AC-2 (the view covers every known project), AC-24 (folders come from the factory's own list).
describe("knownProjects", () => {
	test("one per project with a task, its root that of its most recent task, sorted by name", () => {
		const { root, home } = machine();
		const shopRoot = shop(home);
		// An older task of demo in another folder: the most recent one gives the root.
		const old = task(home, "demo", join(tmp(), "old-demo"), "feat/old");
		saveTask(home, old, new Date("2020-01-01T00:00:00Z"));
		expect(knownProjects(home)).toEqual([
			{ name: "demo", root },
			{ name: "shop", root: shopRoot },
		]);
	});

	test("the server's projectRoot agrees with it", () => {
		const { home } = machine();
		shop(home);
		const old = task(home, "shop", join(tmp(), "old-shop"), "feat/old");
		saveTask(home, old, new Date("2020-01-01T00:00:00Z"));
		const known = knownProjects(home);
		expect(known.map((p) => p.name)).toEqual(["demo", "shop"]);
		for (const p of known) expect(projectRoot(home, p.name)).toBe(p.root);
		expect(projectRoot(home, "nope")).toBeInstanceOf(Response);
	});
});

// Spec: AC-8 (built-in, then each project's own, then installed, sorted; kind, source,
// steps, badges, drawing), AC-9 (a folder that cannot be read is still listed), edge cases.
describe("listWorkflows", () => {
	test("lists the built-in workflow, then each known project's own (grouped, projects sorted), then the installed ones", () => {
		const { home } = machine();
		shop(home, { "workflows/checkout/process.yaml": DRAW });
		expect(
			rowsOf(home).map((r) => [r.kind, r.project ?? null, r.name]),
		).toEqual([
			["built-in", null, "default"],
			["project", "demo", "house"],
			["project", "demo", "web"],
			["project", "shop", "checkout"],
			["installed", null, "broken"],
			["installed", null, "factory-workflow-api"],
			["installed", null, "web"],
		]);
	});

	test("each row has its source, steps and drawing", () => {
		const { root, home, source } = machine();
		const rows = rowsOf(home);
		const builtIn = row(rows, "built-in", "default");
		const steps = parseProcess(
			readFileSync(join(defaultDir(), "process.yaml"), "utf8"),
			"process.yaml",
		).steps.length;
		expect(builtIn).toMatchObject({
			short: "default",
			dir: defaultDir(),
			steps,
			error: null,
		});
		expect(row(rows, "project", "house")).toMatchObject({
			short: "house",
			project: "demo",
			source: join(root, "workflows/house"),
			dir: join(root, "workflows/house"),
			steps: 1,
			types: ["agent"],
			error: null,
		});
		expect(row(rows, "project", "house").graph).toContain("draw");
		expect(row(rows, "installed", "factory-workflow-api")).toMatchObject({
			short: "api",
			source,
			steps: 2,
			types: ["agent", "script"],
		});
		expect(row(rows, "installed", "factory-workflow-api").graph).toContain(
			"on fail → build",
		);
		expect(row(rows, "installed", "web").source).toBe(
			join(home, "workflows/web"),
		);
	});

	test("a folder whose process.yaml cannot be read is listed with the error", () => {
		const { home } = machine();
		const broken = row(rowsOf(home), "installed", "broken");
		expect(broken.steps).toBeNull();
		expect(broken.graph).toBeNull();
		expect(broken.error).toContain(join(home, "workflows/broken/process.yaml"));
	});

	test("an installed workflow with the name of a project's own workflow names the projects it is shadowed in", () => {
		const { home } = machine();
		shop(home, { "workflows/web/process.yaml": DRAW });
		const rows = rowsOf(home);
		expect(row(rows, "installed", "web").shadowed_in).toEqual(["demo", "shop"]);
		expect(row(rows, "installed", "factory-workflow-api").shadowed_in).toEqual(
			[],
		);
		expect(row(rows, "project", "web", "demo").shadowed_in).toEqual([]);
	});

	// Beyond the plan: the name factory-workflow-api finds the project's own api first.
	test("an installed workflow is shadowed by a project folder named with its short name too", () => {
		const { home } = machine();
		shop(home, { "workflows/api/process.yaml": DRAW });
		expect(
			row(rowsOf(home), "installed", "factory-workflow-api").shadowed_in,
		).toEqual(["shop"]);
	});

	test("badges: default_of lists every project whose default it is, machine_default the machine's", () => {
		const { home } = machine("workflow: api\n");
		shop(home, { ".factory/config.yaml": "workflow: factory-workflow-api\n" });
		writeTree(home, { "config.yaml": "workflow: default\n" });
		const rows = rowsOf(home);
		const badges = rows
			.filter((r) => r.default_of.length > 0 || r.machine_default)
			.map((r) => [r.name, r.default_of, r.machine_default]);
		expect(badges).toEqual([
			["default", [], true],
			["factory-workflow-api", ["demo", "shop"], false],
		]);
	});

	test("a project default given as a path marks the project's matching folder", () => {
		const { home } = machine("workflow: ./workflows/house\n");
		const rows = rowsOf(home);
		expect(
			rows.filter((r) => r.default_of.length > 0).map((r) => r.name),
		).toEqual(["house"]);
		expect(row(rows, "project", "house").default_of).toEqual(["demo"]);
	});

	test("a project whose folder is gone contributes no rows; the others still do", () => {
		const { root, home } = machine();
		shop(home, { "workflows/checkout/process.yaml": DRAW });
		rmSync(root, { recursive: true, force: true });
		const rows = rowsOf(home);
		expect(rows.filter((r) => r.project === "demo")).toEqual([]);
		expect(row(rows, "project", "checkout").project).toBe("shop");
	});

	test("no known project: the built-in and installed workflows only", () => {
		const { home } = demoProject();
		writeTree(home, { "workflows/web/process.yaml": DRAW });
		expect(listWorkflows(home, []).map((r) => r.kind)).toEqual([
			"built-in",
			"installed",
		]);
	});
});

// Spec: AC-3 (the machine default and one line per known project, with its effective
// workflow and its origin), AC-2, edge cases "machine default deleted by hand",
// "project folder gone", "<FACTORY_HOME>/config.yaml invalid".
describe("defaultsInfo", () => {
	test("the machine's value, and each known project's value, file and effective workflow with its origin", () => {
		const { root, home } = machine("workflow: api\n");
		const shopRoot = shop(home);
		writeTree(home, { "config.yaml": "workflow: web\n" });
		expect(defaultsInfo(home)).toEqual({
			machine: {
				file: join(home, "config.yaml"),
				value: "web",
				error: null,
				missing: false,
			},
			projects: [
				{
					name: "demo",
					root,
					file: join(root, ".factory/config.yaml"),
					value: "api",
					error: null,
					effective: { name: "api", from: "project" },
				},
				{
					name: "shop",
					root: shopRoot,
					file: join(shopRoot, ".factory/config.yaml"),
					value: null,
					error: null,
					effective: { name: "web", from: "machine" },
				},
			],
		});
	});

	test("nothing set: the effective workflow of each project is the built-in one", () => {
		const { home } = machine();
		shop(home);
		const info = defaultsInfo(home);
		expect(info.machine.value).toBeNull();
		expect(info.projects.map((p) => [p.name, p.value, p.effective])).toEqual([
			["demo", null, { name: "default", from: "built-in" }],
			["shop", null, { name: "default", from: "built-in" }],
		]);
	});

	test("a machine default no longer on the machine is flagged, on the machine and on the projects that use it", () => {
		const { home } = machine();
		writeTree(home, { "config.yaml": "workflow: ghost\n" });
		const info = defaultsInfo(home);
		expect(info.machine).toMatchObject({ value: "ghost", missing: true });
		expect(info.projects[0]?.effective).toEqual({
			name: "ghost",
			from: "machine",
			missing: true,
		});
	});

	test("a project default that cannot be found is flagged as its effective one", () => {
		const { home } = machine("workflow: ghost\n");
		expect(defaultsInfo(home).projects[0]?.effective).toEqual({
			name: "ghost",
			from: "project",
			missing: true,
		});
	});

	// Review round 3: factory start clones a git URL, so it is not "not found".
	test("a project default given as a git URL is shown as written, not flagged", () => {
		const { home } = machine("workflow: https://example.com/team/flow.git\n");
		expect(defaultsInfo(home).projects[0]?.effective).toEqual({
			name: "https://example.com/team/flow.git",
			from: "project",
		});
	});

	test("an invalid machine config is reported, naming it", () => {
		const { home } = machine();
		writeTree(home, { "config.yaml": "workflow: [x\n" });
		const info = defaultsInfo(home);
		expect(info.machine.value).toBeNull();
		expect(info.machine.error).toContain(join(home, "config.yaml"));
	});

	test("a project whose folder is gone has its error naming the path; the machine and the other project are intact", () => {
		const { root, home } = machine();
		const shopRoot = shop(home, {
			".factory/config.yaml": "workflow: api\n",
		});
		writeTree(home, { "config.yaml": "workflow: web\n" });
		rmSync(root, { recursive: true, force: true });
		const info = defaultsInfo(home);
		const [demo, other] = info.projects;
		expect(demo?.name).toBe("demo");
		expect(demo?.error).toContain(root);
		expect(demo?.effective).toBeNull();
		expect(other).toEqual({
			name: "shop",
			root: shopRoot,
			file: join(shopRoot, ".factory/config.yaml"),
			value: "api",
			error: null,
			effective: { name: "api", from: "project" },
		});
		expect(info.machine.value).toBe("web");
	});

	test("a project whose config cannot be read has its error naming the file", () => {
		const { home } = machine();
		const shopRoot = shop(home);
		writeTree(shopRoot, { ".factory/config.yaml": "workflow: [x\n" });
		const info = defaultsInfo(home);
		expect(info.projects[1]?.error).toContain(
			join(shopRoot, ".factory/config.yaml"),
		);
	});

	test("no known project: no project, the machine part still filled", () => {
		const { home } = demoProject();
		mkdirSync(home, { recursive: true });
		writeTree(home, { "config.yaml": "workflow: default\n" });
		const info = defaultsInfo(home);
		expect(knownProjects(home)).toEqual([]);
		expect(info.projects).toEqual([]);
		expect(info.machine).toMatchObject({
			file: join(home, "config.yaml"),
			value: "default",
			error: null,
		});
	});
});
