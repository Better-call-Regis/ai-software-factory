import { describe, expect, test } from "bun:test";
import type { DefaultResult } from "../src/defaults";
import type { MarketplaceEntry } from "../src/marketplace";
import { type DefaultTarget, targetKey } from "../src/ui/targets";
import {
	confirmDefaultView,
	confirmInstallView,
	confirmUninstallView,
	defaultResultsView,
	defaultsSection,
	installedSection,
	type MarketView,
	marketplaceSection,
	useAsDefaultView,
	type WorkflowsUi,
	workflowsView,
} from "../src/ui/view";
import type { WorkflowRow, WorkflowsData } from "../src/workflows-list";

const UI: WorkflowsUi = {
	tab: "defaults",
	filter: "",
	open: null,
	process: null,
	installing: null,
};

function rowOf(extra: Partial<WorkflowRow> & { name: string }): WorkflowRow {
	return {
		short: extra.name,
		kind: "installed",
		source: `/home/.factory/workflows/${extra.name}`,
		dir: `/home/.factory/workflows/${extra.name}`,
		steps: 1,
		graph: `┌ ${extra.name}-graph`,
		types: ["agent"],
		error: null,
		default_of: [],
		machine_default: false,
		shadowed_in: [],
		...extra,
	};
}

/**
 * Built-in default; demo's own house and house-copy; shop's own checkout; installed
 * factory-workflow-web (default of demo and shop), broken, and house-copy (shadowed
 * in demo by its own folder).
 */
const ROWS: WorkflowRow[] = [
	rowOf({
		name: "default",
		kind: "built-in",
		source: "/cache/default-workflow",
		dir: "/cache/default-workflow",
		steps: 6,
	}),
	rowOf({
		name: "house",
		kind: "project",
		project: "demo",
		source: "/src/demo/workflows/house",
		dir: "/src/demo/workflows/house",
	}),
	rowOf({
		name: "house-copy",
		kind: "project",
		project: "demo",
		source: "/src/demo/workflows/house-copy",
		dir: "/src/demo/workflows/house-copy",
	}),
	rowOf({
		name: "checkout",
		kind: "project",
		project: "shop",
		source: "/src/shop/workflows/checkout",
		dir: "/src/shop/workflows/checkout",
	}),
	rowOf({
		name: "factory-workflow-web",
		short: "web",
		source: "https://github.com/team/factory-workflow-web.git",
		steps: 3,
		default_of: ["demo", "shop"],
	}),
	rowOf({
		name: "broken",
		steps: null,
		graph: null,
		types: [],
		error: "/home/.factory/workflows/broken/process.yaml: invalid YAML",
	}),
	rowOf({ name: "house-copy", shadowed_in: ["demo"] }),
];

type ProjectDefault = WorkflowsData["projects"][number];

const DEMO: ProjectDefault = {
	name: "demo",
	root: "/src/demo",
	file: "/src/demo/.factory/config.yaml",
	value: "web",
	error: null,
	effective: { name: "web", from: "project" },
};
const SHOP: ProjectDefault = {
	name: "shop",
	root: "/src/shop",
	file: "/src/shop/factory.yaml",
	value: null,
	error: null,
	effective: { name: "default", from: "built-in" },
};

function data(extra: Partial<WorkflowsData> = {}): WorkflowsData {
	return {
		machine: {
			file: "/home/.factory/config.yaml",
			value: null,
			error: null,
			missing: false,
		},
		projects: [DEMO, SHOP],
		rows: ROWS,
		...extra,
	};
}

const NO_PROJECT = data({
	projects: [],
	rows: ROWS.filter((r) => r.kind !== "project"),
});

/** The markup of every Change menu, with the attributes of its opening tag. */
function selects(html: string): { tag: string; markup: string }[] {
	return [...html.matchAll(/(<select[^>]*>)[\s\S]*?<\/select>/g)].map((m) => ({
		tag: m[1] ?? "",
		markup: m[0],
	}));
}

/** The Change menu of the machine, or of a project by its name. */
function select(html: string, target: string): string {
	const found = selects(html).find((s) =>
		target === "machine"
			? s.tag.includes('data-default="machine"')
			: s.tag.includes('data-default="project"') &&
				s.tag.includes(`data-project="${target}"`),
	);
	if (!found) throw new Error(`no Change menu for ${target}`);
	return found.markup;
}

