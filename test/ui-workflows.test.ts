import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { createHandler, type UiDeps } from "../src/ui/server";
import { demoProject, initRepo, marketplace, tmp, writeTree } from "./helpers";

const DRAW = "steps:\n  - id: draw\n    agent: spec\n";
const BASE = "http://127.0.0.1:4317";

function deps(home: string): UiDeps {
	return {
		home,
		port: 4317,
		version: "0.1.2",
		claudeDir: join(home, "claude"),
		latest: () => "0.1.2",
		apps: [],
		open: () => {},
	};
}

const get = (path: string) => new Request(`${BASE}${path}`);
const post = (path: string, body: unknown = {}, origin = BASE) =>
	new Request(`${BASE}${path}`, {
		method: "POST",
		headers: { origin, "content-type": "application/json" },
		body: JSON.stringify(body),
	});

/**
 * Two projects known to the factory (one task each): demo, with its own workflow
 * house, and shop. web is installed.
 */
function known(files: Record<string, string> = {}) {
	const { root, home } = demoProject({
		"workflows/house/process.yaml": DRAW,
		...files,
	});
	writeTree(home, { "workflows/web/process.yaml": DRAW });
	start({ cwd: root, home }, "a request", "feat/x");
	const shop = join(tmp(), "shop");
	initRepo(shop, { ".factory/config.yaml": "base_branch: main\n" });
	start({ cwd: shop, home }, "a request", "feat/y");
	return { root, shop, home, handle: createHandler(deps(home)) };
}

const projectConfig = (root: string) =>
	readFileSync(join(root, ".factory/config.yaml"), "utf8");
const machineConfig = (home: string) => {
	const file = join(home, "config.yaml");
	return existsSync(file) ? readFileSync(file, "utf8") : "";
};

/** A marketplace workflow as a local repo, listed by FACTORY_MARKETPLACE_URL. */
function published(
	full: string,
	files: Record<string, string> = { "process.yaml": DRAW },
) {
	const name = full.split("/")[1] ?? "";
	const repo = initRepo(join(tmp(), name), files);
	return `file://${repo}`;
}

const saved = process.env.FACTORY_MARKETPLACE_URL;
afterEach(() => {
	process.env.FACTORY_MARKETPLACE_URL = saved;
});

interface Result {
	target: string;
	file: string | null;
	written: boolean;
	error?: string;
}
const outcomes = (results: Result[]) => results.map((r) => [r.file, r.written]);

// Spec: AC-1, AC-2 (every known project, whatever the header menu shows), AC-3, AC-8.
describe("GET /api/workflows", () => {
	test("covers the machine and every known project, with every project's own workflows", async () => {
		const { root, shop, home, handle } = known();
		const res = await handle(get("/api/workflows"));
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.project).toBeUndefined();
		expect(json.effective).toBeUndefined();
		expect(json.machine).toMatchObject({
			file: join(home, "config.yaml"),
			value: null,
		});
		expect(json.projects).toEqual([
			expect.objectContaining({
				name: "demo",
				root,
				value: null,
				effective: { name: "default", from: "built-in" },
			}),
			expect.objectContaining({
				name: "shop",
				root: shop,
				value: null,
				effective: { name: "default", from: "built-in" },
			}),
		]);
		expect(
			json.rows.map(
				(r: { kind: string; name: string; project?: string }) =>
					`${r.kind}:${r.project ?? ""}:${r.name}`,
			),
		).toEqual(["built-in::default", "project:demo:house", "installed::web"]);
	});

	test("a project query makes no difference", async () => {
		const { handle } = known();
		const all = await (await handle(get("/api/workflows"))).json();
		for (const project of ["demo", "shop", "nope"]) {
			const res = await handle(get(`/api/workflows?project=${project}`));
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual(all);
		}
	});

	test("no known project: no project, the machine part still there", async () => {
		const home = tmp("factory-home-");
		const handle = createHandler(deps(home));
		const json = await (await handle(get("/api/workflows"))).json();
		expect(json.projects).toEqual([]);
		expect(json.machine.file).toBe(join(home, "config.yaml"));
		expect(json.rows.map((r: { kind: string }) => r.kind)).toEqual([
			"built-in",
		]);
	});

	test("GET /targets.js serves defaultTargets to the page", async () => {
		const { handle } = known();
		const res = await handle(get("/targets.js"));
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("javascript");
		expect(await res.text()).toContain("export function defaultTargets");
	});
});

