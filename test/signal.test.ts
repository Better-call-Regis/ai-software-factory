import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readSignal, signal } from "../src/commands/signal";
import { saveTask } from "../src/state";
import { j3 } from "./fixture-j3";

const input = (cwd: string, extra: Record<string, unknown> = {}) =>
	JSON.stringify({ cwd, session_id: "s1", ...extra });

describe("factory signal", () => {
	test("a question from Claude is recorded on the task, with its text", () => {
		const { home, root } = j3();
		signal(
			home,
			"question",
			input(root, {
				tool_input: {
					questions: [{ question: "Should the content be required?" }],
				},
			}),
		);
		expect(readSignal(home, "demo", "feat/x")).toMatchObject({
			kind: "question",
			text: "Should the content be required?",
			step: "spec",
		});
	});

	test("a notification keeps Claude's message; a stop says Claude waits for a reply", () => {
		const { home, root } = j3();
		signal(
			home,
			"notification",
			input(root, { message: "Claude needs your permission to use Bash" }),
		);
		expect(readSignal(home, "demo", "feat/x")?.text).toBe(
			"Claude needs your permission to use Bash",
		);
		signal(home, "stop", input(root));
		expect(readSignal(home, "demo", "feat/x")).toMatchObject({ kind: "stop" });
	});

	test("a headless subagent started by factory run sends no signal", () => {
		const { home, root } = j3();
		signal(home, "stop", input(root), { FACTORY_HEADLESS: "1" });
		expect(readSignal(home, "demo", "feat/x")).toBeNull();
	});

	test("clear removes the signal", () => {
		const { home, root } = j3();
		signal(home, "stop", input(root));
		signal(home, "clear", input(root));
		expect(readSignal(home, "demo", "feat/x")).toBeNull();
	});

	test("works from inside the task's worktree", () => {
		const { home, worktree } = j3();
		signal(home, "stop", input(worktree));
		expect(readSignal(home, "demo", "feat/x")).not.toBeNull();
	});

	test("does nothing outside a factory project, and never throws", () => {
		const { home } = j3();
		expect(() => signal(home, "stop", input("/"))).not.toThrow();
		expect(() => signal(home, "stop", "not json")).not.toThrow();
		expect(() => signal(home, "nonsense", input("/"))).not.toThrow();
		expect(existsSync(join(home, "signals"))).toBe(false);
	});

	test("a done task gets no signal", () => {
		const { home, root, task } = j3();
		saveTask(home, {
			...task(),
			progress: { step: "pr", status: "done", failed_reviews: 0 },
		});
		signal(home, "stop", input(root));
		expect(readSignal(home, "demo", "feat/x")).toBeNull();
	});

	test("through the CLI it prints nothing, even with an update available", () => {
		const { home, root } = j3();
		const proc = Bun.spawnSync(
			["bun", join(import.meta.dir, "../src/cli.ts"), "signal", "stop"],
			{
				cwd: root,
				stdin: Buffer.from(input(root)),
				env: {
					...process.env,
					FACTORY_HOME: home,
					FACTORY_CLAUDE_DIR: join(home, "claude"),
					FACTORY_LATEST_VERSION: "99.0.0",
				},
			},
		);
		expect(proc.exitCode).toBe(0);
		expect(proc.stdout.toString()).toBe("");
		expect(
			JSON.parse(readFileSync(join(home, "signals/demo/feat%2Fx.json"), "utf8"))
				.kind,
		).toBe("stop");
	});
});