const options = (menu: string, value: string) =>
	menu.split(`value="${value}"`).length - 1;

/** The markup of each row of a list, in order. */
function rowsHtml(html: string): string[] {
	return [...html.matchAll(/<li[\s\S]*?<\/li>/g)].map((m) => m[0]);
}

/** The markup of one row of a list, from its marker attribute to the next row. */
function rowHtml(html: string, attr: string, value: string): string {
	const start = html.indexOf(`${attr}="${value}"`);
	if (start < 0) throw new Error(`no row ${value}`);
	const from = html.lastIndexOf("<li", start);
	const end = html.indexOf("</li>", start);
	return html.slice(from, end);
}

// Spec: AC-1 (three tabs in order, a way back), AC-2 (every known project; none: a line, project parts hidden).
describe("workflowsView", () => {
	test("has the tabs Defaults, Installed, Marketplace in that order, and a way back to the tasks", () => {
		const html = workflowsView(data(), null, UI);
		const tabs = [...html.matchAll(/data-wtab="(\w+)"/g)].map((m) => m[1]);
		expect(tabs).toEqual(["defaults", "installed", "marketplace"]);
		const labels = ["Defaults", "Installed", "Marketplace"].map((l) =>
			html.indexOf(`>${l}<`),
		);
		expect(labels.every((i) => i >= 0)).toBe(true);
		expect([...labels].sort((a, b) => a - b)).toEqual(labels);
		expect(html).toContain('data-view=""');
		expect(html).toMatch(/data-wtab="defaults"[^>]*aria-selected="true"/);
	});

	test("shows the open tab's section", () => {
		const installed = workflowsView(data(), null, { ...UI, tab: "installed" });
		expect(installed).toMatch(/data-wtab="installed"[^>]*aria-selected="true"/);
		expect(installed).toContain('data-uninstall="factory-workflow-web"');
		expect(installed).not.toContain('data-default="machine"');
	});

	test("without a known project: a line says to start a task in a project, the machine part stays", () => {
		const defaults = workflowsView(NO_PROJECT, null, UI);
		expect(defaults).toMatch(/start a task in a project to set its default/i);
		expect(defaults).not.toMatch(/select a project/i);
		expect(defaults).not.toContain('data-default="project"');
		expect(defaults).toContain('data-default="machine"');
		const installed = workflowsView(NO_PROJECT, null, {
			...UI,
			tab: "installed",
		});
		expect(installed).toContain("data-use-default=");
	});
});