// Spec: AC-4, AC-4b, AC-4c (ticked targets written, answered per target), AC-5..AC-7,
// AC-24 (names only, unknown project refused before anything is written, page Origin only).
describe("POST /api/workflows/default", () => {
	// Review round 2: `null` parses without throwing; it must not reach `"workflow" in body`.
	test.each([
		"/api/workflows/default",
		"/api/workflows/install",
		"/api/workflows/uninstall",
	])("a JSON null body on %s is a 400, not a crash", async (path) => {
		const { handle } = known();
		const res = await handle(post(path, null));
		expect(res.status).toBe(400);
	});

	test("a project named machine is a project: ticking it writes its config, not the machine's", async () => {
		const { home, handle } = known();
		// A project's name is its folder's.
		const other = join(tmp(), "machine");
		initRepo(other, { ".factory/config.yaml": "base_branch: main\n" });
		start({ cwd: other, home }, "a request", "feat/z");
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "web" },
				machine: false,
				projects: ["machine"],
			}),
		);
		expect(res.status).toBe(200);
		const { results } = await res.json();
		expect(results).toEqual([
			{
				scope: "project",
				target: "machine",
				file: join(other, ".factory/config.yaml"),
				ref: "web",
				written: true,
			},
		]);
		expect(projectConfig(other)).toContain("workflow: web\n");
		expect(machineConfig(home)).toBe("");
	});

	test("the machine and a project named machine, both ticked: each written once, in order", async () => {
		const { home, handle } = known();
		// A project's name is its folder's.
		const other = join(tmp(), "machine");
		initRepo(other, { ".factory/config.yaml": "base_branch: main\n" });
		start({ cwd: other, home }, "a request", "feat/z");
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "web" },
				machine: true,
				projects: ["machine"],
			}),
		);
		expect(res.status).toBe(200);
		const { results } = await res.json();
		expect(
			results.map((r: Result & { scope: string }) => [r.scope, r.file]),
		).toEqual([
			["machine", join(home, "config.yaml")],
			["project", join(other, ".factory/config.yaml")],
		]);
		expect(machineConfig(home)).toBe("workflow: web\n");
		expect(projectConfig(other)).toContain("workflow: web\n");
	});

	test("writes the machine and the ticked projects, and answers per target", async () => {
		const { root, shop, home, handle } = known();
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "web" },
				machine: true,
				projects: ["demo", "shop"],
			}),
		);
		expect(res.status).toBe(200);
		const { results } = await res.json();
		expect(outcomes(results)).toEqual([
			[join(home, "config.yaml"), true],
			[join(root, ".factory/config.yaml"), true],
			[join(shop, ".factory/config.yaml"), true],
		]);
		expect(machineConfig(home)).toBe("workflow: web\n");
		expect(projectConfig(root)).toBe("workflow: web\nbase_branch: main\n");
		expect(projectConfig(shop)).toBe("workflow: web\nbase_branch: main\n");
	});

	test("only the ticked targets are written", async () => {
		const { root, shop, home, handle } = known();
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "web" },
				machine: false,
				projects: ["shop"],
			}),
		);
		expect(res.status).toBe(200);
		expect(projectConfig(shop)).toContain("workflow: web\n");
		expect(projectConfig(root)).toBe("base_branch: main\n");
		expect(machineConfig(home)).toBe("");
	});

	test("workflow null clears the default of one project", async () => {
		const { root, shop, handle } = known();
		writeFileSync(
			join(root, ".factory/config.yaml"),
			"workflow: web\nbase_branch: main\n",
		);
		writeFileSync(join(shop, ".factory/config.yaml"), "workflow: web\n");
		const res = await handle(
			post("/api/workflows/default", {
				workflow: null,
				machine: false,
				projects: ["demo"],
			}),
		);
		expect(res.status).toBe(200);
		expect(projectConfig(root)).toBe("base_branch: main\n");
		expect(projectConfig(shop)).toBe("workflow: web\n");
	});

	test("a project's own workflow can be the default of its project", async () => {
		const { root, handle } = known();
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "house", project: "demo" },
				machine: false,
				projects: ["demo"],
			}),
		);
		expect(res.status).toBe(200);
		expect(projectConfig(root)).toContain("workflow: house\n");
	});

	test("one target that cannot be written: 200, its error names the file, the others are written", async () => {
		const { root, shop, home, handle } = known();
		const file = join(root, ".factory/config.yaml");
		chmodSync(file, 0o444);
		let res: Response;
		try {
			res = await handle(
				post("/api/workflows/default", {
					workflow: { name: "web" },
					machine: true,
					projects: ["demo", "shop"],
				}),
			);
		} finally {
			chmodSync(file, 0o644);
		}
		expect(res.status).toBe(200);
		const { results } = await res.json();
		expect(outcomes(results)).toEqual([
			[join(home, "config.yaml"), true],
			[file, false],
			[join(shop, ".factory/config.yaml"), true],
		]);
		expect(results[1].error).toContain(file);
		expect(machineConfig(home)).toBe("workflow: web\n");
		expect(projectConfig(shop)).toContain("workflow: web\n");
	});

	test.each([
		[
			"an unknown project, even with the machine and a known project ticked",
			{ workflow: { name: "web" }, machine: true, projects: ["demo", "nope"] },
			/nope/,
		],
		[
			"no target",
			{ workflow: { name: "web" }, machine: false, projects: [] },
			/target/i,
		],
		[
			"another project's own workflow",
			{
				workflow: { name: "house", project: "demo" },
				machine: false,
				projects: ["demo", "shop"],
			},
			/demo/,
		],
		[
			"a project's own workflow for the machine",
			{
				workflow: { name: "house", project: "demo" },
				machine: true,
				projects: [],
			},
			/house[\s\S]*machine/,
		],
		[
			"an unknown workflow",
			{ workflow: { name: "ghost" }, machine: true, projects: ["demo"] },
			/ghost/,
		],
		[
			"a path",
			{
				workflow: { name: "./workflows/house" },
				machine: false,
				projects: ["demo"],
			},
			/workflows\/house/,
		],
		[
			"a git URL",
			{
				workflow: { name: "https://example.com/x.git" },
				machine: true,
				projects: [],
			},
			/example\.com/,
		],
		[
			"projects that is not a list of names",
			{ workflow: { name: "web" }, machine: false, projects: "demo" },
			/projects/,
		],
	])("refuses %s with 400, writing nothing", async (_, body, message) => {
		const { root, shop, home, handle } = known();
		const res = await handle(post("/api/workflows/default", body));
		expect(res.status).toBe(400);
		expect((await res.json()).error).toMatch(message);
		expect(projectConfig(root)).toBe("base_branch: main\n");
		expect(projectConfig(shop)).toBe("base_branch: main\n");
		expect(machineConfig(home)).toBe("");
	});

	test("the first round's shape (scope, project, name) is refused, naming the new one", async () => {
		const { root, home, handle } = known();
		const res = await handle(
			post("/api/workflows/default", {
				scope: "project",
				project: "demo",
				name: "web",
			}),
		);
		expect(res.status).toBe(400);
		const { error } = await res.json();
		expect(error).toContain("workflow");
		expect(error).toContain("machine");
		expect(error).toContain("projects");
		expect(projectConfig(root)).toBe("base_branch: main\n");
		expect(machineConfig(home)).toBe("");
	});

	// Review round 3, spec AC-24: the server, not only the view, refuses a shadowed name.
	test("refuses an installed workflow shadowed in a ticked project by its own folder, writing nothing", async () => {
		const { root, home, handle } = known();
		writeTree(root, { "workflows/web/process.yaml": DRAW });
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": DRAW });
		const before = projectConfig(root);
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "factory-workflow-web" },
				machine: true,
				projects: ["demo"],
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain(join(root, "workflows/web"));
		expect(projectConfig(root)).toBe(before);
		expect(machineConfig(home)).toBe("");
	});

	test("an invalid workflow: 400 with the error naming the file, nothing written", async () => {
		const { root, home, handle } = known();
		writeTree(home, { "workflows/bad/process.yaml": "steps: []\n" });
		const before = projectConfig(root);
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "bad" },
				machine: true,
				projects: ["demo"],
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain("bad/process.yaml");
		expect(projectConfig(root)).toBe(before);
		expect(machineConfig(home)).toBe("");
	});

	// Beyond the plan: a target that already has it is answered, not rewritten.
	test("a target that already uses it is answered as already its default, its file untouched", async () => {
		const { root, shop, handle } = known();
		writeFileSync(join(root, ".factory/config.yaml"), "workflow: web\n");
		const res = await handle(
			post("/api/workflows/default", {
				workflow: { name: "web" },
				machine: false,
				projects: ["demo", "shop"],
			}),
		);
		expect(res.status).toBe(200);
		const { results } = await res.json();
		expect(
			results.map((r: Result) => [r.target, r.written, r.error ?? null]),
		).toEqual([
			["demo", false, "already its default"],
			["shop", true, null],
		]);
		expect(projectConfig(root)).toBe("workflow: web\n");
		expect(projectConfig(shop)).toContain("workflow: web\n");
	});

	test("refused from another origin, accepted from the page", async () => {
		const { home, handle } = known();
		const body = { workflow: { name: "web" }, machine: true, projects: [] };
		const res = await handle(
			post("/api/workflows/default", body, "https://evil.example"),
		);
		expect(res.status).toBe(403);
		expect(machineConfig(home)).toBe("");
		expect((await handle(post("/api/workflows/default", body))).status).toBe(
			200,
		);
		expect(machineConfig(home)).toBe("workflow: web\n");
	});
});

