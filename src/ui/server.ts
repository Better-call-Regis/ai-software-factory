import { existsSync } from "node:fs";
import { join } from "node:path";
import { answer } from "../commands/answer";
import { approve } from "../commands/approve";
import { feedback } from "../commands/feedback";
import { remove } from "../commands/remove";
import { chooseDefaults, type DefaultResult } from "../defaults";
import {
	defaultRepoRefusal,
	type FoundWorkflow,
	findWorkflow,
	gitRepoName,
} from "../find-workflow";
import { processGraph } from "../graph";
import { marketplaceProcess, workflowTitle } from "../marketplace";
import {
	cachedMarketplaceEntries,
	marketplaceList,
} from "../marketplace-cache";
import { readTask } from "../state";
import { uninstallWorkflow } from "../uninstall-workflow";
import {
	type LatestFetch,
	latestVersion,
	outdatedSkills,
	refreshLatest,
} from "../update";
import { installedWorkflows } from "../workflow";
import {
	defaultsInfo,
	knownProjects,
	listWorkflows,
	type WorkflowsData,
} from "../workflows-list";
import type { AgentApp } from "./apps";
import { pastTasks, taskDetail, taskReport, uiState } from "./data";
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import logosSource from "./logos.ts" with { type: "text" };
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import markdownSource from "./markdown.ts" with { type: "text" };
import { notifications, type Snapshot } from "./notify";
import pageFile from "./page.html" with { type: "text" };
import type { DefaultTarget, TargetWorkflow } from "./targets";
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import targetsSource from "./targets.ts" with { type: "text" };
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import viewSource from "./view.ts" with { type: "text" };

// Imported as text, though Bun types every .html import as a bundle.
const page = pageFile as unknown as string;

/** The page's modules, typed and tested in TypeScript, sent to the browser as JavaScript. */
const browserJs = (source: unknown) =>
	new Bun.Transpiler({ loader: "ts" }).transformSync(source as string);
const modules: Record<string, string> = {
	"/markdown.js": browserJs(markdownSource),
	"/logos.js": browserJs(logosSource),
	"/view.js": browserJs(viewSource),
	"/targets.js": browserJs(targetsSource),
};

/**
 * defaultTargets, from the same source as the page's /targets.js: a compiled binary
 * cannot import one file both as text and as a module, so the server loads that text.
 */
const { defaultTargets } = (await import(
	`data:text/javascript;base64,${Buffer.from(modules["/targets.js"] ?? "").toString("base64")}`
)) as typeof import("./targets");

export interface UiDeps {
	home: string;
	/** Port the server listens on, for the Host and Origin checks. */
	port: number;
	version: string;
	claudeDir: string;
	/** Where the latest release comes from; null when update checks are off. */
	latest: LatestFetch | null;
	/** Coding agents installed on this machine. */
	apps: AgentApp[];
	/** Opens one of them on a new session in a folder. */
	open: (app: string, folder?: string) => void | Promise<void>;
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json; charset=utf-8" },
	});

const fail = (status: number, error: string) => json({ error }, status);

interface Action {
	project?: unknown;
	branch?: unknown;
	text?: unknown;
	goto?: unknown;
	id?: unknown;
	snapshot?: unknown;
	app?: unknown;
}