// Spec: AC-3 (the machine and one line per known project: value, file, effective with its
// origin), AC-4 (a Change menu per line, Not set, confirmation), AC-2.
describe("defaultsSection", () => {
	test("a project named machine has its own Change menu, separate from the machine's", () => {
		const base = data();
		const html = defaultsSection({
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
		});
		expect(html.split('data-default="machine"').length - 1).toBe(1);
		expect(select(html, "machine")).toContain("Change the machine default");
		const own = selects(html).find((s) =>
			s.tag.includes('data-project="machine"'),
		);
		expect(own?.tag).toContain('data-default="project"');
		expect(own?.tag).toContain("Change the default of machine");
	});

	test("the machine card first, then one card per project in the order given, each with its Change menu", () => {
		const html = defaultsSection(data());
		const machine = html.indexOf('data-default="machine"');
		const demo = html.indexOf('data-project="demo"');
		const shop = html.indexOf('data-project="shop"');
		expect(machine).toBeGreaterThanOrEqual(0);
		expect(demo).toBeGreaterThan(machine);
		expect(shop).toBeGreaterThan(demo);
		expect(selects(html)).toHaveLength(3);
	});

	test("each project shows its default, its config file and its effective workflow with its origin", () => {
		const html = defaultsSection(data());
		const demo = html.slice(
			html.indexOf("demo"),
			html.indexOf('data-project="shop"'),
		);
		expect(demo).toContain("<code>web</code>");
		expect(demo).toContain("/src/demo/.factory/config.yaml");
		expect(demo).toMatch(/effective[\s\S]*web[\s\S]*project/i);
		const shop = html.slice(html.indexOf('data-project="shop"'));
		expect(shop).toContain("/src/shop/factory.yaml");
		expect(shop).toMatch(/not set: uses (<code>)?`?default/);
		expect(shop).toContain("built-in");
	});

	test("a project without default uses the machine default when there is one", () => {
		const html = defaultsSection(
			data({
				machine: { ...data().machine, value: "strict" },
				projects: [
					DEMO,
					{ ...SHOP, effective: { name: "strict", from: "machine" } },
				],
			}),
		);
		const shop = html.slice(html.indexOf('data-project="shop"'));
		expect(shop).toContain("not set: uses the machine default");
		expect(shop).toMatch(/strict[\s\S]*machine/);
	});

	test("nothing set: the machine and the project say they use default", () => {
		const html = defaultsSection(data({ projects: [SHOP] }));
		expect(html.match(/not set: uses (<code>)?`?default/g)).toHaveLength(2);
	});

	test("a machine default no longer on the machine shows a not found warning, and Change stays", () => {
		const html = defaultsSection(
			data({ machine: { ...data().machine, value: "ghost", missing: true } }),
		);
		expect(html).toContain("ghost");
		expect(html).toMatch(/not found/);
		expect(html).toContain('data-default="machine"');
	});

	test("errors are shown: invalid machine config, a project folder gone; the other project keeps its menu", () => {
		const html = defaultsSection(
			data({
				machine: {
					...data().machine,
					error: "/home/.factory/config.yaml: invalid YAML (<x>)",
				},
				projects: [
					{
						...DEMO,
						file: null,
						value: null,
						error: "the project's folder is gone: /src/demo",
						effective: null,
					},
					SHOP,
				],
			}),
		);
		expect(html).toContain("the project&#39;s folder is gone: /src/demo");
		expect(html).toContain(
			"/home/.factory/config.yaml: invalid YAML (&lt;x&gt;)",
		);
		expect(html).not.toContain('data-project="demo"');
		expect(select(html, "shop")).toContain("Not set");
	});

	test("Change menus: built-in and installed everywhere, a project's own workflows only on its card, and Not set", () => {
		const html = defaultsSection(data());
		const machine = select(html, "machine");
		const demo = select(html, "demo");
		const shop = select(html, "shop");
		for (const menu of [machine, demo, shop]) {
			expect(options(menu, "default")).toBe(1);
			expect(options(menu, "factory-workflow-web")).toBe(1);
			expect(menu).toContain("Not set");
			// A folder that cannot be read cannot be a default.
			expect(options(menu, "broken")).toBe(0);
		}
		expect(options(demo, "house")).toBe(1);
		expect(options(machine, "house")).toBe(0);
		expect(options(shop, "house")).toBe(0);
		expect(options(shop, "checkout")).toBe(1);
		expect(options(demo, "checkout")).toBe(0);
		expect(options(machine, "checkout")).toBe(0);
	});

	// Review: by name, a shadowed installed workflow resolves to the project's own folder.
	test("an installed workflow shadowed in a project is absent from that project's menu only", () => {
		const html = defaultsSection(data());
		// demo's menu offers its own house-copy once, not the shadowed installed one.
		expect(options(select(html, "demo"), "house-copy")).toBe(1);
		expect(select(html, "demo")).not.toMatch(/house-copy[^<]*installed/);
		expect(options(select(html, "shop"), "house-copy")).toBe(1);
		expect(options(select(html, "machine"), "house-copy")).toBe(1);
	});

	// Review: a missing machine default is not shown as what new tasks start with.
	test("an effective workflow that is not found says so, not that new tasks start with it", () => {
		const html = defaultsSection(
			data({
				machine: { ...data().machine, value: "ghost", missing: true },
				projects: [
					{
						...SHOP,
						effective: { name: "ghost", from: "machine", missing: true },
					},
				],
			}),
		);
		const effective = html.slice(html.indexOf('data-project="shop"'));
		expect(effective).toContain("ghost");
		expect(effective).toMatch(/not found/);
		expect(effective).not.toMatch(/start with it/);
	});

	test("the confirmation names the file written and says started tasks keep their workflow", () => {
		const html = confirmDefaultView({
			scope: "project",
			name: "web",
			file: "/src/demo/.factory/config.yaml",
			project: "demo",
		});
		expect(html).toContain("web");
		expect(html).toContain("/src/demo/.factory/config.yaml");
		expect(html).toMatch(/tasks already started keep their workflow/i);
		expect(html).toContain("data-confirm");
		expect(html).toContain("data-close");
		// Review round 3: the value written may be a short name: do not claim the literal line.
		expect(html).not.toContain("workflow: web");
		expect(html).toMatch(/sets the default to <b>web<\/b>/i);
		const clear = confirmDefaultView({
			scope: "machine",
			name: null,
			file: "/home/.factory/config.yaml",
		});
		expect(clear).toContain("Not set");
		expect(clear).toContain("/home/.factory/config.yaml");
	});
});

