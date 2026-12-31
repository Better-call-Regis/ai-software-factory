import { describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { ask } from "../src/commands/ask";
import { signal } from "../src/commands/signal";
import { start } from "../src/commands/start";
import { projectDir } from "../src/cost";
import { chooseDefaults } from "../src/defaults";
import { reportsDir } from "../src/reports";
import { createTask, readTask, saveTask } from "../src/state";
import { requireConfig } from "../src/task";
import type { AgentApp } from "../src/ui/apps";
import { pastTasks, taskDetail, taskReport, uiState } from "../src/ui/data";
import { markdown } from "../src/ui/markdown";
import { createHandler, type UiDeps } from "../src/ui/server";
import { j3 } from "./fixture-j3";
import { demoProject, git, writeTree } from "./helpers";

const SPEC = "# Export notes as PDF\n\n## Acceptance criteria\n\n- AC-1: ...\n";
const PLAN = `# Plan

## Changes

- [x] T1 Add the export endpoint
- [ ] T2 Add the button
`;

function deps(home: string, extra: Partial<UiDeps> = {}): UiDeps {
	return {
		home,
		port: 4317,
		version: "0.1.2",
		claudeDir: join(home, "claude"),
		latest: () => "0.1.2",
		apps: [],
		open: () => {},
		...extra,
	};
}

const BASE = "http://127.0.0.1:4317";
const get = (path: string, headers: Record<string, string> = {}) =>
	new Request(`${BASE}${path}`, { headers });
const post = (path: string, body: unknown = {}, origin = BASE) =>
	new Request(`${BASE}${path}`, {
		method: "POST",
		headers: { origin, "content-type": "application/json" },
		body: JSON.stringify(body),
	});

describe("ui data", () => {
	test("lists projects and tasks with what each one waits for", () => {
		const { home, moveTo } = j3();
		moveTo("spec-validation");
		const state = uiState(home, {
			version: "0.1.2",
			latest: "0.1.3",
			skills: [],
		});
		expect(state.projects).toEqual(["demo"]);
		expect(state.update).toEqual({
			current: "0.1.2",
			latest: "0.1.3",
			available: true,
			skills: [],
			checks: true,
		});
		expect(state.tasks).toHaveLength(1);
		expect(state.tasks[0]).toMatchObject({
			project: "demo",
			branch: "feat/x",
			request: "add a PDF export",
			step: "spec-validation",
			step_index: 2,
			step_count: 6,
			waiting: "human",
			failed_reviews: 0,
			max_failed_reviews: 2,
		});
	});

	test("an agent step means an agent is working, a blocked task waits for the developer", () => {
		const { home, task, moveTo } = j3();
		const state = (latest: string | null) =>
			uiState(home, { version: "0.1.2", latest, skills: [] });
		expect(state(null).tasks[0]?.waiting).toBe("agent");
		expect(state(null).update.available).toBe(false);
		saveTask(home, {
			...task(),
			progress: { step: "build", status: "blocked", failed_reviews: 2 },
		});
		expect(state(null).tasks[0]?.waiting).toBe("blocked");
		moveTo("pr", {
			progress: { step: "pr", status: "done", failed_reviews: 0 },
		});
		expect(state(null).tasks).toHaveLength(0);
	});

	test("outdated skills alone make an update available", () => {
		const { home } = j3();
		const state = uiState(home, {
			version: "0.1.2",
			latest: "0.1.2",
			skills: ["factory"],
		});
		expect(state.update.available).toBe(true);
	});

	test("task detail: the workflow is the one the task started with", () => {
		const { home, root } = j3();
		writeTree(home, {
			"workflows/audit-by-someone/process.yaml":
				"steps:\n  - id: audit\n    agent: spec\n",
		});
		start(
			{ cwd: root, home },
			"audit the API",
			"audit/api",
			undefined,
			"audit-by-someone",
		);
		expect(taskDetail(home, "demo", "audit/api")?.workflow).toBe(
			"audit-by-someone",
		);
		expect(taskDetail(home, "demo", "feat/x")?.workflow).toBe("p");
	});

	test("task detail: steps, the document to approve, plan tasks and worktree changes", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, {
			"specs/feat-x/spec.md": SPEC,
			"specs/feat-x/plan.md": PLAN,
			"src/export.ts": "export const x = 1;\n",
		});
		git(worktree, "add", "-A");
		moveTo("spec-validation");
		const detail = taskDetail(home, "demo", "feat/x");
		if (!detail) throw new Error("missing detail");
		expect(detail.steps.map((s) => [s.id, s.type])).toEqual([
			["spec", "agent"],
			["spec-validation", "human"],
			["build", "agent"],
			["reviews", "reviews"],
			["human-test", "human"],
			["pr", "agent"],
		]);
		expect(detail.current).toMatchObject({
			id: "spec-validation",
			type: "human",
			target: "approve",
		});
		expect(detail.review_document).toBe("spec.md");
		expect(detail.documents.map((d) => d.name)).toEqual(["spec.md", "plan.md"]);
		expect(detail.documents[0]?.content).toBe(SPEC);
		expect(detail.documents[0]?.rel).toBe("specs/feat-x/spec.md");
		expect(detail.specs_rel).toBe("specs/feat-x");
		expect(detail.plan_tasks).toEqual([
			{ id: "T1", text: "Add the export endpoint", done: true },
			{ id: "T2", text: "Add the button", done: false },
		]);
		expect(detail.worktrees[0]).toMatchObject({
			repo: ".",
			files: 3,
		});
		expect(detail.worktrees[0]?.added).toBeGreaterThan(0);
		expect(detail.goto).toEqual([]);
	});

	test("the human test is a test to run, not a document to approve", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, { "specs/feat-x/spec.md": SPEC });
		moveTo("spec-validation");
		expect(taskDetail(home, "demo", "feat/x")?.human).toEqual({
			kind: "validation",
			title: "Approve spec",
			approve: "Approve spec",
		});
		moveTo("human-test");
		expect(taskDetail(home, "demo", "feat/x")?.human).toEqual({
			kind: "test",
			title: "Test the feature",
			approve: "Everything works",
		});
		moveTo("build");
		expect(taskDetail(home, "demo", "feat/x")?.human).toBeNull();
	});

	test("the human test offers its goto destinations and the test plan", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, { "specs/feat-x/test-plan.md": "# Test plan\n" });
		moveTo("human-test");
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.goto).toEqual(["build", "spec"]);
		// the agent step before human-test is build: no build.md, so nothing to review
		expect(detail?.review_document).toBeNull();
	});

	test("reviews step: agent verdicts already written, script reviews run at done", () => {
		const { home, reports, moveTo } = j3();
		writeTree(reports, {
			"review-code-review.md": "---\nverdict: fail\n---\nDuplicates kept.\n",
			"01-reviews.md": "# Reviews\n",
		});
		moveTo("reviews");
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.reviews).toEqual([
			{ id: "tests", kind: "script", state: "at-done" },
			{
				id: "code-review",
				kind: "agent",
				state: "fail",
				report: "review-code-review.md",
			},
		]);
		expect(detail?.reports.map((r) => r.name)).toEqual(["01-reviews.md"]);
	});

	test("Claude asking a question at an agent step makes the task wait for the developer", () => {
		const { home, root } = j3();
		signal(
			home,
			"question",
			JSON.stringify({
				cwd: root,
				tool_input: { questions: [{ question: "Required or optional?" }] },
			}),
		);
		const state = uiState(home, { version: "0.1.2", latest: null, skills: [] });
		expect(state.tasks[0]?.waiting).toBe("claude");
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.claude).toMatchObject({
			kind: "question",
			text: "Required or optional?",
		});
	});

	test("a subagent's question makes the task wait for the developer, with the question", () => {
		const { home, ctx } = j3();
		ask(ctx, "PDF or CSV?", undefined, {
			sleep: () => {},
			now: () => 0,
			maxMs: 0,
		});
		const state = uiState(home, { version: "0.1.2", latest: null, skills: [] });
		expect(state.tasks[0]?.waiting).toBe("question");
		expect(state.tasks[0]?.question).toMatchObject({
			id: 1,
			text: "PDF or CSV?",
			step: "spec",
		});
	});

	test("the task detail shows the latest subagent and the end of its log", () => {
		const { home, task } = j3();
		const log = join(home, "run.jsonl");
		writeTree(home, {
			"run.jsonl":
				'{"type":"assistant","message":{"content":[{"type":"text","text":"Writing the spec."}]}}\n',
		});
		saveTask(home, {
			...task(),
			agent_runs: [
				{
					step: "spec",
					agent: "spec",
					coding_agent: "claude-code",
					model: "opus",
					log,
					pid: 999999,
					started_at: "2026-12-20T10:00:00.000Z",
				},
			],
		});
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.agent_runs).toHaveLength(1);
		expect(detail?.agent_runs[0]).toMatchObject({
			step: "spec",
			coding_agent: "claude-code",
			model: "opus",
			running: false,
			lines: ["Writing the spec."],
		});
	});

	test("a signal from an earlier step is ignored", () => {
		const { home, root, moveTo } = j3();
		signal(home, "stop", JSON.stringify({ cwd: root }));
		moveTo("build");
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.waiting).toBe("agent");
		expect(detail?.claude).toBeNull();
	});

	test("a finished task is done, not waiting for an agent", () => {
		const { home, task } = j3();
		saveTask(home, {
			...task(),
			progress: { step: "pr", status: "done", failed_reviews: 0 },
			prs: ["https://example.test/pr/1"],
		});
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.waiting).toBe("done");
		expect(detail?.prs).toEqual(["https://example.test/pr/1"]);
	});

	test("the home lists the 5 most recently finished tasks, newest first", () => {
		const { home, task } = j3();
		const base = task();
		for (let i = 1; i <= 7; i++) {
			createTask(
				home,
				{
					...base,
					branch: `feat/old-${i}`,
					progress: { step: "pr", status: "done", failed_reviews: 0 },
					prs: [`https://example.test/pr/${i}`],
				},
				new Date(Date.UTC(2026, 0, i)),
			);
		}
		const state = uiState(home, { version: "0.1.2", latest: null, skills: [] });
		expect(state.tasks.map((t) => t.branch)).toEqual(["feat/x"]);
		expect(state.recent.map((t) => t.branch)).toEqual([
			"feat/old-7",
			"feat/old-6",
			"feat/old-5",
			"feat/old-4",
			"feat/old-3",
		]);
		expect(state.recent[0]).toMatchObject({
			waiting: "done",
			prs: ["https://example.test/pr/7"],
		});
		expect(state.finished).toBe(7);
	});

	test("counts how many times each step ran, and the failed review rounds", () => {
		const { home, moveTo } = j3();
		const h = (step: string, outcome: string) => ({
			at: "2026-01-01T10:00:00.000Z",
			step,
			outcome,
		});
		moveTo("reviews", {
			history: [
				h("spec", "ok"),
				h("spec-validation", "approve"),
				h("build", "ok"),
				h("reviews", "fail"),
				h("build", "ok"),
				h("reviews", "fail"),
				h("build", "ok"),
			],
		});
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.runs.reviews).toEqual({ count: 2, failed: 2 });
		expect(detail?.runs.build).toEqual({ count: 3, failed: 0 });
		expect(detail?.runs.pr).toBeUndefined();
	});

	test("the task detail has its API cost per step; finished tasks have their total", () => {
		const { home, root, moveTo } = j3();
		moveTo("pr", {
			created_at: "2026-01-01T10:00:00.000Z",
			progress: { step: "pr", status: "done", failed_reviews: 0 },
			history: [
				{ at: "2026-01-01T10:10:00.000Z", step: "spec", outcome: "ok" },
				{ at: "2026-01-01T10:20:00.000Z", step: "pr", outcome: "ok" },
			],
		});
		const claude = join(home, "claude");
		writeTree(projectDir(claude, root), {
			"s.jsonl": [
				JSON.stringify({ type: "user", message: { content: "feat/x" } }),
				JSON.stringify({
					type: "assistant",
					timestamp: "2026-01-01T10:05:00.000Z",
					message: {
						id: "m1",
						model: "claude-opus-5-5",
						usage: { output_tokens: 100_000 },
					},
				}),
			].join("\n"),
		});
		const detail = taskDetail(home, "demo", "feat/x", claude);
		expect(detail?.cost?.total).toBeCloseTo(2);
		expect(detail?.cost?.steps[0]?.step).toBe("spec");
		const past = pastTasks(home, { claudeDir: claude });
		expect(past[0]?.total_cost).toBeCloseTo(2);
		expect(taskDetail(home, "demo", "feat/x")?.cost).toBeNull();
		expect(
			pastTasks(home, { claudeDir: join(home, "none") })[0]?.total_cost,
		).toBeUndefined();
	});

	test("unknown task: null", () => {
		const { home } = j3();
		expect(taskDetail(home, "demo", "feat/nope")).toBeNull();
	});
});

