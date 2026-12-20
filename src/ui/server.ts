import { answer } from "../commands/answer";
import { approve } from "../commands/approve";
import { feedback } from "../commands/feedback";
import { readTask } from "../state";
import {
	type LatestFetch,
	latestVersion,
	outdatedSkills,
	refreshLatest,
} from "../update";
import { pastTasks, taskDetail, uiState } from "./data";
// @ts-expect-error: read as text to send it to the browser, not imported as a module
import markdownSource from "./markdown.ts" with { type: "text" };
import { notifications, type Snapshot } from "./notify";
import pageFile from "./page.html" with { type: "text" };

// Imported as text, though Bun types every .html import as a bundle.
const page = pageFile as unknown as string;

/** The page's Markdown renderer, typed and tested in TypeScript, sent to the browser as JavaScript. */
const markdownJs = new Bun.Transpiler({ loader: "ts" }).transformSync(
	markdownSource as unknown as string,
);

export interface UiDeps {
	home: string;
	/** Port the server listens on, for the Host and Origin checks. */
	port: number;
	version: string;
	claudeDir: string;
	/** Where the latest release comes from; null when update checks are off. */
	latest: LatestFetch | null;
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
			if (url.pathname === "/markdown.js")
				return new Response(markdownJs, {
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