// Spec: AC-8 (rows grouped by project, badges, drawing on demand), AC-9 (error row),
// AC-10 (one Use as default… button), AC-11 (Uninstall).
describe("installedSection", () => {
	test("rows in the order given, each with its name, kind, source and number of steps", () => {
		const html = installedSection(data(), UI);
		const rows = rowsHtml(html);
		expect(rows).toHaveLength(ROWS.length);
		const web = rows[4] ?? "";
		expect(web).toContain("factory-workflow-web");
		expect(web).toContain("installed");
		expect(web).toContain("https://github.com/team/factory-workflow-web.git");
		expect(web).toContain("3 steps");
		expect(rows[0]).toContain("built-in");
	});

	test("a project's own workflow names its project, beyond its folder", () => {
		const rows = rowsHtml(installedSection(data(), UI));
		const house = (rows[1] ?? "").replaceAll("/src/demo/workflows/house", "");
		expect(house).toMatch(/project[\s\S]*demo/);
		const checkout = (rows[3] ?? "").replaceAll(
			"/src/shop/workflows/checkout",
			"",
		);
		expect(checkout).toMatch(/project[\s\S]*shop/);
		expect(checkout).not.toContain("demo");
	});

	test("badges: default of each project whose default it is, and the machine default", () => {
		const html = installedSection(
			data({
				rows: ROWS.map((r) =>
					r.name === "default" ? { ...r, machine_default: true } : r,
				),
			}),
			UI,
		);
		const rows = rowsHtml(html);
		expect(rows[4]).toContain("default of demo");
		expect(rows[4]).toContain("default of shop");
		expect(rows[4]).not.toContain("machine default");
		expect(rows[0]).toContain("machine default");
		expect(rows[0]).not.toContain("default of");
		expect(html).not.toContain("project default");
	});

	test("the drawing is shown on demand only", () => {
		const closed = installedSection(data(), UI);
		expect(closed).toContain('data-graph="factory-workflow-web"');
		expect(closed).not.toContain("factory-workflow-web-graph");
		const open = installedSection(data(), {
			...UI,
			open: "factory-workflow-web",
		});
		expect(open).toContain("factory-workflow-web-graph");
		expect(open).not.toContain("house-graph");
	});

	test("a folder that cannot be read shows its error instead of its steps, and can be uninstalled", () => {
		const broken = rowHtml(installedSection(data(), UI), "data-row", "broken");
		expect(broken).toContain(
			"/home/.factory/workflows/broken/process.yaml: invalid YAML",
		);
		expect(broken).not.toContain("steps");
		expect(broken).toContain('data-uninstall="broken"');
		expect(broken).not.toContain("data-use-default");
	});

	test("a shadowed installed workflow names the projects it is shadowed in", () => {
		const row = rowsHtml(installedSection(data(), UI))[6] ?? "";
		expect(row).toMatch(/shadowed/i);
		expect(row).toContain("demo");
	});

	test("one Use as default… button per readable row, and no first-round Use buttons", () => {
		const html = installedSection(data(), UI);
		const rows = rowsHtml(html);
		rows.forEach((row, i) => {
			const readable = ROWS[i]?.error === null;
			expect(row.split("data-use-default=").length - 1).toBe(readable ? 1 : 0);
			if (readable) expect(row).toContain("Use as default…");
		});
		expect(html).not.toContain('data-use="');
		expect(html).not.toContain("Use for this project");
		expect(html).not.toContain("Use on this machine");
	});

	test("the Use as default… button of a project's own workflow names its project", () => {
		const rows = rowsHtml(installedSection(data(), UI));
		expect(rows[1]).toMatch(
			/<button[^>]*data-use-default="house"[^>]*data-project="demo"|<button[^>]*data-project="demo"[^>]*data-use-default="house"/,
		);
		expect(rows[4]).toContain('data-use-default="factory-workflow-web"');
		expect(rows[4]).not.toContain("data-project=");
	});

	test("Uninstall only on installed rows", () => {
		const html = installedSection(data(), UI);
		const uninstall = [...html.matchAll(/data-uninstall="([^"]+)"/g)].map(
			(m) => m[1],
		);
		expect(uninstall).toEqual(["factory-workflow-web", "broken", "house-copy"]);
	});

	test("the uninstall confirmation names the folder deleted", () => {
		const html = confirmUninstallView(ROWS[4] as WorkflowRow);
		expect(html).toContain("/home/.factory/workflows/factory-workflow-web");
		expect(html).toContain("data-confirm");
		expect(html).toContain("data-close");
	});
});

