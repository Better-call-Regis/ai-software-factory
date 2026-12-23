import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/commands/run";
import { signal } from "../src/commands/signal";
import { updateTask } from "../src/state";
import { taskDetail, uiState } from "../src/ui/data";
import { notifications } from "../src/ui/notify";
import { sessionView } from "../src/ui/view";
import { j3 } from "./fixture-j3";
import { tmp } from "./helpers";

const INFO = { version: "0.1.2", latest: null, skills: [] };
const CLI = join(import.meta.dir, "../src/cli.ts");

async function until(what: string, check: () => boolean) {
	const end = Date.now() + 10_000;
	while (!check()) {
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(20);
	}
}

/** Task at the reviews step, whose only review is a script, like a project's full tests. */
function atReviews(script: string) {
	const j = j3({
		reviews: `reviews:\n  - id: full-tests\n    script: ${script}\n`,
	});
	j.moveTo("reviews");
	const { home, root } = j;
	const summary = () => uiState(home, INFO).tasks[0];
	const send = (kind: string, extra: Record<string, unknown> = {}) =>
		signal(home, kind, JSON.stringify({ cwd: root, ...extra }), {});
	return { ...j, summary, send };
}

describe("Claude's turn ended while factory run works", () => {
	test("a live run hides the stop signal, a killed one does not", async () => {
		const dir = tmp();
		const started = join(dir, "started");
		const release = join(dir, "release");
		const script = join(dir, "full-tests.sh");
		// Ends by itself after 20 s, should the test fail before it releases it.
		writeFileSync(
			script,
			`touch "${started}"\ni=0\nwhile [ ! -e "${release}" ] && [ $i -lt 200 ]; do sleep 0.1; i=$((i+1)); done\n`,
		);
		const { home, worktree, summary, send } = atReviews(`sh ${script}`);
		const before = notifications(null, uiState(home, INFO).tasks).snapshot;
		const proc = Bun.spawn(["bun", CLI, "run"], {
			cwd: worktree,
			env: {
				...process.env,
				FACTORY_HOME: home,
				FACTORY_CLAUDE_DIR: tmp(),
				FACTORY_AGENT_UPDATE: "off",
				FACTORY_UPDATE_CHECK: "off",
			},
			stdout: "ignore",
			stderr: "ignore",
		});
		try {
			await until("the script to start", () => existsSync(started));
			send("stop");
			expect(summary()?.waiting).toBe("agent");
			expect(summary()?.claude).toBeNull();
			expect(notifications(before, uiState(home, INFO).tasks).notes).toEqual(
				[],
			);
			const detail = taskDetail(home, "demo", "feat/x");
			if (!detail) throw new Error("no task");
			expect(sessionView(detail, { tab: null, step: null }, [])).not.toContain(
				"your turn",
			);

			send("notification", {
				message: "Claude is waiting for your input",
				notification_type: "idle_prompt",
			});
			expect(summary()?.waiting).toBe("agent");

			send("notification", {
				message: "Claude needs your permission to use Bash",
				notification_type: "permission_prompt",
			});
			expect(summary()?.waiting).toBe("claude");
			send("question", {
				tool_input: { questions: [{ question: "Which one?" }] },
			});
			expect(summary()?.waiting).toBe("claude");

			updateTask(home, "demo", "feat/x", () => ({
				questions: [
					{ id: 1, step: "reviews", text: "PDF?", asked_at: "2026-01-01" },
				],
			}));
			send("stop");
			expect(summary()?.waiting).toBe("question");
			updateTask(home, "demo", "feat/x", () => ({ questions: [] }));
			expect(summary()?.waiting).toBe("agent");

			// A crash: the run never says it ended.
			proc.kill("SIGKILL");
			await proc.exited;
			expect(summary()?.waiting).toBe("claude");
			expect(
				notifications(before, uiState(home, INFO).tasks).notes.length,
			).toBe(1);
		} finally {
			proc.kill("SIGKILL");
			writeFileSync(release, "");
		}
	}, 30_000);

	test("a crashed run whose pid now belongs to another process hides nothing", () => {
		const { home, summary, send } = atReviews("sh -c true");
		send("stop");
		const alive = (started_at: string) =>
			updateTask(home, "demo", "feat/x", () => ({
				run: { pid: process.pid, started_at },
			}));
		alive(new Date().toISOString());
		expect(summary()?.waiting).toBe("agent");
		alive("2020-01-01T10:00:00.000Z");
		expect(summary()?.waiting).toBe("claude");
	});

	test("a human step and a blocked task still wait for the developer", () => {
		const { home, summary, send, moveTo } = atReviews("sh -c true");
		const alive = { pid: process.pid, started_at: new Date().toISOString() };
		moveTo("spec-validation", { run: alive });
		send("stop");
		expect(summary()?.waiting).toBe("human");
		updateTask(home, "demo", "feat/x", () => ({
			progress: { step: "build", status: "blocked", failed_reviews: 2 },
		}));
		expect(summary()?.waiting).toBe("blocked");
	});

	test("factory run leaves no trace of itself once it returns or throws", async () => {
		const ok = atReviews("sh -c true");
		await run(ok.ctx, undefined, { env: { FACTORY_AGENT_UPDATE: "off" } });
		expect(ok.task().history.length).toBeGreaterThan(0);
		expect(ok.task().run).toBeUndefined();

		const broken = j3({ reviews: "reviews: nope\n" });
		broken.moveTo("reviews");
		await expect(
			run(broken.ctx, undefined, { env: { FACTORY_AGENT_UPDATE: "off" } }),
		).rejects.toThrow();
		expect(broken.task().run).toBeUndefined();
	});
});
