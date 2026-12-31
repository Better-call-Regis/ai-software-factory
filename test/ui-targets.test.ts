import { describe, expect, test } from "bun:test";
import {
	type DefaultTarget,
	defaultTargets,
	targetKey,
} from "../src/ui/targets";
import type { WorkflowRow, WorkflowsData } from "../src/workflows-list";

function rowOf(extra: Partial<WorkflowRow> & { name: string }): WorkflowRow {
	return {
		short: extra.name,
		kind: "installed",
		source: `/home/.factory/workflows/${extra.name}`,
		dir: `/home/.factory/workflows/${extra.name}`,
		steps: 1,
		graph: "┌ graph",
		types: ["agent"],
		error: null,
		default_of: [],
		machine_default: false,
		shadowed_in: [],
		...extra,
	};
}

/**
 * Projects demo (default web), gone (folder gone) and shop (no default). Rows: the
 * built-in default (machine default), demo's own house, shop's own checkout and
 * house-copy, installed factory-workflow-web (demo's default), strict, and house-copy
 * (shadowed in shop).
 */
function data(extra: Partial<WorkflowsData> = {}): WorkflowsData {
	return {
		machine: {
			file: "/home/.factory/config.yaml",
			value: "default",
			error: null,
			missing: false,
		},
		projects: [
			{
				name: "demo",
				root: "/src/demo",
				file: "/src/demo/.factory/config.yaml",
				value: "web",
				error: null,
				effective: { name: "web", from: "project" },
			},
			{
				name: "gone",
				root: "/src/gone",
				file: null,
				value: null,
				error: "project folder not found: /src/gone",
				effective: null,
			},
			{
				name: "shop",
				root: "/src/shop",
				file: "/src/shop/factory.yaml",
				value: null,
				error: null,
				effective: { name: "default", from: "machine" },
			},
		],
		rows: [
			rowOf({
				name: "default",
				kind: "built-in",
				dir: "/cache/default",
				source: "/cache/default",
				machine_default: true,
			}),
			rowOf({
				name: "house",
				kind: "project",
				project: "demo",
				dir: "/src/demo/workflows/house",
				source: "/src/demo/workflows/house",
			}),
			rowOf({
				name: "checkout",
				kind: "project",
				project: "shop",
				dir: "/src/shop/workflows/checkout",
				source: "/src/shop/workflows/checkout",
			}),
			rowOf({
				name: "house-copy",
				kind: "project",
				project: "shop",
				dir: "/src/shop/workflows/house-copy",
				source: "/src/shop/workflows/house-copy",
			}),
			rowOf({
				name: "factory-workflow-web",
				short: "web",
				default_of: ["demo"],
			}),
			rowOf({ name: "strict" }),
			rowOf({ name: "house-copy", shadowed_in: ["shop"] }),
		],
		...extra,
	};
}

const states = (targets: DefaultTarget[]) =>
	targets.map((t) => [t.target, t.state]);
const of = (targets: DefaultTarget[], target: string) => {
	const found = targets.find((t) => t.target === target);
	if (!found) throw new Error(`no target ${target}`);
	return found;
};