const TARGETS: DefaultTarget[] = [
	{
		scope: "machine",
		target: "machine",
		file: "/home/.factory/config.yaml",
		current: null,
		state: "available",
	},
	{
		scope: "project",
		target: "demo",
		file: "/src/demo/.factory/config.yaml",
		current: "strict",
		state: "already",
	},
	{
		scope: "project",
		target: "gone",
		file: null,
		current: null,
		state: "disabled",
		reason: "project folder not found: /src/<gone>",
	},
	{
		scope: "project",
		target: "shop",
		file: "/src/shop/factory.yaml",
		current: "web",
		state: "available",
	},
];

/** The checkbox of a target. */
function checkbox(html: string, target: string): string {
	const found = [...html.matchAll(/<input[^>]*>/g)]
		.map((m) => m[0])
		.find((tag) => tag.includes(`data-target="${target}"`));
	if (!found) throw new Error(`no checkbox for ${target}`);
	return found;
}

/** The confirm button of a popup. */
function confirmButton(html: string): string {
	const found = html.match(
		/<button[^>]*data-confirm[^>]*>[^<]*<\/button>/,
	)?.[0];
	if (!found) throw new Error("no confirm button");
	return found;
}

// Spec: AC-4b (the popup: nothing ticked, already its default ticked and disabled,
// disabled targets with their reason, the confirm button counts), AC-4c (results).
describe("useAsDefaultView", () => {
	test("the title names the workflow; one checkbox per target with its file and current default", () => {
		const html = useAsDefaultView("strict", TARGETS, []);
		expect(html).toMatch(
			/Use <b>strict<\/b> as the default of…|Use strict as the default of…/,
		);
		for (const t of TARGETS) {
			const box = checkbox(html, targetKey(t));
			expect(box).toContain('type="checkbox"');
		}
		expect(html).toMatch(/this machine/i);
		expect(html).toContain("/home/.factory/config.yaml");
		expect(html).toContain("/src/shop/factory.yaml");
		expect(html).toContain("shop");
		expect(html).toContain("web");
	});

	test("nothing ticked at first; already its default is ticked and disabled; the confirm button is disabled", () => {
		const html = useAsDefaultView("strict", TARGETS, []);
		expect(checkbox(html, "machine")).not.toMatch(/\bchecked\b/);
		expect(checkbox(html, "machine")).not.toMatch(/\bdisabled\b/);
		expect(checkbox(html, "project:shop")).not.toMatch(/\bchecked\b/);
		expect(checkbox(html, "project:demo")).toMatch(/\bchecked\b/);
		expect(checkbox(html, "project:demo")).toMatch(/\bdisabled\b/);
		expect(html).toContain("already its default");
		expect(confirmButton(html)).toMatch(/\bdisabled\b/);
	});

	test("a disabled target shows its reason, escaped", () => {
		const html = useAsDefaultView("strict", TARGETS, []);
		expect(checkbox(html, "project:gone")).toMatch(/\bdisabled\b/);
		expect(checkbox(html, "project:gone")).not.toMatch(/\bchecked\b/);
		expect(html).toContain("project folder not found: /src/&lt;gone&gt;");
	});

	test("with two targets ticked, the confirm button reads Use as the default of 2 and is enabled", () => {
		const html = useAsDefaultView("strict", TARGETS, [
			"machine",
			"project:shop",
		]);
		expect(checkbox(html, "machine")).toMatch(/\bchecked\b/);
		expect(checkbox(html, "project:shop")).toMatch(/\bchecked\b/);
		const button = confirmButton(html);
		expect(button).toContain("Use as the default of 2");
		expect(button).not.toMatch(/\bdisabled\b/);
		expect(html).toContain("data-close");
	});

	test("recalls that tasks already started keep their workflow", () => {
		expect(useAsDefaultView("strict", TARGETS, [])).toMatch(
			/tasks already started keep their workflow/i,
		);
	});

	test("a project named machine has its own checkbox: ticking it does not tick the machine", () => {
		const targets: DefaultTarget[] = [
			{ ...(TARGETS[0] as DefaultTarget) },
			{
				scope: "project",
				target: "machine",
				file: "/src/machine/.factory/config.yaml",
				current: null,
				state: "available",
			},
		];
		const html = useAsDefaultView("strict", targets, ["project:machine"]);
		expect(checkbox(html, "project:machine")).toMatch(/\bchecked\b/);
		expect(checkbox(html, "machine")).not.toMatch(/\bchecked\b/);
		expect(confirmButton(html)).toContain("Use as the default of 1");
		expect(html).toContain("<b>This machine</b>");
		expect(html).toContain("<b>machine</b>");
	});

	test("no known project: only the machine", () => {
		const html = useAsDefaultView("strict", TARGETS.slice(0, 1), []);
		expect(checkbox(html, "machine")).toContain('type="checkbox"');
		expect(html).not.toContain('data-target="project:demo"');
	});
});

