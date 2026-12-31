import { describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { ask } from "../src/commands/ask";
import { signal } from "../src/commands/signal";
import { saveTask, type Task } from "../src/state";
import { type TaskDetail, taskDetail, uiState } from "../src/ui/data";
import {
	documentView,
	historyView,
	homeView,
	loops,
	removeView,
	sessionView,
	stepDocument,
	type View,
} from "../src/ui/view";
import { j3 } from "./fixture-j3";
import { writeTree } from "./helpers";

const NONE: View = { tab: null, step: null };
const h = (step: string, outcome: string) => ({
	at: "2026-01-01T10:00:00.000Z",
	step,
	outcome,
});

function detailOf(home: string): TaskDetail {
	const detail = taskDetail(home, "demo", "feat/x");
	if (!detail) throw new Error("missing detail");
	return detail;
}

/** The markup of one step of the tree. */
function lane(html: string, id: string): string {
	const found = html.match(
		new RegExp(`<li class="step[^>]*data-id="${id}"[\\s\\S]*?</li>`),
	)?.[0];
	if (!found) throw new Error(`no step ${id} in the tree`);
	return found;
}

describe("steps of the task detail", () => {
	test("each step says who does it and where a failure goes back to", () => {
		const { home } = j3();
		expect(detailOf(home).steps).toEqual([
			{ id: "spec", type: "agent", who: "Claude Code" },
			{ id: "spec-validation", type: "human", who: "you" },
			{ id: "build", type: "agent", who: "Claude Code" },
			{
				id: "reviews",
				type: "reviews",
				who: "Claude Code",
				on_fail: "build",
			},
			{ id: "human-test", type: "human", who: "you" },
			{ id: "pr", type: "agent", who: "Claude Code" },
		]);
	});

	test("the coding agents come from the project's config", () => {
		const { home } = j3({
			config:
				"workflow: ./p\nrun:\n  coding_agent: opencode\n  agents:\n    builder:\n      coding_agent: codex\n",
		});
		const who = Object.fromEntries(
			detailOf(home).steps.map((s) => [s.id, s.who]),
		);
		expect(who.spec).toBe("OpenCode");
		expect(who.build).toBe("Codex");
		// the review names claude-code itself
		expect(who.reviews).toBe("Claude Code");
	});

	test("reviews that are all scripts are done by a script", () => {
		const { home } = j3({
			reviews: "reviews:\n  - id: tests\n    script: sh tests.sh\n",
		});
		expect(detailOf(home).steps[3]?.who).toBe("script");
	});

	test("a step that ran shows the coding agent that ran it", () => {
		const { home, task } = j3();
		saveTask(home, {
			...task(),
			agent_runs: [
				{
					step: "spec",
					agent: "spec",
					coding_agent: "codex",
					model: null,
					log: join(home, "none.jsonl"),
					pid: 999999,
					started_at: "2026-01-01T10:00:00.000Z",
				},
			],
		});
		expect(detailOf(home).steps[0]?.who).toBe("Codex");
	});
});

describe("session view", () => {
	test("the tree: steps done, the step at work, the steps to come", () => {
		const { home, moveTo } = j3();
		moveTo("build", {
			history: [h("spec", "ok"), h("spec-validation", "approve")],
		});
		const html = sessionView(detailOf(home), NONE, []);
		expect(lane(html, "spec")).toContain("step done");
		expect(lane(html, "spec")).toContain("✓");
		expect(lane(html, "build")).toContain("step now");
		expect(lane(html, "build")).toContain('aria-current="step"');
		expect(lane(html, "build")).toContain('class="ball"');
		expect(lane(html, "pr")).toContain("step todo");
		expect(html).toContain("nothing to do: the factory works");
	});

	test("the bar names the task, its base, its age and its workflow", () => {
		const { home } = j3();
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toContain("demo / feat/x");
		expect(html).toContain("from main");
		expect(html).toMatch(/started just now · <strong>p<\/strong> workflow/);
	});

	test("a failed review lights its step and the way back until it runs again", () => {
		const { home, moveTo } = j3();
		const history = [h("spec", "ok"), h("build", "ok"), h("reviews", "fail")];
		moveTo("build", { history });
		const failed = sessionView(detailOf(home), NONE, []);
		expect(lane(failed, "reviews")).toContain("step fail");
		expect(lane(failed, "reviews")).toContain("×");
		expect(failed).toContain('class="loop on"');
		expect(failed).toContain("fail: back to build");

		moveTo("reviews", { history: [...history, h("build", "ok")] });
		const again = sessionView(detailOf(home), NONE, []);
		expect(lane(again, "reviews")).toContain("step now");
		expect(again).not.toContain('class="loop on"');
	});

	test("a step that ran again says how many times", () => {
		const { home, moveTo } = j3();
		moveTo("reviews", {
			history: [h("build", "ok"), h("reviews", "fail"), h("build", "ok")],
		});
		const html = sessionView(detailOf(home), NONE, []);
		expect(lane(html, "build")).toContain("×2");
		expect(lane(html, "reviews")).toContain("1 round, 1 failed");
	});

	test("one way back per destination, from the furthest step that takes it", () => {
		const step = (id: string, on_fail?: string) => ({
			id,
			type: "script" as const,
			who: "script",
			...(on_fail ? { on_fail } : {}),
		});
		expect(
			loops([
				step("plan"),
				step("build"),
				step("control", "build"),
				step("reviews", "build"),
				step("e2e", "plan"),
			]),
		).toEqual([
			{ to: 1, from: 3, name: "build", steps: ["control", "reviews"] },
			{ to: 0, from: 4, name: "plan", steps: ["e2e"] },
		]);
	});

	test("a document to approve: the YOU card has the actions, the document stays out of the page", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, {
			"specs/feat-x/spec.md": "# Export\n\nSECRET BODY\n",
		});
		moveTo("spec-validation");
		const d = detailOf(home);
		const html = sessionView(d, NONE, []);
		expect(html).toContain('class="you turn"');
		expect(html).toContain('data-act="approve"');
		expect(html).toContain("Approve spec");
		expect(html).toContain('data-act="feedback"');
		expect(html).toContain('data-doc="spec.md"');
		expect(html).toContain("Read spec.md");
		expect(html).toContain("Documents: 1 to approve");
		expect(html).not.toContain("SECRET BODY");
		// nothing is open below the tree until the developer picks a tab
		expect(html).not.toContain('class="panel"');
	});

	test("the Documents tab lists the documents, written or not", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, { "specs/feat-x/spec.md": "# Export\n" });
		moveTo("build");
		const html = sessionView(
			detailOf(home),
			{ tab: "Documents", step: null },
			[],
		);
		expect(html).toContain('data-doc="spec.md"');
		expect(html).toMatch(/plan\.md<\/span><span>not yet/);
	});

	test("the document popup shows the document, and the actions only when it is the one to approve", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, {
			"specs/feat-x/spec.md": "# Export\n",
			"specs/feat-x/plan.md": "# Plan <b>\n",
		});
		moveTo("spec-validation");
		const d = detailOf(home);
		const spec = documentView(d, "spec.md");
		expect(spec).toContain("<h1>Export</h1>");
		expect(spec).toContain('data-act="approve"');
		const plan = documentView(d, "plan.md");
		expect(plan).toContain("<h1>Plan &lt;b&gt;</h1>");
		expect(plan).not.toContain("data-act");
		expect(documentView(d, "nope.md")).toBe("");
	});

	test("a long feedback is cut on the card and in the history, and opens in full", () => {
		const { home, moveTo } = j3();
		const text = `Fix every point below.\n\n## Serious\n\n${"- one more <b>point</b> to fix\n".repeat(20)}- the last point`;
		moveTo("build", {
			feedback: { at: h("", "").at, step: "human-test", text },
			history: [{ ...h("human-test", "feedback"), detail: text }],
		});
		const d = detailOf(home);
		const card = sessionView(d, NONE, []);
		expect(card).toContain(
			"Your feedback at human-test, passed on to this step: Fix every point below.",
		);
		expect(card).toContain("…");
		expect(card).not.toContain("the last point");
		expect(card).toContain('data-doc="feedback"');
		const history = sessionView(d, { tab: "History", step: null }, []);
		expect(history).not.toContain("the last point");
		expect(history).toContain('data-doc="feedback:0"');
		for (const name of ["feedback", "feedback:0"]) {
			const popup = documentView(d, name);
			expect(popup).toContain("Your feedback at human-test");
			expect(popup).toContain("<h2>Serious</h2>");
			expect(popup).toContain("the last point");
			expect(popup).not.toContain("<b>point");
		}
		expect(documentView(d, "feedback:7")).toBe("");
	});

	test("a short feedback shows whole, with nothing to open", () => {
		const { home, moveTo } = j3();
		moveTo("build", {
			feedback: {
				at: h("", "").at,
				step: "human-test",
				text: "The export button is missing.",
			},
			history: [
				{
					...h("human-test", "feedback"),
					detail: "The export button is missing.",
				},
			],
		});
		const d = detailOf(home);
		const html = sessionView(d, { tab: "History", step: null }, []);
		expect(html.match(/The export button is missing\./g)?.length).toBe(2);
		expect(html).not.toContain('data-doc="feedback');
	});

	test("a human step opens the document of the agent step before it", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, { "specs/feat-x/spec.md": "# Export\n" });
		moveTo("build");
		const d = detailOf(home);
		expect(stepDocument(d, "spec-validation")).toBe("spec.md");
		expect(stepDocument(d, "human-test")).toBeNull();
		expect(stepDocument(d, "build")).toBeNull();
	});

	test("the human test: it works, or a bug to report", () => {
		const { home, moveTo } = j3();
		moveTo("human-test");
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toContain("your turn: test the feature");
		expect(html).toContain("Everything works");
		expect(html).toContain("Report a bug");
	});

	test("a subagent's question is answered in the YOU card", () => {
		const { home, ctx } = j3();
		ask(ctx, "PDF or <CSV>?", undefined, {
			sleep: () => {},
			now: () => 0,
			maxMs: 0,
		});
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toContain("your turn: answer a question");
		expect(html).toContain("PDF or &lt;CSV&gt;?");
		expect(html).toContain('data-act="answer"');
		expect(lane(html, "spec")).toContain("step now yours");
	});

	test("a question from Claude is answered in Claude Code", () => {
		const { home, root } = j3();
		signal(
			home,
			"question",
			JSON.stringify({
				cwd: root,
				tool_input: { questions: [{ question: "Required or optional?" }] },
			}),
		);
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toContain("your turn: answer in Claude Code");
		expect(html).toContain("Required or optional?");
		expect(html).not.toContain("data-act");
	});

	test("a blocked task offers to continue", () => {
		const { home, task } = j3();
		saveTask(home, {
			...task(),
			progress: { step: "build", status: "blocked", failed_reviews: 2 },
		});
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toContain("your turn: continue or stop");
		expect(html).toContain("2 failed reviews in a row");
		expect(html).toContain('data-act="approve"');
	});

	test("a finished task links its pull requests, http(s) only", () => {
		const { home, task } = j3();
		saveTask(home, {
			...task(),
			progress: { step: "pr", status: "done", failed_reviews: 0 },
			prs: ["https://example.test/pr/1", "javascript:alert(1)"],
		});
		const html = sessionView(detailOf(home), NONE, []);
		// factory does not know whether the PR is merged: no call to act
		expect(html).toContain("done: PR opened");
		expect(html).not.toContain("your turn");
		expect(html).toContain('href="https://example.test/pr/1"');
		expect(html).not.toContain('href="javascript');
		expect(lane(html, "pr")).toContain("step done");
	});

	test("the log tab shows the subagent at work; another step shows its history", () => {
		const { home, task } = j3();
		writeTree(home, {
			"run.jsonl":
				'{"type":"assistant","message":{"content":[{"type":"text","text":"Writing <the> spec."}]}}\n',
		});
		const run = (step: string): Partial<Task> => ({
			agent_runs: [
				{
					step,
					agent: "spec",
					coding_agent: "claude-code",
					model: "opus",
					log: join(home, "run.jsonl"),
					pid: 999999,
					started_at: "2026-01-01T10:00:00.000Z",
				},
			],
		});
		saveTask(home, { ...task(), ...run("spec") });
		const log = sessionView(detailOf(home), NONE, []);
		expect(log).toContain("spec log");
		expect(log).toContain("Writing &lt;the&gt; spec.");
		expect(log).toContain("opus");
		const pr = sessionView(detailOf(home), { tab: null, step: "pr" }, []);
		expect(pr).toContain("pr has not started yet");
	});

	test("a subagent at work is live, or blocked after 10 minutes without news", () => {
		const { home, task } = j3();
		const log = join(home, "run.jsonl");
		writeTree(home, { "run.jsonl": '{"type":"assistant"}\n' });
		const show = (silent: number, pid = process.pid) => {
			const last = new Date(Date.now() - silent * 60_000 - 1000);
			utimesSync(log, last, last);
			saveTask(home, {
				...task(),
				agent_runs: [
					{
						step: "spec",
						agent: "spec",
						coding_agent: "claude-code",
						model: null,
						log,
						pid,
						started_at: "2026-01-01T10:00:00.000Z",
					},
				],
			});
			return sessionView(detailOf(home), NONE, []);
		};
		expect(show(0)).toMatch(/on this step.*>live</);
		expect(show(10)).toMatch(/>live</);
		expect(show(11)).toMatch(/on this step.*>blocked</);
		expect(show(11)).toContain("no news for 11 min");
		// a subagent that ended is neither
		expect(show(11, 999999)).not.toMatch(/>(live|blocked)</);
	});

	test("reviewers at work side by side each show their log", () => {
		const { home, moveTo } = j3();
		const entry = (agent: string, ended = false) => {
			writeTree(home, {
				[`${agent}.jsonl`]: `{"type":"assistant","message":{"content":[{"type":"text","text":"Reading for ${agent}."}]}}\n`,
			});
			return {
				step: "reviews",
				agent,
				coding_agent: "claude-code",
				model: null,
				log: join(home, `${agent}.jsonl`),
				pid: process.pid,
				started_at: "2026-01-01T10:00:00.000Z",
				...(ended ? { ended_at: "2026-01-01T10:01:00.000Z" } : {}),
			};
		};
		moveTo("reviews", {
			agent_runs: [entry("security"), entry("seo"), entry("docs", true)],
		});
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toContain("Reading for security.");
		expect(html).toContain("Reading for seo.");
		expect(html).not.toContain("Reading for docs.");
		expect(html.match(/>live</g)?.length).toBe(2);
	});

	test("the log ends with its last line: the file's path comes before it", () => {
		const { home, task } = j3();
		const log = join(home, "run.jsonl");
		writeTree(home, {
			"run.jsonl":
				'{"type":"assistant","message":{"content":[{"type":"text","text":"Newest line"}]}}\n',
		});
		saveTask(home, {
			...task(),
			agent_runs: [
				{
					step: "spec",
					agent: "spec",
					coding_agent: "claude-code",
					model: null,
					log,
					pid: 999999,
					started_at: "2026-01-01T10:00:00.000Z",
				},
			],
		});
		const html = sessionView(detailOf(home), NONE, []);
		expect(html.indexOf(log)).toBeGreaterThan(0);
		expect(html.indexOf(log)).toBeLessThan(html.indexOf("Newest line"));
	});

	test("the reviews step lists each reviewer with its verdict", () => {
		const { home, reports, moveTo } = j3();
		writeTree(reports, {
			"review-code-review.md": "---\nverdict: fail\n---\nDuplicates kept.\n",
		});
		moveTo("reviews");
		const html = sessionView(detailOf(home), NONE, []);
		expect(html).toMatch(/code-review[\s\S]*?✗ fail/);
		expect(html).toMatch(/tests[\s\S]*?runs at factory done/);
	});

	test("plan tasks, changes and history have their tab", () => {
		const { home, worktree, moveTo } = j3();
		writeTree(worktree, {
			"specs/feat-x/plan.md": "# Plan\n\n- [x] T1 Endpoint\n- [ ] T2 Button\n",
		});
		moveTo("build", { history: [h("spec", "ok")] });
		const d = detailOf(home);
		const tab = (name: string) => sessionView(d, { tab: name, step: null }, []);
		expect(tab("Plan")).toContain("Plan: 1 of 2");
		expect(tab("Plan")).toContain("Button");
		expect(tab("Changes")).toContain("from main");
		expect(tab("History")).toMatch(/spec[\s\S]*?ok/);
		expect(tab("Cost")).toContain("No Claude Code session found");
	});

	test("the other open sessions are under it, those that wait for you first", () => {
		const { home, task } = j3();
		const base = uiState(home, { version: "1", latest: null, skills: [] })
			.tasks[0];
		if (!base) throw new Error("missing task");
		const html = sessionView(detailOf(home), NONE, [
			base,
			{ ...base, branch: "feat/work", title: "At work" },
			{ ...base, branch: "feat/wait", title: "Waiting", waiting: "human" },
		]);
		const dock = html.slice(html.indexOf('class="dock"'));
		expect(dock).not.toContain(`data-branch="${task().branch}"`);
		expect(dock.indexOf("Waiting")).toBeLessThan(dock.indexOf("At work"));
		expect(dock).toContain("your turn");
	});
});

