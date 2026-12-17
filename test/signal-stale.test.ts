import { describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { readSignal, signal } from "../src/commands/signal";
import { projectDir } from "../src/cost";
import { taskDetail, uiState } from "../src/ui/data";
import { j3 } from "./fixture-j3";
import { tmp, writeTree } from "./helpers";

const INFO = { version: "0.1.2", latest: null, skills: [] };

/** Task at an agent step, Claude's turn ended, and one transcript written at `offset` ms from the signal. */
function stopped(
	kind: "stop" | "notification" | "question",
	offset: number,
	text = "task: feat/x",
) {
	const { home, root, moveTo } = j3();
	moveTo("build", { created_at: "2026-01-01T10:00:00.000Z" });
	signal(
		home,
		kind,
		JSON.stringify({
			cwd: root,
			message: "Claude needs your permission",
			tool_input: { questions: [{ question: "Which one?" }] },
		}),
	);
	const at = Date.parse(readSignal(home, "demo", "feat/x")?.at ?? "");
	const claude = tmp();
	const dir = projectDir(claude, root);
	writeTree(dir, {
		"s1.jsonl": `${JSON.stringify({ type: "user", message: { content: text } })}\n`,
	});
	const when = new Date(at + offset);
	utimesSync(join(dir, "s1.jsonl"), when, when);
	return { home, claude };
}

describe("a stale Claude signal", () => {
	test("Claude wrote to the task's transcript after its turn ended: it is working again", () => {
		const { home, claude } = stopped("stop", 10_000);
		expect(
			uiState(home, { ...INFO, claudeDir: claude }).tasks[0]?.waiting,
		).toBe("agent");
		const detail = taskDetail(home, "demo", "feat/x", claude);
		expect(detail?.waiting).toBe("agent");
		expect(detail?.claude).toBeNull();
	});

	test("the same goes for a notification", () => {
		const { home, claude } = stopped("notification", 10_000);
		expect(taskDetail(home, "demo", "feat/x", claude)?.waiting).toBe("agent");
	});

	test("nothing written since: Claude still waits", () => {
		const { home, claude } = stopped("stop", -60_000);
		expect(
			uiState(home, { ...INFO, claudeDir: claude }).tasks[0]?.waiting,
		).toBe("claude");
		expect(taskDetail(home, "demo", "feat/x", claude)?.waiting).toBe("claude");
	});

	test("a transcript of another task does not count", () => {
		const { home, claude } = stopped("stop", 10_000, "task: feat/other");
		expect(taskDetail(home, "demo", "feat/x", claude)?.waiting).toBe("claude");
	});

	test("an open question stays until it is answered", () => {
		const { home, claude } = stopped("question", 10_000);
		expect(taskDetail(home, "demo", "feat/x", claude)?.waiting).toBe("claude");
	});
});