describe("defaultResultsView", () => {
	test("lists each target with its file, written or its error, escaped", () => {
		const results: DefaultResult[] = [
			{
				scope: "machine",
				target: "machine",
				file: "/home/.factory/config.yaml",
				ref: "strict",
				written: true,
			},
			{
				scope: "project",
				target: "demo",
				file: "/src/demo/.factory/config.yaml",
				ref: null,
				written: false,
				error:
					"EACCES: permission denied, open '/src/demo/.factory/config.yaml' <x>",
			},
			{
				scope: "project",
				target: "shop",
				file: "/src/shop/factory.yaml",
				ref: "strict",
				written: true,
			},
		];
		const html = defaultResultsView(results);
		const items = rowsHtml(html);
		expect(items).toHaveLength(3);
		expect(items[0]).toMatch(/this machine/i);
		expect(items[0]).toContain("/home/.factory/config.yaml");
		expect(items[0]).toMatch(/written/i);
		expect(items[1]).toContain("demo");
		expect(items[1]).toContain("/src/demo/.factory/config.yaml");
		expect(items[1]).not.toMatch(/>\s*written/i);
		expect(items[1]).toContain("permission denied");
		expect(items[1]).toContain("&lt;x&gt;");
		expect(items[2]).toContain("shop");
		expect(items[2]).toMatch(/written/i);
	});

	// Each row is a flex column: loose text or a second element would start a new line.
	test("keeps each outcome in a single element, so it reads on one line", () => {
		const row = (r: Partial<DefaultResult>) =>
			rowsHtml(
				defaultResultsView([
					{
						scope: "project",
						target: "demo",
						ref: "strict",
						written: true,
						...r,
					},
				] as DefaultResult[]),
			)[0];
		expect(row({})).toContain(
			'<span><span class="ok">written</span>: <code>strict</code></span></li>',
		);
		expect(row({ ref: null })).toContain(
			'<span><span class="ok">written</span>: Not set</span></li>',
		);
		expect(row({ written: false, error: "already its default" })).toContain(
			'<span class="note">already its default, unchanged</span></li>',
		);
		expect(row({ written: false, error: "EACCES" })).toContain(
			'<span class="alert error">not written: EACCES</span></li>',
		);
	});
});

