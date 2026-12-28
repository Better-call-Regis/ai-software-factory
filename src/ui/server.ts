import { existsSync } from "node:fs";
import { answer } from "../commands/answer";
import { approve } from "../commands/approve";
import { feedback } from "../commands/feedback";
import { remove } from "../commands/remove";
import { listTasks, readTask } from "../state";
import {
	type LatestFetch,
	latestVersion,
	outdatedSkills,
	refreshLatest,
} from "../update";
import type { AgentApp } from "./apps";
import { pastTasks, taskDetail, taskReport, uiState } from "./data";
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import logosSource from "./logos.ts" with { type: "text" };
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import markdownSource from "./markdown.ts" with { type: "text" };
import { notifications, type Snapshot } from "./notify";
import pageFile from "./page.html" with { type: "text" };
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
};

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
			folder = listTasks(deps.home, String(body.project))
				.sort((a, b) => a.updated_at.localeCompare(b.updated_at))
				.at(-1)?.project_root;
			if (!folder) return fail(404, `no project ${body.project}`);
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
			body = (await req.json()) as Action;
		} catch {
			body = {};
		}
		const home = deps.home;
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