describe("ui server", () => {
	test("serves the page and the state", async () => {
		const { home } = j3();
		const handle = createHandler(deps(home));
		const page = await handle(get("/"));
		expect(page.status).toBe(200);
		expect(page.headers.get("content-type")).toContain("text/html");
		expect(await page.text()).toContain("factory");
		const state = await handle(get("/api/state"));
		const json = await state.json();
		expect(json.update.current).toBe("0.1.2");
		expect(json.tasks[0].branch).toBe("feat/x");
	});

	test("serves a task's detail, 404 for an unknown one", async () => {
		const { home } = j3();
		const handle = createHandler(deps(home));
		const ok = await handle(get("/api/task?project=demo&branch=feat%2Fx"));
		expect(ok.status).toBe(200);
		expect((await ok.json()).branch).toBe("feat/x");
		const missing = await handle(get("/api/task?project=demo&branch=nope"));
		expect(missing.status).toBe(404);
	});

	test("serves every finished task for the history page", async () => {
		const { home, task } = j3();
		for (let i = 1; i <= 7; i++) {
			createTask(
				home,
				{
					...task(),
					branch: `feat/old-${i}`,
					progress: { step: "pr", status: "done", failed_reviews: 0 },
				},
				new Date(Date.UTC(2026, 0, i)),
			);
		}
		const json = await (
			await createHandler(deps(home))(get("/api/history"))
		).json();
		expect(json.tasks).toHaveLength(7);
		expect(json.tasks[0].branch).toBe("feat/old-7");
	});

	test("refuses another Host (DNS rebinding)", async () => {
		const { home } = j3();
		const handle = createHandler(deps(home));
		const res = await handle(new Request("http://evil.example:4317/api/state"));
		expect(res.status).toBe(403);
	});

	test("refuses an action from another origin", async () => {
		const { home, task, moveTo } = j3();
		moveTo("spec-validation");
		const handle = createHandler(deps(home));
		const res = await handle(
			post(
				"/api/approve",
				{ project: "demo", branch: "feat/x" },
				"https://evil.example",
			),
		);
		expect(res.status).toBe(403);
		expect(task().progress.step).toBe("spec-validation");
	});

	test("removes a task, and keeps its worktrees", async () => {
		const { home, worktree } = j3();
		const handle = createHandler(deps(home));
		const res = await handle(
			post("/api/remove", { project: "demo", branch: "feat/x" }),
		);
		expect(res.status).toBe(200);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
		expect(existsSync(worktree)).toBe(true);
		const state = await (await handle(get("/api/state"))).json();
		expect(state.tasks).toEqual([]);
	});

	test("removes a task whose project folder is gone, or whose run crashed", async () => {
		const { home, moveTo } = j3();
		moveTo("build", {
			project_root: join(home, "gone"),
			run: { pid: 2 ** 30, started_at: "2026-01-01T10:00:00.000Z" },
		});
		const res = await createHandler(deps(home))(
			post("/api/remove", { project: "demo", branch: "feat/x" }),
		);
		expect(res.status).toBe(200);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
	});

	test("refuses to remove a task at work, an unknown one, or from another origin", async () => {
		const { home, moveTo } = j3();
		moveTo("build", {
			run: { pid: process.pid, started_at: new Date().toISOString() },
		});
		const handle = createHandler(deps(home));
		const body = { project: "demo", branch: "feat/x" };
		const busy = await handle(post("/api/remove", body));
		expect(busy.status).toBe(400);
		expect((await busy.json()).error).toContain(`process ${process.pid}`);
		const unknown = post("/api/remove", { ...body, branch: "feat/y" });
		expect((await handle(unknown)).status).toBe(404);
		expect((await handle(post("/api/remove", {}))).status).toBe(400);
		const foreign = post("/api/remove", body, "http://evil.example");
		expect((await handle(foreign)).status).toBe(403);
		expect(readTask(home, "demo", "feat/x")).not.toBeNull();
	});

	test("approves a human step", async () => {
		const { home, task, moveTo } = j3();
		moveTo("spec-validation");
		const handle = createHandler(deps(home));
		const res = await handle(
			post("/api/approve", { project: "demo", branch: "feat/x" }),
		);
		expect(res.status).toBe(200);
		expect(task().progress.step).toBe("build");
	});

	test("answers a subagent's question", async () => {
		const { home, ctx, task } = j3();
		ask(ctx, "PDF or CSV?", undefined, {
			sleep: () => {},
			now: () => 0,
			maxMs: 0,
		});
		const handle = createHandler(deps(home));
		const res = await handle(
			post("/api/answer", { project: "demo", branch: "feat/x", text: "PDF" }),
		);
		expect(res.status).toBe(200);
		expect(task().questions?.[0]?.answer).toBe("PDF");
	});

	test("continues a blocked task", async () => {
		const { home, task } = j3();
		saveTask(home, {
			...task(),
			progress: { step: "build", status: "blocked", failed_reviews: 2 },
		});
		const handle = createHandler(deps(home));
		await handle(post("/api/approve", { project: "demo", branch: "feat/x" }));
		expect(task().progress).toEqual({
			step: "build",
			status: "active",
			failed_reviews: 0,
		});
	});

	test("at the human test, the page sends no destination: the agent picks it", async () => {
		const { home, task, moveTo } = j3();
		moveTo("human-test");
		const handle = createHandler(deps(home));
		const res = await handle(
			post("/api/feedback", {
				project: "demo",
				branch: "feat/x",
				text: "button is broken",
			}),
		);
		expect(res.status).toBe(200);
		expect(task().progress.step).toBe("human-test");
		expect(task().feedback?.text).toBe("button is broken");
		expect((await res.json()).waiting).toBe("agent");
	});

	test("passes feedback on, with a goto at the human test", async () => {
		const { home, task, moveTo } = j3();
		moveTo("spec-validation");
		const handle = createHandler(deps(home));
		await handle(
			post("/api/feedback", {
				project: "demo",
				branch: "feat/x",
				text: "add images",
			}),
		);
		expect(task().progress.step).toBe("spec");
		expect(task().feedback?.text).toBe("add images");

		moveTo("human-test");
		await handle(
			post("/api/feedback", {
				project: "demo",
				branch: "feat/x",
				text: "button is broken",
				goto: "build",
			}),
		);
		expect(task().progress.step).toBe("build");
	});

	test("a refused action answers 400 with the CLI's message", async () => {
		const { home } = j3();
		const handle = createHandler(deps(home));
		const res = await handle(
			post("/api/approve", { project: "demo", branch: "feat/x" }),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain("not a human step");
	});

	test("check for updates asks again, without the daily cache", async () => {
		const { home } = j3();
		let calls = 0;
		const handle = createHandler(
			deps(home, {
				latest: () => {
					calls++;
					return "0.2.0";
				},
			}),
		);
		await handle(get("/api/state"));
		const res = await handle(post("/api/update-check"));
		const json = await res.json();
		expect(calls).toBe(2);
		expect(json.update).toMatchObject({ latest: "0.2.0", available: true });
	});

	test("without an update source, the update state says checks are off", async () => {
		const { home } = j3();
		const handle = createHandler(deps(home, { latest: null }));
		const json = await (await handle(get("/api/state"))).json();
		expect(json.update.latest).toBeNull();
		expect(json.update.checks).toBe(false);
		const forced = await (await handle(post("/api/update-check"))).json();
		expect(forced.update.checks).toBe(false);
	});

	test("with an update source, checks are on", async () => {
		const { home } = j3();
		const json = await (
			await createHandler(deps(home))(get("/api/state"))
		).json();
		expect(json.update.checks).toBe(true);
	});

	test("serves the Markdown renderer as browser JavaScript", async () => {
		const { home } = j3();
		const res = await createHandler(deps(home))(get("/markdown.js"));
		expect(res.headers.get("content-type")).toContain("javascript");
		const js = await res.text();
		expect(js).toContain("export function markdown");
		expect(js).not.toContain(": string");
	});

	test("serves the views as browser JavaScript, with imports the browser can follow", async () => {
		const { home } = j3();
		const res = await createHandler(deps(home))(get("/view.js"));
		expect(res.headers.get("content-type")).toContain("javascript");
		const js = await res.text();
		expect(js).toContain("export function sessionView");
		const imports = [...js.matchAll(/from\s*"([^"]+)"/g)].map(
			(m) => m[1] ?? "",
		);
		expect(imports).toEqual(["./logos.js", "./markdown.js", "./targets.js"]);
		for (const path of imports) {
			const module = await createHandler(deps(home))(get(path.slice(1)));
			expect(module.headers.get("content-type")).toContain("text/javascript");
			// Each module is served alone: it imports nothing the browser cannot follow.
			expect(await module.text()).not.toMatch(/from\s*"\.\.\//);
		}
	});
});

describe("markdown", () => {
	test("renders headings, lists, checkboxes, code and tables", () => {
		const html = markdown(
			"# Title\n\nSome **bold** and `code`.\n\n- [x] T1 done\n- [ ] T2 open\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```\nx < y\n```\n",
		);
		expect(html).toContain("<h1>Title</h1>");
		expect(html).toContain(
			"<p>Some <strong>bold</strong> and <code>code</code>.</p>",
		);
		expect(html).toContain("<li>☑ T1 done</li>");
		expect(html).toContain("<li>☐ T2 open</li>");
		expect(html).toContain("<th>A</th>");
		expect(html).toContain("<td>2</td>");
		expect(html).toContain("<pre><code>x &lt; y</code></pre>");
	});

	test("escapes HTML and only links http(s) URLs", () => {
		const html = markdown(
			'<script>alert(1)</script> [a](javascript:alert(1)) [b](https://example.test/"x)',
		);
		expect(html).not.toContain("<script>");
		expect(html).not.toContain('href="javascript');
		expect(html).toContain('href="https://example.test/&quot;x"');
	});

	test("a table of separator rows only does not throw", () => {
		expect(() => markdown("|---|---|\n")).not.toThrow();
	});

	test("drops the YAML front matter", () => {
		expect(markdown("---\nverdict: pass\n---\n# R\n")).toBe("<h1>R</h1>");
	});
});

describe("factory ui", () => {
	test("starts the local server and prints its address", async () => {
		const { root, home } = j3();
		const proc = Bun.spawn(
			[
				"bun",
				join(import.meta.dir, "../src/cli.ts"),
				"ui",
				"--port",
				"0",
				"--no-open",
			],
			{
				cwd: root,
				env: {
					...process.env,
					FACTORY_HOME: home,
					FACTORY_CLAUDE_DIR: join(home, "claude"),
					FACTORY_LATEST_VERSION: pkg.version,
				},
				stdout: "pipe",
			},
		);
		try {
			const reader = proc.stdout.getReader();
			let out = "";
			while (!/http:\/\/127\.0\.0\.1:\d+/.test(out)) {
				const { value, done } = await reader.read();
				if (done) break;
				out += new TextDecoder().decode(value);
			}
			const url = out.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
			expect(url).toBeDefined();
			expect(out).toStartWith("---\ntype: ui\nurl: ");
			const json = await (await fetch(`${url}/api/state`)).json();
			expect(json.tasks[0].branch).toBe("feat/x");
		} finally {
			proc.kill();
		}
	});

	test("--exit-on-stdin-close stops the server when its parent closes stdin", async () => {
		const { root, home } = j3();
		const proc = Bun.spawn(
			[
				"bun",
				join(import.meta.dir, "../src/cli.ts"),
				"ui",
				"--port",
				"0",
				"--no-open",
				"--exit-on-stdin-close",
			],
			{
				cwd: root,
				env: {
					...process.env,
					FACTORY_HOME: home,
					FACTORY_CLAUDE_DIR: join(home, "claude"),
					FACTORY_LATEST_VERSION: pkg.version,
				},
				stdin: "pipe",
				stdout: "pipe",
			},
		);
		try {
			const reader = proc.stdout.getReader();
			let out = "";
			while (!/http:\/\/127\.0\.0\.1:\d+/.test(out)) {
				const { value, done } = await reader.read();
				if (done) break;
				out += new TextDecoder().decode(value);
			}
			expect(out).toContain("url: http://127.0.0.1:");
			proc.stdin.end();
			const code = await Promise.race([
				proc.exited,
				Bun.sleep(5000).then(() => "still running"),
			]);
			expect(code).toBe(0);
		} finally {
			proc.kill();
		}
	});

	test("refuses an empty or non-numeric port", () => {
		const { root, home } = j3();
		for (const port of ["", "abc", "70000", "1.5"]) {
			const proc = Bun.spawnSync(
				[
					"bun",
					join(import.meta.dir, "../src/cli.ts"),
					"ui",
					"--port",
					port,
					"--no-open",
				],
				{
					cwd: root,
					env: {
						...process.env,
						FACTORY_HOME: home,
						FACTORY_CLAUDE_DIR: join(home, "claude"),
					},
					timeout: 5000,
				},
			);
			expect(proc.exitCode).toBe(1);
			expect(proc.stderr.toString()).toContain("invalid port");
		}
	});
});

describe("open a coding agent", () => {
	const app: AgentApp = {
		id: "codex",
		agent: "codex",
		name: "Codex",
		cli: true,
		command: "$factory",
		typed: false,
	};
	const apps = [app];

	test("opens it in the project's folder, and says what to type", async () => {
		const { home, root } = j3();
		const opened: unknown[] = [];
		const handle = createHandler(
			deps(home, { apps, open: (...args) => void opened.push(args) }),
		);
		const state = await (await handle(get("/api/state"))).json();
		expect(state.apps).toEqual(apps);
		const res = await handle(
			post("/api/open", { app: "codex", project: "demo" }),
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ opened: app });
		expect(opened).toEqual([["codex", root]]);
	});

	test("refuses an app that is not offered, an unknown project and another site", async () => {
		const { home } = j3();
		const opened: unknown[] = [];
		const handle = createHandler(
			deps(home, { apps, open: (...args) => void opened.push(args) }),
		);
		const status = async (body: unknown, origin?: string) =>
			(await handle(post("/api/open", body, origin))).status;
		expect(await status({ app: "claude-code", project: "demo" })).toBe(400);
		expect(await status({ app: "codex", project: "nope" })).toBe(404);
		expect(
			await status({ app: "codex", project: "demo" }, "https://evil.test"),
		).toBe(403);
		expect(opened).toEqual([]);
	});

	test("says why it could not open", async () => {
		const { home } = j3();
		const handle = createHandler(
			deps(home, {
				apps,
				open: () => {
					throw new Error("cannot open codex");
				},
			}),
		);
		const res = await handle(
			post("/api/open", { app: "codex", project: "demo" }),
		);
		expect(res.status).toBe(500);
		expect((await res.json()).error).toContain("cannot open");
	});
});