const ENTRY = (
	extra: Partial<MarketplaceEntry> & { repo: string },
): MarketplaceEntry => {
	const name = extra.repo.split("/")[1] ?? "";
	return {
		title: name.replace(/^factory-(workflow-)?/, ""),
		url: `https://github.com/${extra.repo}`,
		clone_url: `https://github.com/${extra.repo}.git`,
		description: "",
		stars: 0,
		updated: "2026-12-01T00:00:00Z",
		...extra,
	};
};

const ENTRIES = [
	ENTRY({
		repo: "b/factory-workflow-strict-review",
		description: "Extra reviews",
		stars: 12,
	}),
	ENTRY({
		repo: "a/factory-workflow-web",
		description: "For web apps",
		stars: 5,
	}),
	ENTRY({
		repo: "c/design-first",
		description: "Design before code",
		stars: 1,
	}),
];

function market(extra: Partial<MarketView> = {}): MarketView {
	return {
		entries: ENTRIES,
		fetched_at: "2026-12-29T10:00:00.000Z",
		error: null,
		partial: false,
		installed: ["web"],
		...extra,
	};
}

const MARKET_UI: WorkflowsUi = { ...UI, tab: "marketplace" };

// Spec: AC-17 (list, filter, Installed badge), AC-19 (error), AC-20 (drawing), AC-21 (install confirmation), AC-23 (progress).
describe("marketplaceSection", () => {
	test("lists the workflows in the order given, with repo link, description and stars", () => {
		const html = marketplaceSection(market(), MARKET_UI);
		const order = ["strict-review", "web", "design-first"].map((t) =>
			html.indexOf(`>${t}<`),
		);
		expect(order.every((i) => i >= 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
		const strict = rowHtml(
			html,
			"data-entry",
			"b/factory-workflow-strict-review",
		);
		expect(strict).toContain(
			'href="https://github.com/b/factory-workflow-strict-review"',
		);
		expect(strict).toContain(">b/factory-workflow-strict-review<");
		expect(strict).toContain("Extra reviews");
		expect(strict).toContain("12");
		expect(html).toContain("data-refresh");
		expect(html).toContain("data-filter");
	});

	// Review round 2: the page keeps the focus on a re-render only for an element with an id.
	test("the filter has an id, so typing in it keeps the focus across re-renders", () => {
		const html = marketplaceSection(market(), MARKET_UI);
		expect(html).toMatch(/<input type="search" id="wfilter" data-filter/);
	});

	test("the filter narrows the list by name and description", () => {
		const byName = marketplaceSection(market(), {
			...MARKET_UI,
			filter: "WEB",
		});
		expect(byName).toContain('data-entry="a/factory-workflow-web"');
		expect(byName).not.toContain(
			'data-entry="b/factory-workflow-strict-review"',
		);
		const byDescription = marketplaceSection(market(), {
			...MARKET_UI,
			filter: "design before",
		});
		expect(byDescription).toContain('data-entry="c/design-first"');
		expect(byDescription).not.toContain('data-entry="a/factory-workflow-web"');
	});

	test("an installed workflow has the Installed badge and no Install buttons", () => {
		const html = marketplaceSection(market(), MARKET_UI);
		const web = rowHtml(html, "data-entry", "a/factory-workflow-web");
		expect(web).toContain("Installed");
		expect(web).not.toContain("data-install");
		const strict = rowHtml(
			html,
			"data-entry",
			"b/factory-workflow-strict-review",
		);
		expect(strict).toContain('data-install="b/factory-workflow-strict-review"');
		expect(strict).toContain(
			'data-install-use="b/factory-workflow-strict-review"',
		);
		expect(strict).toContain("Install and use as default…");
	});

	test("while an install runs, the install buttons are disabled and it shows progress", () => {
		const html = marketplaceSection(market(), {
			...MARKET_UI,
			installing: "b/factory-workflow-strict-review",
		});
		const strict = rowHtml(
			html,
			"data-entry",
			"b/factory-workflow-strict-review",
		);
		expect(strict).toMatch(/Installing/);
		const buttons = [
			...html.matchAll(/<button[^>]*data-install(-use)?="[^"]+"[^>]*>/g),
		].map((m) => m[0]);
		expect(buttons.length).toBeGreaterThan(0);
		expect(buttons.every((b) => b.includes("disabled"))).toBe(true);
	});

	test("when the list cannot be fetched: the error, the cached list with its date, and the website", () => {
		const html = marketplaceSection(
			market({
				error:
					"GitHub limits searches made without an account: run the same command again in a minute, or sign in with `gh auth login`",
			}),
			MARKET_UI,
		);
		expect(html).toContain("gh auth login");
		expect(html).toContain("2026-12-29");
		expect(html).toContain(
			'href="https://augmented-software-factory.com/marketplace/"',
		);
		expect(html).toContain('data-entry="a/factory-workflow-web"');
	});

	// Review round 2: a later page failing is not the marketplace being unreachable.
	test("a partial list says how many workflows could be fetched, not that GitHub is unreachable", () => {
		const html = marketplaceSection(
			market({
				error: "page 2: curl: (6) Could not resolve host",
				partial: true,
			}),
			MARKET_UI,
		);
		expect(html).not.toContain("cannot be reached");
		expect(html).toContain("Only the first 3 workflows could be fetched");
		expect(html).toContain("page 2: curl: (6) Could not resolve host");
		expect(html).toContain(
			'href="https://augmented-software-factory.com/marketplace/"',
		);
		expect(html).toContain('data-entry="a/factory-workflow-web"');
	});

	test("the drawing of an opened workflow, or a line with the repo link when it cannot be read", () => {
		const repo = "b/factory-workflow-strict-review";
		const open = marketplaceSection(market(), {
			...MARKET_UI,
			open: repo,
			process: { repo, graph: "┌ strict-graph", types: ["agent"], error: null },
		});
		expect(open).toContain("┌ strict-graph");
		expect(open).toContain(`data-graph="${repo}"`);
		const unreadable = marketplaceSection(market(), {
			...MARKET_UI,
			open: repo,
			process: { repo, graph: null, types: [], error: "no process.yaml" },
		});
		const row = rowHtml(unreadable, "data-entry", repo);
		expect(row).toMatch(/cannot be read|could not be read/);
		expect(row).toContain(`href="https://github.com/${repo}"`);
	});

	test("text from the repos is escaped", () => {
		const html = marketplaceSection(
			market({
				entries: [
					ENTRY({
						repo: "x/factory-workflow-evil",
						description: '<img src=x onerror="alert(1)">',
					}),
				],
			}),
			MARKET_UI,
		);
		expect(html).not.toContain("<img");
		expect(html).toContain("&lt;img");
	});

	test("the install confirmation has the repo link and the warning", () => {
		const entry = ENTRIES[0] as MarketplaceEntry;
		const html = confirmInstallView(entry, null);
		expect(html).toContain(`href="${entry.url}"`);
		expect(html).toContain(
			"A workflow holds instructions and scripts that run on your machine, and anyone can publish one. Look at its repo before you install it.",
		);
		expect(html).toContain("data-confirm");
		expect(html).not.toMatch(/as the default/i);
	});

	// Spec: AC-21 (Install and use as default…: the confirmation shows the ticked targets).
	test("install and use as default: the confirmation lists the ticked targets, the repo link and the warning", () => {
		const entry = ENTRIES[0] as MarketplaceEntry;
		const ticked = TARGETS.filter(
			(t) => t.target === "machine" || t.target === "shop",
		);
		const html = confirmInstallView(entry, ticked);
		expect(html).toContain(`href="${entry.url}"`);
		expect(html).toContain(
			"A workflow holds instructions and scripts that run on your machine, and anyone can publish one. Look at its repo before you install it.",
		);
		expect(html).toMatch(/as the default of/i);
		expect(html).toMatch(/this machine/i);
		expect(html).toContain("/home/.factory/config.yaml");
		expect(html).toContain("shop");
		expect(html).toContain("/src/shop/factory.yaml");
		expect(html).not.toContain("/src/demo/.factory/config.yaml");
		expect(html).toContain("data-confirm");
	});
});