// Spec: AC-21, AC-22 (install from the server's marketplace list only, then the ticked
// targets), AC-24 (every check before cloning).
describe("POST /api/workflows/install", () => {
	test("installs a marketplace workflow, which the Installed list then shows", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const res = await handle(
			post("/api/workflows/install", { repo: "team/factory-workflow-api" }),
		);
		expect(res.status).toBe(200);
		expect(
			existsSync(join(home, "workflows/factory-workflow-api/process.yaml")),
		).toBe(true);
		const json = await (await handle(get("/api/workflows"))).json();
		expect(json.rows.map((r: { name: string }) => r.name)).toContain(
			"factory-workflow-api",
		);
	});

	// Review: the install route reads the cached list, even stale, and never refetches it.
	test("installs from a cached list more than an hour old, without fetching the list again", async () => {
		const { home, handle } = known();
		const clone_url = published("team/factory-workflow-api");
		writeTree(home, {
			"cache/marketplace.json": JSON.stringify({
				fetched_at: "2020-01-01T00:00:00.000Z",
				entries: [
					{
						title: "api",
						repo: "team/factory-workflow-api",
						url: "https://github.com/team/factory-workflow-api",
						clone_url,
						description: "",
						stars: 0,
						updated: "2020-01-01T00:00:00Z",
					},
				],
			}),
		});
		// A fetch would answer a list without it.
		process.env.FACTORY_MARKETPLACE_URL = marketplace({});
		const res = await handle(
			post("/api/workflows/install", { repo: "team/factory-workflow-api" }),
		);
		expect(res.status).toBe(200);
		expect(
			existsSync(join(home, "workflows/factory-workflow-api/process.yaml")),
		).toBe(true);
		const cache = JSON.parse(
			readFileSync(join(home, "cache/marketplace.json"), "utf8"),
		);
		expect(cache.fetched_at).toBe("2020-01-01T00:00:00.000Z");
	});

	// Review round 3: a partial list is cached marked partial, and its workflows install.
	test("installs a workflow that only a partial list holds", async () => {
		const { home, handle } = known();
		const clone_url = published("team/factory-workflow-api");
		writeTree(home, {
			"cache/marketplace.json": JSON.stringify({
				fetched_at: "2026-12-29T10:00:00.000Z",
				partial: true,
				entries: [
					{
						title: "api",
						repo: "team/factory-workflow-api",
						url: "https://github.com/team/factory-workflow-api",
						clone_url,
						description: "",
						stars: 0,
						updated: "2026-12-01T00:00:00Z",
					},
				],
			}),
		});
		process.env.FACTORY_MARKETPLACE_URL = marketplace({});
		const res = await handle(
			post("/api/workflows/install", { repo: "team/factory-workflow-api" }),
		);
		expect(res.status).toBe(200);
		expect(
			existsSync(join(home, "workflows/factory-workflow-api/process.yaml")),
		).toBe(true);
	});

	test("install and use as the default of the machine and a project: both written, results per target", async () => {
		const { root, shop, home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/factory-workflow-api",
				default: { machine: true, projects: ["demo"] },
			}),
		);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.installed).toBe("factory-workflow-api");
		expect(outcomes(json.results)).toEqual([
			[join(home, "config.yaml"), true],
			[join(root, ".factory/config.yaml"), true],
		]);
		expect(machineConfig(home)).toBe("workflow: api\n");
		expect(projectConfig(root)).toContain("workflow: api\n");
		expect(projectConfig(shop)).toBe("base_branch: main\n");
	});

	test("a ticked target that cannot be written after the install: 200, installed, its error in the results", async () => {
		const { root, shop, home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const file = join(root, ".factory/config.yaml");
		chmodSync(file, 0o444);
		let res: Response;
		try {
			res = await handle(
				post("/api/workflows/install", {
					repo: "team/factory-workflow-api",
					default: { machine: false, projects: ["demo", "shop"] },
				}),
			);
		} finally {
			chmodSync(file, 0o644);
		}
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(outcomes(json.results)).toEqual([
			[file, false],
			[join(shop, ".factory/config.yaml"), true],
		]);
		expect(json.results[0].error).toContain(file);
		expect(existsSync(join(home, "workflows/factory-workflow-api"))).toBe(true);
	});

	// Review: the project's own folder of the same name would win over the installed one.
	test("a ticked project with its own folder of that name: 400 before cloning, nothing installed or written", async () => {
		const { root, home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/house": published("team/house"),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/house",
				default: { machine: true, projects: ["demo"] },
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain(join(root, "workflows/house"));
		expect(existsSync(join(home, "workflows/house"))).toBe(false);
		expect(projectConfig(root)).toBe("base_branch: main\n");
		expect(machineConfig(home)).toBe("");
	});

	test("an unknown project: 400 before cloning, nothing installed", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/factory-workflow-api",
				default: { machine: true, projects: ["nope"] },
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain("nope");
		expect(existsSync(join(home, "workflows/factory-workflow-api"))).toBe(
			false,
		);
		expect(machineConfig(home)).toBe("");
	});

	test("the first round's shape (use, project) is refused, nothing installed", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/factory-workflow-api",
				use: "project",
				project: "demo",
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain("default");
		expect(existsSync(join(home, "workflows/factory-workflow-api"))).toBe(
			false,
		);
	});

	// Spec: edge case "a marketplace repo whose short name is default".
	test("a repo whose short name is default is made a default by its full name", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-default": published(
				"team/factory-workflow-default",
			),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/factory-workflow-default",
				default: { machine: true, projects: [] },
			}),
		);
		expect(res.status).toBe(200);
		expect(machineConfig(home)).toBe("workflow: factory-workflow-default\n");
	});

	test("a repo not in the marketplace list is refused", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const res = await handle(
			post("/api/workflows/install", { repo: "evil/factory-workflow-x" }),
		);
		expect(res.status).toBe(400);
		expect(existsSync(join(home, "workflows/factory-workflow-x"))).toBe(false);
	});

	test("an already installed workflow is refused", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/web": published("team/web"),
		});
		const res = await handle(
			post("/api/workflows/install", { repo: "team/web" }),
		);
		expect(res.status).toBe(400);
		expect(readFileSync(join(home, "workflows/web/process.yaml"), "utf8")).toBe(
			DRAW,
		);
	});

	test("a workflow that fails its check leaves nothing behind, says why, and writes no default", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-bad": published("team/factory-workflow-bad", {
				"process.yaml": "steps: []\n",
			}),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/factory-workflow-bad",
				default: { machine: true, projects: [] },
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain(
			"the process must have at least one step",
		);
		expect(existsSync(join(home, "workflows/factory-workflow-bad"))).toBe(
			false,
		);
		expect(machineConfig(home)).toBe("");
	});

	test("refused from another origin, accepted from the page", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const body = { repo: "team/factory-workflow-api" };
		const res = await handle(
			post("/api/workflows/install", body, "https://evil.example"),
		);
		expect(res.status).toBe(403);
		expect(existsSync(join(home, "workflows/factory-workflow-api"))).toBe(
			false,
		);
		expect((await handle(post("/api/workflows/install", body))).status).toBe(
			200,
		);
	});

	// Spec: AC-23, edge case "two installs of the same workflow at once".
	test("two installs of the same workflow at once: the second is refused", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const body = { repo: "team/factory-workflow-api" };
		const answers = await Promise.all([
			handle(post("/api/workflows/install", body)),
			handle(post("/api/workflows/install", body)),
		]);
		const statuses = answers.map((a) => a.status).sort();
		expect(statuses[0]).toBe(200);
		expect([400, 409]).toContain(statuses[1] as number);
		expect(
			existsSync(join(home, "workflows/factory-workflow-api/process.yaml")),
		).toBe(true);
	});
});