// Spec: AC-4b (the machine, then every known project sorted, each available, already
// its default, or disabled with the reason), AC-10, AC-21 (a marketplace workflow
// before install), edge cases "shared name / shadowed", "project folder gone".
describe("defaultTargets", () => {
	test("an installed workflow: the machine and every readable project can take it", () => {
		const targets = defaultTargets(data(), { name: "strict" });
		expect(states(targets)).toEqual([
			["machine", "available"],
			["demo", "available"],
			["gone", "disabled"],
			["shop", "available"],
		]);
	});

	test("each target has its file and its current default", () => {
		const targets = defaultTargets(data(), { name: "strict" });
		expect(of(targets, "machine")).toMatchObject({
			file: "/home/.factory/config.yaml",
			current: "default",
		});
		expect(of(targets, "demo")).toMatchObject({
			file: "/src/demo/.factory/config.yaml",
			current: "web",
		});
		expect(of(targets, "shop")).toMatchObject({
			file: "/src/shop/factory.yaml",
			current: null,
		});
	});

	test("a target that already uses it as its default is already", () => {
		expect(
			of(defaultTargets(data(), { name: "factory-workflow-web" }), "demo")
				.state,
		).toBe("already");
		const builtIn = defaultTargets(data(), { name: "default" });
		expect(of(builtIn, "machine").state).toBe("already");
		expect(of(builtIn, "demo").state).toBe("available");
	});

	test("a project whose folder or config cannot be read is disabled with its error and path", () => {
		const gone = of(defaultTargets(data(), { name: "strict" }), "gone");
		expect(gone.state).toBe("disabled");
		expect(gone.reason).toContain("/src/gone");
	});

	test("an installed workflow shadowed in a project by its own folder: that project is disabled, naming the folder", () => {
		const targets = defaultTargets(data(), { name: "house-copy" });
		expect(states(targets)).toEqual([
			["machine", "available"],
			["demo", "available"],
			["gone", "disabled"],
			["shop", "disabled"],
		]);
		expect(of(targets, "shop").reason).toMatch(/shadow/i);
		expect(of(targets, "shop").reason).toContain(
			"/src/shop/workflows/house-copy",
		);
	});

	test("a project's own workflow: only its project can take it, the machine and the other projects are disabled", () => {
		const targets = defaultTargets(data(), { name: "house", project: "demo" });
		expect(states(targets)).toEqual([
			["machine", "disabled"],
			["demo", "available"],
			["gone", "disabled"],
			["shop", "disabled"],
		]);
		expect(of(targets, "machine").reason).toMatch(/project/i);
		expect(of(targets, "shop").reason).toContain("demo");
	});

	test("the own workflow of a project that shares a name with an installed one is told apart by its project", () => {
		const own = defaultTargets(data(), { name: "house-copy", project: "shop" });
		expect(of(own, "shop").state).toBe("available");
		expect(of(own, "demo").state).toBe("disabled");
		expect(of(own, "machine").state).toBe("disabled");
	});

	test("a marketplace workflow not installed yet, by the folder its clone will take", () => {
		const targets = defaultTargets(data(), { name: "factory-workflow-api" });
		expect(states(targets)).toEqual([
			["machine", "available"],
			["demo", "available"],
			["gone", "disabled"],
			["shop", "available"],
		]);
	});

	test("a marketplace folder with the name of a project's own folder: that project is disabled", () => {
		const targets = defaultTargets(data(), { name: "checkout" });
		expect(of(targets, "shop").state).toBe("disabled");
		expect(of(targets, "shop").reason).toContain(
			"/src/shop/workflows/checkout",
		);
		expect(of(targets, "machine").state).toBe("available");
		expect(of(targets, "demo").state).toBe("available");
	});

	test("a marketplace workflow a project config already names by its short name is already its default", () => {
		const projects = data().projects.map((p) =>
			p.name === "shop" ? { ...p, value: "api" } : p,
		);
		const targets = defaultTargets(data({ projects }), {
			name: "factory-workflow-api",
		});
		expect(of(targets, "shop").state).toBe("already");
	});

	// Review round 2: a short name that already runs another installed folder is not this workflow.
	test("a marketplace workflow whose short name a target names but which resolves to another installed folder is available", () => {
		const rows = [...data().rows, rowOf({ name: "api" })];
		const projects = data().projects.map((p) =>
			p.name === "shop" ? { ...p, value: "api" } : p,
		);
		const targets = defaultTargets(
			data({ rows, projects, machine: { ...data().machine, value: "api" } }),
			{ name: "factory-workflow-api" },
		);
		expect(of(targets, "machine").state).toBe("available");
		expect(of(targets, "shop").state).toBe("available");
	});

	// Spec: edge case "a marketplace repo whose short name is default".
	test("a marketplace repo whose short name is default is not already the default of a target set to default", () => {
		const projects = data().projects.map((p) =>
			p.name === "shop" ? { ...p, value: "default" } : p,
		);
		const targets = defaultTargets(data({ projects }), {
			name: "factory-workflow-default",
		});
		expect(of(targets, "machine").state).toBe("available");
		expect(of(targets, "shop").state).toBe("available");
	});

	// Beyond the plan: a machine config that cannot be read cannot be written either.
	test("an invalid machine config: the machine is disabled with its error", () => {
		const machine = {
			...data().machine,
			value: null,
			error: "/home/.factory/config.yaml: invalid YAML",
		};
		const target = of(
			defaultTargets(data({ machine }), { name: "strict" }),
			"machine",
		);
		expect(target.state).toBe("disabled");
		expect(target.reason).toContain("/home/.factory/config.yaml");
	});

	test("no known project: only the machine", () => {
		expect(
			states(defaultTargets(data({ projects: [] }), { name: "strict" })),
		).toEqual([["machine", "available"]]);
	});
});

// Review: a project named machine is not the machine.
describe("a project named machine", () => {
	const named = (): WorkflowsData => {
		const base = data();
		return {
			...base,
			projects: [
				...base.projects,
				{
					name: "machine",
					root: "/src/machine",
					file: "/src/machine/.factory/config.yaml",
					value: null,
					error: null,
					effective: { name: "default", from: "machine" },
				},
			],
		};
	};

	test("each target carries its scope: the machine's, then projects'", () => {
		const targets = defaultTargets(named(), { name: "strict" });
		expect(targets.map((t) => [t.scope, t.target])).toEqual([
			["machine", "machine"],
			["project", "demo"],
			["project", "gone"],
			["project", "shop"],
			["project", "machine"],
		]);
	});

	test("its key differs from the machine's", () => {
		const targets = defaultTargets(named(), { name: "strict" });
		const keys = targets.map(targetKey);
		expect(new Set(keys).size).toBe(keys.length);
		expect(targetKey({ scope: "machine", target: "machine" })).not.toBe(
			targetKey({ scope: "project", target: "machine" }),
		);
	});

	test("a project's own workflow of the project machine leaves the machine disabled", () => {
		const base = named();
		const views: WorkflowsData = {
			...base,
			rows: [
				...base.rows,
				rowOf({ name: "own", kind: "project", project: "machine" }),
			],
		};
		const targets = defaultTargets(views, { name: "own", project: "machine" });
		expect(targets.map((t) => [t.scope, t.target, t.state])).toEqual([
			["machine", "machine", "disabled"],
			["project", "demo", "disabled"],
			["project", "gone", "disabled"],
			["project", "shop", "disabled"],
			["project", "machine", "available"],
		]);
	});
});
