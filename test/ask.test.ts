import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { answer } from "../src/commands/answer";
import { ask } from "../src/commands/ask";
import { log } from "../src/commands/log";
import { step } from "../src/commands/step";
import { wait } from "../src/commands/wait";
import { j3 } from "./fixture-j3";

/** Returns at once, answered or not. */
const quick = { sleep: () => {}, now: () => 0, maxMs: 0 };

describe("factory ask", () => {
	test("records the question, waits for the answer, then prints it", () => {
		const { ctx, task } = j3();
		let sleeps = 0;
		const out = ask(ctx, "PDF or CSV?", undefined, {
			sleep: () => {
				sleeps++;
				if (sleeps === 2) answer(ctx, "PDF only");
			},
		});
		expect(sleeps).toBe(2);
		expect(out).toContain("type: answer\n");
		expect(out).toContain("outcome: answered\n");
		expect(out).toContain("PDF only");
		const [q] = task().questions ?? [];
		expect(q?.text).toBe("PDF or CSV?");
		expect(q?.step).toBe("spec");
		expect(q?.answer).toBe("PDF only");
	});

	test("gives up after the time limit, and asking again reuses the pending question", () => {
		const { ctx, task } = j3();
		let now = 0;
		const options = {
			sleep: () => {
				now += 60_000;
			},
			now: () => now,
			maxMs: 5 * 60_000,
		};
		const out = ask(ctx, "PDF or CSV?", undefined, options);
		expect(out).toContain("outcome: timeout\n");
		expect(out).toContain("factory ask");
		ask(ctx, "PDF or CSV?", undefined, options);
		expect(task().questions?.length).toBe(1);
	});

	test("an answer given between two calls is delivered, not asked again", () => {
		const { ctx, task } = j3();
		ask(ctx, "PDF or CSV?", undefined, quick);
		answer(ctx, "PDF only");
		expect(task().questions?.[0]?.delivered_at).toBeUndefined();

		const out = ask(ctx, "PDF or CSV?", undefined, quick);
		expect(out).toContain("outcome: answered\n");
		expect(out).toContain("question: 1\n");
		expect(out).toContain("PDF only");
		expect(task().questions?.length).toBe(1);
		expect(task().questions?.[0]?.delivered_at).toBeDefined();
		expect(step(ctx)).not.toContain("question: pending");
	});

	test("once delivered, the same text asks a new question", () => {
		const { ctx, task } = j3();
		ask(ctx, "PDF or CSV?", undefined, {
			sleep: () => {
				answer(ctx, "PDF only");
			},
		});
		expect(task().questions?.[0]?.delivered_at).toBeDefined();
		const out = ask(ctx, "PDF or CSV?", undefined, quick);
		expect(out).toContain("outcome: timeout\n");
		expect(task().questions?.map((q) => q.id)).toEqual([1, 2]);
		expect(step(ctx)).toContain("question: pending\n");
	});

	test("an answer left undelivered at another step is not reused", () => {
		const { ctx, task, moveTo } = j3();
		ask(ctx, "PDF or CSV?", undefined, quick);
		answer(ctx, "PDF only");
		moveTo("build");
		const out = ask(ctx, "PDF or CSV?", undefined, quick);
		expect(out).toContain("outcome: timeout\n");
		expect(task().questions?.length).toBe(2);
	});

	test("two reviewers asking the same thing each get their own answer", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("reviews");
		ask(ctx, "Is this public?", undefined, { ...quick, agent: "security" });
		ask(ctx, "Is this public?", undefined, { ...quick, agent: "seo" });
		ask(ctx, "Is this public?", undefined, { ...quick, agent: "seo" });
		expect(task().questions?.map((q) => q.agent)).toEqual(["security", "seo"]);
		const out = step(ctx);
		expect(out).toContain("- Question 1 (step reviews, security): Is this");
		expect(out).toContain("- Question 2 (step reviews, seo): Is this");
		expect(out).toContain("--id <n>");
		answer(ctx, "no", 2);
		const seo = { ...quick, agent: "seo" };
		expect(ask(ctx, "Is this public?", undefined, seo)).toContain(
			"question: 2\n",
		);
	});

	test("refuses an empty question", () => {
		const { ctx } = j3();
		expect(() => ask(ctx, "  ")).toThrow("give the question");
	});
});