// Spec: AC-11, AC-12 (uninstall from the dashboard, with the CLI's refusals).
describe("POST /api/workflows/uninstall", () => {
	test("deletes an installed workflow", async () => {
		const { home, handle } = known();
		const res = await handle(post("/api/workflows/uninstall", { name: "web" }));
		expect(res.status).toBe(200);
		expect(existsSync(join(home, "workflows/web"))).toBe(false);
	});

	test("refused with the CLI's message, deleting nothing", async () => {
		const { home, handle } = known();
		writeTree(home, { "config.yaml": "workflow: web\n" });
		const res = await handle(post("/api/workflows/uninstall", { name: "web" }));
		expect(res.status).toBe(400);
		expect((await res.json()).error).toBe(
			`web is the machine default (${join(home, "config.yaml")}): clear or change the machine default first`,
		);
		expect(existsSync(join(home, "workflows/web"))).toBe(true);
	});

	test("a project workflow or a path is refused", async () => {
		const { root, handle } = known();
		for (const name of ["house", "../demo", "default"]) {
			const res = await handle(post("/api/workflows/uninstall", { name }));
			expect(res.status).toBe(400);
		}
		expect(existsSync(join(root, "workflows/house"))).toBe(true);
	});

	test("refused from another origin, accepted from the page", async () => {
		const { home, handle } = known();
		const body = { name: "web" };
		const res = await handle(
			post("/api/workflows/uninstall", body, "https://evil.example"),
		);
		expect(res.status).toBe(403);
		expect(existsSync(join(home, "workflows/web"))).toBe(true);
		expect((await handle(post("/api/workflows/uninstall", body))).status).toBe(
			200,
		);
	});
});

