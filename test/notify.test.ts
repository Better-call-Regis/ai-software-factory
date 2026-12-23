import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { signal } from "../src/commands/signal";
import type { TaskSummary } from "../src/ui/data";
import { notifications } from "../src/ui/notify";
import { createHandler } from "../src/ui/server";
import { j3 } from "./fixture-j3";

function task(patch: Partial<TaskSummary>): TaskSummary {
	return {
		project: "demo",
		branch: "feat/x",
		title: "PDF export",
		request: "add a PDF export",
		step: "build",
		step_index: 3,
		step_count: 6,
		waiting: "agent",
		claude: null,
		question: null,
		failed_reviews: 0,
		max_failed_reviews: 15,
		updated_at: "2026-12-18T10:00:00.000Z",
		prs: [],
		...patch,
	};
}

describe("what to notify", () => {
	test("the first look notifies nothing, it only takes a snapshot", () => {
		const r = notifications(null, [
			task({ waiting: "human", step: "spec-validation" }),
		]);
		expect(r.notes).toEqual([]);
		expect(Object.keys(r.snapshot)).toEqual(["demo\tfeat/x"]);
	});

	test("a task that starts waiting for the developer is notified once", () => {
		const first = notifications(null, [task({})]);
		const human = task({ waiting: "human", step: "spec-validation" });
		const second = notifications(first.snapshot, [human]);
		expect(second.notes).toEqual([
			{
				project: "demo",
				branch: "feat/x",
				title: "PDF export",
				body: "spec-validation waits for you · demo / feat/x",
			},
		]);
		expect(notifications(second.snapshot, [human]).notes).toEqual([]);
	});

	test("says what Claude asks, and that a blocked task needs a decision", () => {
		const { snapshot } = notifications(null, [
			task({}),
			task({ branch: "feat/y", title: "Audit tools" }),
		]);
		const r = notifications(snapshot, [
			task({
				waiting: "claude",
				claude: {
					kind: "question",
					text: "Required or optional?",
					step: "build",
					at: "2026-12-18T10:01:00.000Z",
				},
			}),
			task({
				branch: "feat/y",
				title: "Audit tools",
				waiting: "blocked",
				failed_reviews: 15,
			}),
		]);
		expect(r.notes.map((n) => n.body)).toEqual([
			"Claude asks: Required or optional? · demo / feat/x",
			"15 failed reviews in a row: continue or stop · demo / feat/y",
		]);
	});

	test("says what a subagent asks", () => {
		const { snapshot } = notifications(null, [task({})]);
		const r = notifications(snapshot, [
			task({
				waiting: "question",
				question: {
					id: 1,
					step: "build",
					text: "Keep the old API?",
					asked_at: "2026-12-18T10:01:00.000Z",
				},
			}),
		]);
		expect(r.notes.map((n) => n.body)).toEqual([
			"The subagent asks: Keep the old API? · demo / feat/x",
		]);
	});

	test("a new question from Claude is notified again", () => {
		const ask = (at: string, text: string) =>
			task({
				waiting: "claude",
				claude: { kind: "question", text, step: "build", at },
			});
		const a = notifications(null, [task({})]);
		const b = notifications(a.snapshot, [ask("2026-12-18T10:01:00Z", "One?")]);
		const c = notifications(b.snapshot, [ask("2026-12-18T10:05:00Z", "Two?")]);
		expect(c.notes.map((n) => n.body)).toEqual([
			"Claude asks: Two? · demo / feat/x",
		]);
	});

	test("an agent at work, or a new task already waiting, is not notified twice", () => {
		const a = notifications(null, []);
		const b = notifications(a.snapshot, [task({})]);
		expect(b.notes).toEqual([]);
		const c = notifications(b.snapshot, [
			task({ waiting: "human", step: "x" }),
		]);
		expect(c.notes).toHaveLength(1);
	});
});

describe("POST /api/notifications", () => {
	test("returns the notes and the snapshot to send back next time", async () => {
		const { home, root } = j3();
		const handler = createHandler({
			home,
			port: 4317,
			version: "0.1.2",
			claudeDir: join(home, "claude"),
			latest: null,
			apps: [],
			open: () => {},
		});
		const ask = (snapshot: unknown) =>
			handler(
				new Request("http://127.0.0.1:4317/api/notifications", {
					method: "POST",
					headers: {
						origin: "http://127.0.0.1:4317",
						"content-type": "application/json",
					},
					body: JSON.stringify({ snapshot }),
				}),
			).then((r) => r.json());
		const first = await ask(null);
		expect(first.notes).toEqual([]);
		signal(
			home,
			"question",
			JSON.stringify({
				cwd: root,
				tool_input: { questions: [{ question: "Which format?" }] },
			}),
		);
		const second = await ask(first.snapshot);
		expect(second.notes).toEqual([
			{
				project: "demo",
				branch: "feat/x",
				title: "add a PDF export",
				body: "Claude asks: Which format? · demo / feat/x",
			},
		]);
	});
});