// Spec: AC-13 (factory ui keeps showing a task whose worktrees were removed).
test("the task screen of a task whose worktree folder is gone loads without error", () => {
	const { home, worktree } = j3();
	rmSync(worktree, { recursive: true, force: true });
	const detail = taskDetail(home, "demo", "feat/x");
	expect(detail).toMatchObject({ branch: "feat/x", documents: [] });
});

// Spec: edge case "uninstalling the workflow of a done task: allowed; the task stays in
// the history, its detail page shows its steps as recorded".
describe("a done task whose workflow was uninstalled", () => {
	function doneWithGoneWorkflow() {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml":
				"steps:\n  - id: draw\n    agent: spec\n  - id: check\n    script: sh c.sh\n    on_fail: draw\n  - id: ship\n    agent: pr\n",
		});
		start({ cwd: root, home }, "a request", "feat/old", undefined, "web");
		const task = readTask(home, "demo", "feat/old");
		if (!task) throw new Error("missing task");
		const at = "2026-12-01T10:00:00.000Z";
		saveTask(home, {
			...task,
			progress: { step: "ship", status: "done", failed_reviews: 1 },
			history: [
				{ at, step: "draw", outcome: "done" },
				{ at, step: "check", outcome: "fail" },
				{ at, step: "draw", outcome: "done" },
				{ at, step: "check", outcome: "pass" },
				{ at, step: "ship", outcome: "done" },
			],
		});
		rmSync(join(home, "workflows/web"), { recursive: true, force: true });
		return home;
	}

	test("stays in the history", () => {
		const home = doneWithGoneWorkflow();
		expect(pastTasks(home).map((t) => t.branch)).toEqual(["feat/old"]);
	});

	test("its detail lists its steps from its history, in the order they first ran", () => {
		const home = doneWithGoneWorkflow();
		const detail = taskDetail(home, "demo", "feat/old");
		expect(detail?.steps.map((s) => s.id)).toEqual(["draw", "check", "ship"]);
		expect(detail?.waiting).toBe("done");
	});

	// Review: its reports still open (history, review popup).
	test("its reports still open", () => {
		const home = doneWithGoneWorkflow();
		const task = readTask(home, "demo", "feat/old");
		if (!task) throw new Error("missing task");
		const dir = reportsDir(home, requireConfig(task.project_root), task);
		writeTree(dir, { "02-check.md": "# Report: check\n" });
		const report = taskReport(home, "demo", "feat/old", "02-check.md");
		expect(report?.content).toContain("# Report: check");
	});
});