// Spec: AC-17..AC-20 (the marketplace list from the server, its cache, Refresh, errors, drawing).
describe("marketplace routes", () => {
	test("GET /api/marketplace lists the workflows and which short names are installed", async () => {
		const { handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-web": {
				clone_url: published("team/factory-workflow-web"),
				description: "For web apps",
				stargazers_count: 4,
			},
		});
		const res = await handle(get("/api/marketplace"));
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.error).toBeNull();
		expect(json.fetched_at).toEqual(expect.any(String));
		expect(json.entries).toEqual([
			expect.objectContaining({
				title: "web",
				repo: "team/factory-workflow-web",
				description: "For web apps",
				stars: 4,
			}),
		]);
		expect(json.installed).toEqual(["web"]);
	});

	test("answers from the cache; Refresh fetches again", async () => {
		const { handle } = known();
		const url = marketplace({
			"team/factory-workflow-web": published("team/factory-workflow-web"),
		});
		process.env.FACTORY_MARKETPLACE_URL = url;
		await handle(get("/api/marketplace"));
		const file = url.replace("file://", "");
		const next = JSON.parse(readFileSync(file, "utf8"));
		next.items[0].description = "Changed";
		writeFileSync(file, JSON.stringify(next));
		const cached = await (await handle(get("/api/marketplace"))).json();
		expect(cached.entries[0].description).toBe("");
		const refreshed = await (
			await handle(post("/api/marketplace/refresh"))
		).json();
		expect(refreshed.entries[0].description).toBe("Changed");
	});

	test("unreachable: the error, with the last list and its date", async () => {
		const { handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-web": published("team/factory-workflow-web"),
		});
		const first = await (await handle(get("/api/marketplace"))).json();
		process.env.FACTORY_MARKETPLACE_URL = `file://${join(tmp(), "missing.json")}`;
		const res = await handle(post("/api/marketplace/refresh"));
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(typeof json.error).toBe("string");
		expect(json.entries).toEqual(first.entries);
		expect(json.fetched_at).toBe(first.fetched_at);
	});

	test("GET /api/marketplace/process draws a marketplace workflow", async () => {
		const { handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		const res = await handle(
			get("/api/marketplace/process?repo=team/factory-workflow-api"),
		);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.steps).toBe(1);
		expect(json.types).toEqual(["agent"]);
		expect(json.graph).toContain("draw");
	});

	test("a process that cannot be read: 502 with the error and the repo's link; unknown repo: 404", async () => {
		const { handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api", {
				"notes.md": "x",
			}),
		});
		const res = await handle(
			get("/api/marketplace/process?repo=team/factory-workflow-api"),
		);
		expect(res.status).toBe(502);
		const json = await res.json();
		expect(typeof json.error).toBe("string");
		expect(json.url).toBe("https://github.com/team/factory-workflow-api");
		const unknown = await handle(get("/api/marketplace/process?repo=evil/x"));
		expect(unknown.status).toBe(404);
	});
});