describe("home and history views", () => {
	test("the home lists the open sessions with their progress, and the last finished ones", () => {
		const { home, moveTo } = j3();
		moveTo("spec-validation");
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		const task = state.tasks[0];
		if (!task) throw new Error("missing task");
		const html = homeView(
			{
				...state,
				recent: [{ ...task, title: "Old <one>", waiting: "done" }],
				finished: 8,
			},
			"",
		);
		expect(html).toContain('/factory "your request"');
		expect(html).toContain('data-branch="feat/x"');
		expect(html.match(/class="seg[ "]/g)).toHaveLength(6);
		expect(html).not.toContain("step 2 of 6");
		expect(html).toContain("Old &lt;one&gt;");
		expect(html).toContain("See all 8 finished tasks");
	});

	test("a session's card shows its step in a box, then its title over its progress", () => {
		const { home, moveTo } = j3();
		moveTo("spec-validation");
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		const task = state.tasks[0];
		if (!task) throw new Error("missing task");
		const card = (extra: Partial<typeof task>) =>
			homeView({ ...state, tasks: [{ ...task, ...extra }] }, "").match(
				/<div class="card">[\s\S]*?<\/button>/,
			)?.[0] ?? "";
		const html = card({ title: "PDF <export>" });
		const order = ['class="at"', "PDF &lt;export&gt;", 'class="segs"'].map(
			(x) => html.indexOf(x),
		);
		expect(order).not.toContain(-1);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		expect(html).toContain("<b>spec-validation</b>");
		// The project and the branch are read on hover, not in the card.
		const text = html.replace(/<[^>]*>/g, " ");
		expect(text).not.toContain("feat/x");
		expect(text).not.toContain("demo");
		expect(html).toContain('title="demo / feat/x"');
		// The box says what is expected of the developer, and nothing while the factory works.
		expect(card({ waiting: "human" })).toContain("<span>your turn</span>");
		expect(card({ waiting: "blocked" })).toContain(
			"<span>continue or stop</span>",
		);
		expect(card({ waiting: "question" })).toContain(
			"<span>answer a question</span>",
		);
		expect(card({ waiting: "claude" })).toContain(
			"<span>answer in Claude Code</span>",
		);
		expect(card({ waiting: "agent" })).not.toContain("your turn");
	});

	// Review fix: tasks that cannot be read are named on the home, not dropped silently.
	test("the home lists the open tasks that cannot be shown, with their error", () => {
		const { home } = j3();
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		const html = homeView(
			{
				...state,
				problems: [
					{
						project: "demo",
						branch: "feat/y",
						error: "workflow not found: <ghost>",
					},
				],
			},
			"",
		);
		expect(html).toContain("demo feat/y: workflow not found: &lt;ghost&gt;");
		expect(homeView(state, "")).not.toContain('class="alert error"');
	});

	// Review round 3: the alert can be dismissed by removing the session it names.
	test("an open task that cannot be shown can be removed from its alert", () => {
		const { home } = j3();
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		const html = homeView(
			{
				...state,
				problems: [{ project: "demo", branch: "feat/y", error: "gone" }],
			},
			"",
		);
		expect(html).toMatch(
			/class="alert error"[\s\S]*<button[^>]*data-remove="demo\/feat\/y"[^>]*>Remove this session<\/button>/,
		);
	});

	test("a button per installed app starts a session in the last project used", () => {
		const { home } = j3();
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		const task = state.tasks[0];
		if (!task) throw new Error("missing task");
		expect(homeView(state, "")).not.toContain("data-open");
		const several = {
			...state,
			apps: [
				{
					id: "claude-desktop",
					agent: "claude-code",
					name: "Claude desktop",
					cli: false,
					command: "/factory",
					typed: true,
				},
				{
					id: "codex",
					agent: "codex",
					name: "Codex",
					cli: true,
					command: "$factory",
					typed: false,
				},
			],
			projects: ["demo", "shop"],
			recent: [
				{ ...task, project: "shop", updated_at: "2999-01-01T00:00:00.000Z" },
			],
		};
		const html = homeView(several, "");
		expect(html).toContain('data-open="claude-desktop" data-project="shop"');
		const button = (id: string) =>
			html.match(
				new RegExp(`<button[^>]*data-open="${id}"[\\s\\S]*?</button>`),
			)?.[0];
		expect(button("claude-desktop")).toContain("Claude desktop");
		expect(button("claude-desktop")).toContain("<svg");
		expect(button("claude-desktop")).not.toContain("CLI");
		expect(button("codex")).toContain("<svg");
		expect(button("codex")).toContain(">CLI<");
		expect(button("codex")).toContain(
			'title="Open Codex in a terminal, then type $factory"',
		);
		expect(html).toContain("from <b>shop</b>");
		expect(homeView(several, "demo")).toContain('data-project="demo"');
		// no project yet: the app opens without a folder
		expect(
			homeView({ ...several, projects: [], tasks: [], recent: [] }, ""),
		).toContain('data-open="claude-desktop" data-project=""');
	});

	test("the project filter keeps one project's sessions", () => {
		const { home } = j3();
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		expect(homeView(state, "other")).toContain("No open session");
		expect(homeView(state, "demo")).toContain('data-branch="feat/x"');
	});

	test("the history lists the finished tasks with their cost", () => {
		const { home } = j3();
		const task = uiState(home, { version: "1", latest: null, skills: [] })
			.tasks[0];
		if (!task) throw new Error("missing task");
		const html = historyView(
			[
				{
					...task,
					waiting: "done",
					total_cost: 2.5,
					prs: ["https://x.test/1"],
				},
			],
			"",
		);
		expect(html).toContain("$2.50");
		expect(html).toContain('href="https://x.test/1"');
		expect(historyView([], "")).toContain("No finished task yet");
	});
});

describe("removing a session", () => {
	const summary = () => {
		const { home } = j3();
		const state = uiState(home, { version: "1", latest: null, skills: [] });
		const [task] = state.tasks;
		if (!task) throw new Error("missing task");
		return { state, task };
	};

	test("each open session has a cross, next to its card and not inside it", () => {
		const { state } = summary();
		const html = homeView(state, "");
		expect(html).toMatch(
			/<\/button>\s*<button [^>]*data-remove="demo\/feat\/x"[^>]*aria-label="Remove[^"]*"/,
		);
	});

	test("the confirmation names the session and says what stays", () => {
		const { task } = summary();
		const html = removeView({ ...task, title: "<b>PDF" });
		expect(html).toContain("&lt;b&gt;PDF");
		expect(html).toContain("demo / feat/x");
		expect(html).toContain("branch and its worktrees stay");
		expect(html).toContain("data-close");
		expect(html).toContain("data-confirm");
	});
});