// Spec: AC-14 and the edge case "a done task's detail page keeps working".
// Review round 3: a done task started before workflow_ref existed.
describe("a done task when a default changes", () => {
	function doneOld() {
		const { root, home } = demoProject();
		writeTree(home, {
			"workflows/web/process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		start({ cwd: root, home }, "a request", "feat/old");
		const task = readTask(home, "demo", "feat/old");
		if (!task) throw new Error("missing task");
		const { workflow_ref: _, ...rest } = task;
		const at = "2026-12-01T10:00:00.000Z";
		saveTask(home, {
			...rest,
			progress: { step: "pr", status: "done", failed_reviews: 0 },
			history: [
				{ at, step: "spec", outcome: "done" },
				{ at, step: "pr", outcome: "done" },
			],
		});
		return { root, home };
	}

	test("its detail still shows its workflow after the machine default changes", () => {
		const { root, home } = doneOld();
		const [result] = chooseDefaults(
			{ cwd: root, home },
			{ value: "web", machine: true, roots: [], from: root },
		);
		expect(result?.written).toBe(true);
		const detail = taskDetail(home, "demo", "feat/old");
		expect(detail).not.toBeNull();
		expect(detail?.steps.map((s) => s.id)).toContain("pr");
		expect(detail?.steps.map((s) => s.id)).not.toContain("draw");
	});

	test("a default changed by hand: its detail falls back to its history", () => {
		const { root, home } = doneOld();
		writeTree(root, {
			".factory/config.yaml": "workflow: web\nbase_branch: main\n",
		});
		const detail = taskDetail(home, "demo", "feat/old");
		expect(detail?.steps.map((s) => s.id)).toEqual(["spec", "pr"]);
		expect(detail?.waiting).toBe("done");
	});
});

// Spec: AC-1 (a Workflows button in the header), AC-25 (same page in the desktop app).
// Review: the tab click and the 3 s refresh must not fetch the marketplace twice at once.
test("the page loads the marketplace list once at a time", async () => {
	const { home } = j3();
	const page = await (await createHandler(deps(home))(get("/"))).text();
	const from = page.indexOf("let marketLoading");
	const to = page.indexOf("// ---------- Render");
	expect(from).toBeGreaterThan(-1);
	const calls: string[] = [];
	const make = new Function(
		"api",
		`let wfMarket = null;\n${page.slice(from, to)}\nreturn { loadMarket, market: () => wfMarket };`,
	);
	const { loadMarket, market } = make(async (path: string) => {
		calls.push(path);
		await Bun.sleep(20);
		return { entries: [], fetched_at: null, installed: [] };
	});
	await Promise.all([loadMarket(false), loadMarket(false)]);
	expect(calls).toEqual(["/api/marketplace"]);
	expect(market()).not.toBeNull();
	await Promise.all([loadMarket(false), loadMarket(true)]);
	expect(calls).toEqual([
		"/api/marketplace",
		"/api/marketplace",
		"/api/marketplace/refresh",
	]);
});

// Review round 3: Back or Forward into the Workflows view must not show the data of its
// last visit.
test("Back or Forward into the Workflows view loads it again", async () => {
	const { home } = j3();
	const page = await (await createHandler(deps(home))(get("/"))).text();
	const from = page.indexOf("function readHash");
	const to = page.indexOf("function writeHash");
	expect(from).toBeGreaterThan(-1);
	const make = new Function(
		"location",
		`const WTABS = ["defaults", "installed", "marketplace"];
let page = "", selected, filter = "", wfStale = false, wfMarket = { entries: [] };
let wf = { tab: "defaults", open: "x", process: {} };
${page.slice(from, to)}
return {
	readHash,
	state: () => ({ page, wfStale, wfMarket, open: wf.open }),
	settle: () => { wfStale = false; wfMarket = { entries: [] }; wf.open = "x"; },
};`,
	);
	const location = { hash: "" };
	const { readHash, state, settle } = make(location);
	location.hash = "#view=workflows";
	readHash();
	expect(state()).toEqual({
		page: "workflows",
		wfStale: true,
		wfMarket: null,
		open: null,
	});
	// Moving within the view keeps what it loaded.
	settle();
	location.hash = "#view=workflows&tab=marketplace";
	readHash();
	expect(state().wfStale).toBe(false);
	expect(state().wfMarket).not.toBeNull();
	// Leaving, then coming back with Forward, loads it again.
	location.hash = "";
	readHash();
	location.hash = "#view=workflows";
	readHash();
	expect(state().wfStale).toBe(true);
	expect(state().wfMarket).toBeNull();
});

test("the page has the Workflows button, and view.js the workflows views", async () => {
	const { home } = j3();
	const handle = createHandler(deps(home));
	const page = await (await handle(get("/"))).text();
	expect(page).toMatch(/<button[^>]*data-view="workflows"[^>]*>[^<]*Workflows/);
	const js = await (await handle(get("/view.js"))).text();
	for (const name of [
		"workflowsView",
		"confirmDefaultView",
		"confirmInstallView",
		"confirmUninstallView",
	])
		expect(js).toContain(`export function ${name}`);
	expect(js).not.toContain('throw new Error("not implemented")');
});

// Spec: AC-2 (the view does not follow the header menu), AC-4b, AC-4c, AC-25 (same page in the app).
test("the page reads the workflows for every project and uses the Use as default… popup", async () => {
	const { home } = j3();
	const handle = createHandler(deps(home));
	const page = await (await handle(get("/"))).text();
	// No project query: the view covers every known project, whatever the menu shows.
	expect(page).not.toMatch(/\/api\/workflows(\$\{|\?project)/);
	expect(page).toContain("useAsDefaultView");
	expect(page).toContain("defaultResultsView");
	expect(page).not.toContain("chooseUseView");
	expect(page).not.toContain("data-use=");
	const js = await (await handle(get("/view.js"))).text();
	for (const name of ["useAsDefaultView", "defaultResultsView"])
		expect(js).toContain(`export function ${name}`);
	expect(js).not.toContain("export function chooseUseView");
	expect(js).toContain("Use as the default of");
});