// Beyond the plan: checks made before anything is installed or read.
describe("workflows routes, more cases", () => {
	test("a repo that is not owner/name is refused", async () => {
		const { handle } = known();
		const res = await handle(
			post("/api/workflows/install", { repo: "../../etc" }),
		);
		expect(res.status).toBe(400);
	});

	test("a project whose folder is gone: 200 with its error naming the folder, the other project intact", async () => {
		const { root, handle } = known();
		const { rmSync } = await import("node:fs");
		rmSync(root, { recursive: true, force: true });
		const res = await handle(get("/api/workflows"));
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.projects[0].name).toBe("demo");
		expect(json.projects[0].error).toContain(root);
		expect(json.projects[1]).toMatchObject({ name: "shop", error: null });
		expect(json.machine.error).toBeNull();
	});
});

// Review fixes: names that clash, and a list that is not refetched on each request.
describe("install and defaults: names that clash", () => {
	test("a repo named default is refused before anything is cloned", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/default": published("team/default"),
		});
		const res = await handle(
			post("/api/workflows/install", {
				repo: "team/default",
				default: { machine: true, projects: [] },
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain("built-in workflow");
		expect(existsSync(join(home, "workflows/default"))).toBe(false);
		expect(machineConfig(home)).toBe("");
	});

	test("a repo published after the list was fetched needs a Refresh, not a refetch per request", async () => {
		const { home, handle } = known();
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
		});
		expect((await handle(get("/api/marketplace"))).status).toBe(200);
		process.env.FACTORY_MARKETPLACE_URL = marketplace({
			"team/factory-workflow-api": published("team/factory-workflow-api"),
			"team/factory-workflow-new": published("team/factory-workflow-new"),
		});
		const body = { repo: "team/factory-workflow-new" };
		const refused = await handle(post("/api/workflows/install", body));
		expect(refused.status).toBe(400);
		expect((await refused.json()).error).toContain("Refresh");
		expect(existsSync(join(home, "workflows/factory-workflow-new"))).toBe(
			false,
		);
		await handle(post("/api/marketplace/refresh"));
		expect((await handle(post("/api/workflows/install", body))).status).toBe(
			200,
		);
	});

	test("the machine default flag is on the installed row, not on the project's folder of the same name", async () => {
		const { home, handle } = known();
		writeTree(home, {
			"workflows/house/process.yaml": DRAW,
			"config.yaml": "workflow: house\n",
		});
		const json = await (await handle(get("/api/workflows"))).json();
		const flags = json.rows
			.filter((r: { name: string }) => r.name === "house")
			.map(
				(r: { kind: string; machine_default: boolean }) =>
					`${r.kind}:${r.machine_default}`,
			);
		expect(flags).toEqual(["project:false", "installed:true"]);
		expect(json.machine.missing).toBe(false);
	});
});

// Review fix: an open task whose workflow cannot be told is shown as a problem, not dropped silently.
describe("open tasks with a broken machine config", () => {
	test("uiState names the task and the error", async () => {
		const { uiState } = await import("../src/ui/data");
		const { readTask, saveTask } = await import("../src/state");
		const { home } = known();
		const task = readTask(home, "demo", "feat/x");
		if (!task) throw new Error("missing task");
		const { workflow_ref: _, ...old } = task;
		saveTask(home, old);
		writeFileSync(join(home, "config.yaml"), "workflow: [broken\n");
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		// shop's task records its workflow: still shown.
		expect(state.tasks.map((t) => t.project)).toEqual(["shop"]);
		expect(state.problems).toEqual([
			{
				project: "demo",
				branch: "feat/x",
				error: expect.stringContaining(join(home, "config.yaml")),
			},
		]);
	});
});