describe("factory answer", () => {
	test("fails when no question is pending", () => {
		const { ctx } = j3();
		expect(() => answer(ctx, "yes")).toThrow("no pending question");
	});

	test("answers the oldest pending question, or the one given by id", () => {
		const { ctx, task } = j3();
		ask(ctx, "first?", undefined, quick);
		ask(ctx, "second?", undefined, quick);
		answer(ctx, "two", 2);
		answer(ctx, "one");
		const qs = task().questions ?? [];
		expect(qs.map((q) => q.answer)).toEqual(["one", "two"]);
	});
});

describe("pending questions in the step and in wait", () => {
	test("factory step shows the pending question and how to answer it", () => {
		const { ctx } = j3();
		ask(ctx, "PDF or CSV?", undefined, {
			sleep: () => {},
			now: () => 0,
			maxMs: 0,
		});
		const out = step(ctx);
		expect(out).toContain("question: pending\n");
		expect(out).toContain("## Question from the subagent");
		expect(out).toContain("PDF or CSV?");
		expect(out).toContain('factory answer "<answer>"');
	});

	test("factory wait returns as soon as a subagent asks a question", () => {
		const { ctx } = j3();
		const out = wait(ctx, undefined, {
			sleep: () => {
				ask(ctx, "PDF or CSV?", undefined, {
					sleep: () => {},
					now: () => 0,
					maxMs: 0,
				});
			},
		});
		expect(out).toContain("question: pending\n");
		expect(out).toContain("PDF or CSV?");
	});

	test("factory wait returns at once when a question was already pending", () => {
		const { ctx } = j3();
		ask(ctx, "PDF or CSV?", undefined, quick);
		let sleeps = 0;
		const out = wait(ctx, undefined, {
			sleep: () => {
				sleeps++;
			},
			now: () => sleeps,
			maxMs: 3,
		});
		expect(sleeps).toBe(0);
		expect(out).toContain("question: pending\n");
		expect(out).toContain("PDF or CSV?");
	});

	test("factory log shows the pending question", () => {
		const { ctx } = j3();
		ask(ctx, "PDF or CSV?", undefined, quick);
		const out = log(ctx);
		expect(out).toContain("question: pending\n");
		expect(out).toContain('factory answer "<answer>"');
	});

	test("factory wait does not wake up when an answer is delivered", () => {
		const { ctx } = j3();
		ask(ctx, "PDF or CSV?", undefined, quick);
		answer(ctx, "PDF only");
		let now = 0;
		const out = wait(ctx, undefined, {
			sleep: () => {
				if (now === 0) ask(ctx, "PDF or CSV?", undefined, quick);
				now += 1000;
			},
			now: () => now,
			maxMs: 3000,
		});
		expect(out).toContain("outcome: timeout\n");
	});

	test("through the CLI, ask blocks until the answer is recorded", async () => {
		const { root, home, ctx } = j3();
		const proc = Bun.spawn(
			["bun", join(import.meta.dir, "../src/cli.ts"), "ask", "PDF or CSV?"],
			{
				cwd: root,
				env: {
					...process.env,
					FACTORY_HEADLESS: "1",
					FACTORY_HOME: home,
					FACTORY_CLAUDE_DIR: join(home, "claude"),
					FACTORY_LATEST_VERSION: "0.0.0",
					FACTORY_WAIT_INTERVAL_MS: "50",
				},
				stdout: "pipe",
			},
		);
		for (let i = 0; i < 100; i++) {
			await Bun.sleep(50);
			try {
				answer(ctx, "PDF only");
				break;
			} catch {
				// the question is not recorded yet
			}
		}
		const out = await new Response(proc.stdout).text();
		expect(await proc.exited).toBe(0);
		expect(out).toContain("PDF only");
	});
});