/** Request handler of `factory ui`, kept apart from the server so tests call it directly. */
export function createHandler(
	deps: UiDeps,
): (req: Request) => Promise<Response> {
	const hosts = [`127.0.0.1:${deps.port}`, `localhost:${deps.port}`];
	const origins = hosts.map((h) => `http://${h}`);

	const state = (force = false) => {
		let latest: string | null = null;
		if (deps.latest) {
			try {
				latest = force
					? refreshLatest(deps.home, deps.latest)
					: latestVersion(deps.home, deps.latest);
			} catch {
				latest = null;
			}
		}
		return uiState(deps.home, {
			version: deps.version,
			latest,
			skills: outdatedSkills(deps.claudeDir),
			claudeDir: deps.claudeDir,
			checks: deps.latest !== null,
			apps: deps.apps,
		});
	};

	const act = (body: Action, run: (cwd: string, branch: string) => void) => {
		if (typeof body.project !== "string" || typeof body.branch !== "string")
			return fail(400, "project and branch are required");
		const task = readTask(deps.home, body.project, body.branch);
		if (!task) return fail(404, `no task ${body.branch} in ${body.project}`);
		try {
			run(task.project_root, task.branch);
		} catch (e) {
			return fail(400, (e as Error).message);
		}
		return json(
			taskDetail(deps.home, body.project, body.branch, deps.claudeDir),
		);
	};

	const removeTask = (body: Action) => {
		if (typeof body.project !== "string" || typeof body.branch !== "string")
			return fail(400, "project and branch are required");
		if (!readTask(deps.home, body.project, body.branch))
			return fail(404, `no task ${body.branch} in ${body.project}`);
		try {
			remove(deps.home, body.project, body.branch);
		} catch (e) {
			return fail(400, (e as Error).message);
		}
		return json({ removed: body.branch });
	};

	/** Opens a new session; the folder comes from factory's tasks, never from the request. */
	const openApp = async (body: Action) => {
		const app = deps.apps.find((a) => a.id === body.app);
		if (!app) return fail(400, "this coding agent is not installed here");
		let folder: string | undefined;
		if (body.project) {
			const found = projectRoot(deps.home, String(body.project));
			if (found instanceof Response) return found;
			folder = found;
			if (!existsSync(folder))
				return fail(404, `the project's folder is gone: ${folder}`);
		}
		try {
			await deps.open(app.id, folder);
		} catch (e) {
			return fail(500, (e as Error).message);
		}
		return json({ opened: app });
	};

	const workflows = createWorkflowRoutes(deps.home);

	return async (req) => {
		const url = new URL(req.url);
		// Only this machine's address: a page served from another site cannot reach the API (DNS rebinding).
		if (!hosts.includes(req.headers.get("host") ?? url.host))
			return fail(403, "unknown host");

		if (req.method === "GET") {
			if (url.pathname === "/")
				return new Response(page, {
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			const js = modules[url.pathname];
			if (js !== undefined)
				return new Response(js, {
					headers: { "content-type": "text/javascript; charset=utf-8" },
				});
			if (url.pathname === "/api/state") return json(state());
			if (url.pathname === "/api/history")
				return json({
					tasks: pastTasks(deps.home, { claudeDir: deps.claudeDir }),
				});
			if (url.pathname === "/api/task") {
				const project = url.searchParams.get("project") ?? "";
				const branch = url.searchParams.get("branch") ?? "";
				try {
					const detail = taskDetail(deps.home, project, branch, deps.claudeDir);
					return detail ? json(detail) : fail(404, "no such task");
				} catch (e) {
					return fail(500, (e as Error).message);
				}
			}
			const read = workflows.get(url);
			if (read) return read;
			if (url.pathname === "/api/report") {
				const of = (key: string) => url.searchParams.get(key) ?? "";
				try {
					const report = taskReport(
						deps.home,
						of("project"),
						of("branch"),
						of("name"),
					);
					return report ? json(report) : fail(404, "no such report");
				} catch (e) {
					return fail(500, (e as Error).message);
				}
			}
			return fail(404, "not found");
		}

		if (req.method !== "POST") return fail(405, "method not allowed");
		// Actions only from the page itself (no cross-site request).
		if (!origins.includes(req.headers.get("origin") ?? ""))
			return fail(403, "actions are only accepted from the factory page");
		let body: Action = {};
		try {
			const parsed: unknown = await req.json();
			// `null`, a number or an array parse fine but are not a body to act on.
			if (
				typeof parsed === "object" &&
				parsed !== null &&
				!Array.isArray(parsed)
			)
				body = parsed as Action;
		} catch {
			body = {};
		}
		const home = deps.home;
		const done = workflows.post(url.pathname, body as Record<string, unknown>);
		if (done) return done;
		switch (url.pathname) {
			case "/api/update-check":
				return json(state(true));
			case "/api/notifications": {
				// Read only: the desktop app asks every few seconds what to notify.
				const before =
					typeof body.snapshot === "object" && body.snapshot !== null
						? (body.snapshot as Snapshot)
						: null;
				return json(notifications(before, state().tasks));
			}
			case "/api/open":
				return openApp(body);
			case "/api/remove":
				return removeTask(body);
			case "/api/answer":
				return act(body, (cwd, branch) =>
					answer(
						{ cwd, home },
						typeof body.text === "string" ? body.text : "",
						typeof body.id === "number" ? body.id : undefined,
						branch,
					),
				);
			case "/api/approve":
				return act(body, (cwd, branch) => approve({ cwd, home }, branch));
			case "/api/feedback":
				return act(body, (cwd, branch) =>
					feedback(
						{ cwd, home },
						typeof body.text === "string" ? body.text : "",
						typeof body.goto === "string" ? body.goto : undefined,
						branch,
					),
				);
		}
		return fail(404, "not found");
	};
}

/** Root folder of a project the factory knows: that of its most recent task. */
export function projectRoot(home: string, project: string): string | Response {
	const root = knownProjects(home).find((p) => p.name === project)?.root;
	return root ?? fail(404, `no project ${project}`);
}

/**
 * The Workflows view's routes. Every action takes names (workflow, owner/repo,
 * project), never a path or a URL: folders come from the factory's own lists.
 */
function createWorkflowRoutes(home: string) {
	const env = () => process.env;

	/**
	 * The repo in the cached list, whatever its age. One published since is not looked
	 * for: refetching the list here would use up GitHub's search limit and block the
	 * server; Refresh does it.
	 */
	const marketEntry = (repo: string) =>
		cachedMarketplaceEntries(home, env()).find((e) => e.repo === repo) ?? null;
	const market = (force: boolean) => ({
		...marketplaceList(home, env(), { force }),
		installed: [...new Set(installedWorkflows(home).map(workflowTitle))],
	});

	const data = (): WorkflowsData => {
		const projects = knownProjects(home);
		const info = defaultsInfo(home, projects);
		return { ...info, rows: listWorkflows(home, projects, info) };
	};

	/**
	 * Checks the targets of a default change before anything is written (spec AC-24):
	 * known project names, at least one target, none the popup would show disabled.
	 * "Already" targets are left out of `write` and answered as not written.
	 */
	const targetsOf = (
		views: WorkflowsData,
		workflow: TargetWorkflow | null,
		body: unknown,
	):
		| Response
		| {
				machine: boolean;
				roots: { name: string; root: string }[];
				skipped: DefaultResult[];
		  } => {
		const { machine, projects } = (body ?? {}) as Record<string, unknown>;
		if (typeof machine !== "boolean")
			return fail(400, "machine must be true or false");
		if (!Array.isArray(projects) || projects.some((p) => typeof p !== "string"))
			return fail(400, "projects must be a list of project names");
		const unknown = projects.filter(
			(p) => !views.projects.some((known) => known.name === p),
		);
		if (unknown.length > 0)
			return fail(
				400,
				`unknown project: ${unknown.join(", ")}. Known projects: ${views.projects.map((p) => p.name).join(", ") || "none"}. Nothing was written`,
			);
		if (!machine && projects.length === 0)
			return fail(400, "no target: tick the machine or a project");
		const ticked = new Set<string>(projects);
		// Not set: every readable target can be cleared.
		const chosen: DefaultTarget[] = workflow
			? defaultTargets(views, workflow)
			: [
					{
						scope: "machine",
						target: "machine",
						file: views.machine.file,
						current: views.machine.value,
						state: "available",
					},
					...views.projects.map(
						(p): DefaultTarget => ({
							scope: "project",
							target: p.name,
							file: p.file,
							current: p.value,
							...(p.error === null
								? { state: "available" }
								: { state: "disabled", reason: p.error }),
						}),
					),
				];
		const wanted = chosen.filter((t) =>
			t.scope === "machine" ? machine : ticked.has(t.target),
		);
		const disabled = wanted.find((t) => t.state === "disabled");
		if (disabled)
			return fail(
				400,
				`${workflow?.name ?? "Not set"} cannot be the default of ${disabled.scope === "machine" ? "the machine" : disabled.target}: ${disabled.reason}. Nothing was written`,
			);
		const already = (t: (typeof wanted)[number]) =>
			workflow !== null && t.state === "already";
		return {
			machine: wanted.some((t) => t.scope === "machine" && !already(t)),
			roots: views.projects
				.filter((p) =>
					wanted.some(
						(t) => t.scope === "project" && t.target === p.name && !already(t),
					),
				)
				.map((p) => ({ name: p.name, root: p.root })),
			skipped: wanted.filter(already).map((t) => ({
				scope: t.scope,
				target: t.target,
				file: t.file,
				ref: null,
				written: false,
				error: "already its default",
			})),
		};
	};

	/** chooseDefaults, with the targets skipped as already set put back in order. */
	const writeDefaults = (
		views: WorkflowsData,
		value: string | null,
		from: string,
		targets: Exclude<ReturnType<typeof targetsOf>, Response>,
	): DefaultResult[] => {
		const written =
			targets.machine || targets.roots.length > 0
				? chooseDefaults(
						{ cwd: from, home },
						{ value, machine: targets.machine, roots: targets.roots, from },
					)
				: [];
		const all = [...written, ...targets.skipped];
		// The machine first, then the projects in the data's order.
		const rank = (r: DefaultResult) =>
			r.scope === "machine"
				? -1
				: views.projects.findIndex((p) => p.name === r.target);
		return all.sort((a, b) => rank(a) - rank(b));
	};

	const setDefault = (body: Record<string, unknown>) => {
		if (!("workflow" in body))
			return fail(
				400,
				"the body must be { workflow: { name, project? } | null, machine: true|false, projects: [project names] }",
			);
		const raw = body.workflow as Record<string, unknown> | null;
		if (
			raw !== null &&
			(typeof raw !== "object" ||
				typeof raw.name !== "string" ||
				(raw.project !== undefined && typeof raw.project !== "string"))
		)
			return fail(
				400,
				"workflow must be { name, project? }, project naming the owner of a project's own workflow, or null to clear",
			);
		const workflow: TargetWorkflow | null = raw
			? {
					name: raw.name as string,
					...(raw.project === undefined
						? {}
						: { project: raw.project as string }),
				}
			: null;
		const views = data();
		if (workflow) {
			const row = views.rows.find((r) =>
				workflow.project === undefined
					? r.kind !== "project" && r.name === workflow.name
					: r.kind === "project" &&
						r.project === workflow.project &&
						r.name === workflow.name,
			);
			if (!row)
				return fail(
					400,
					`${workflow.name}${workflow.project ? ` of ${workflow.project}` : ""} is not a workflow of this machine or of a known project: choose the built-in workflow, an installed one or a project's own. Nothing was written`,
				);
		}
		const targets = targetsOf(views, workflow, body);
		if (targets instanceof Response) return targets;
		const owner = workflow?.project
			? views.projects.find((p) => p.name === workflow.project)?.root
			: undefined;
		try {
			return json({
				results: writeDefaults(
					views,
					workflow?.name ?? null,
					owner ?? home,
					targets,
				),
			});
		} catch (e) {
			return fail(400, (e as Error).message);
		}
	};

	const install = (body: Record<string, unknown>) => {
		const { repo } = body;
		if ("use" in body || "project" in body)
			return fail(
				400,
				"install takes { repo, default?: { machine: true|false, projects: [project names] } }",
			);
		if (typeof repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(repo))
			return fail(400, "repo must be owner/name");
		const entry = marketEntry(repo);
		if (!entry)
			return fail(
				400,
				`${repo} is not in the marketplace list: only marketplace workflows can be installed here. If it was published since the list was fetched, click Refresh`,
			);
		const folder = gitRepoName(entry.clone_url);
		if (folder === "default") return fail(400, defaultRepoRefusal(repo));
		if (installedWorkflows(home).includes(folder))
			return fail(
				400,
				`${folder} is already installed (${join(home, "workflows", folder)})`,
			);
		// Every target is checked on the folder the clone will take, before cloning.
		const views = data();
		let targets: Exclude<ReturnType<typeof targetsOf>, Response> | null = null;
		if (body.default !== undefined && body.default !== null) {
			const checked = targetsOf(views, { name: folder }, body.default);
			if (checked instanceof Response) return checked;
			targets = checked;
		}
		// The clone runs synchronously: requests are served one at a time, so a second
		// install of the same repo waits for the first, then is refused as installed.
		let found: FoundWorkflow;
		try {
			found = findWorkflow({ cwd: home, home }, home, entry.clone_url);
		} catch (e) {
			return fail(400, (e as Error).message);
		}
		let results: DefaultResult[] | undefined;
		if (targets) {
			try {
				results = writeDefaults(views, folder, home, targets);
			} catch (e) {
				return fail(
					400,
					`${folder} is installed, but could not be made a default: ${(e as Error).message}`,
				);
			}
		}
		return json({
			installed: folder,
			dir: found.dir,
			...(results ? { results } : {}),
		});
	};

	return {
		get(url: URL): Response | null {
			switch (url.pathname) {
				case "/api/workflows":
					return json(data());
				case "/api/marketplace":
					return json(market(false));
				case "/api/marketplace/process": {
					const repo = url.searchParams.get("repo") ?? "";
					const entry = marketEntry(repo);
					if (!entry)
						return fail(404, `${repo} is not in the marketplace list`);
					try {
						const process = marketplaceProcess(entry, env());
						return json({
							repo,
							steps: process.steps.length,
							types: [...new Set(process.steps.map((s) => s.type))],
							graph: processGraph(process),
						});
					} catch (e) {
						return json({ error: (e as Error).message, url: entry.url }, 502);
					}
				}
			}
			return null;
		},
		post(path: string, body: Record<string, unknown>): Response | null {
			switch (path) {
				case "/api/workflows/default":
					return setDefault(body);
				case "/api/workflows/install":
					return install(body);
				case "/api/workflows/uninstall": {
					if (typeof body.name !== "string")
						return fail(400, "name must be a workflow name");
					try {
						return json(uninstallWorkflow(home, body.name));
					} catch (e) {
						return fail(400, (e as Error).message);
					}
				}
				case "/api/marketplace/refresh":
					return json(market(true));
			}
			return null;
		},
	};
}

/** Starts the local server on 127.0.0.1; port 0 picks a free one. */
export function startUi(deps: Omit<UiDeps, "port">, port: number) {
	let handler: ((req: Request) => Promise<Response>) | null = null;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port,
		fetch: (req) => (handler as (req: Request) => Promise<Response>)(req),
	});
	handler = createHandler({ ...deps, port: server.port ?? port });
	return server;
}
