import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approve } from "../src/commands/approve";
import { done } from "../src/commands/done";
import { feedback } from "../src/commands/feedback";
import { run } from "../src/commands/run";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { reviewRound } from "../src/reviews";
import { readTask } from "../src/state";
import { j3 } from "./fixture-j3";
import { tmp } from "./helpers";

const outcomes = (j: ReturnType<typeof j3>) =>
	j.task().history.map((h) => `${h.step}:${h.outcome}`);

/** Writes the fixture's agent review report. */
function review(j: ReturnType<typeof j3>, verdict: "pass" | "fail") {
	mkdirSync(j.reports, { recursive: true });
	const file = join(j.reports, "review-code-review.md");
	writeFileSync(file, `---\nverdict: ${verdict}\n---\nOutdated remark.\n`);
	return file;
}

/** Fake coding agent: runs `script`, with $PROMPT, $N (its call number) and $CLI. */
function fakeAgent(script: string) {
	const dir = tmp("factory-fake-");
	const bin = join(dir, "agent");
	writeFileSync(
		bin,
		`#!/bin/sh
echo x >> "${dir}/calls"
N=$(grep -c x "${dir}/calls")
PROMPT="${dir}/prompt-$N"
for a in "$@"; do printf '%s\\n' "$a"; done > "$PROMPT"
CLI="${process.execPath} ${join(import.meta.dir, "../src/cli.ts")}"
code=0
${script}
echo '{"type":"result","result":"Done.","total_cost_usd":0.1}'
exit $code
`,
	);
	chmodSync(bin, 0o755);
	const read = (n: number) => Bun.file(join(dir, `prompt-${n}`)).text();
	return { bin, read };
}

const env = (home: string, bin: string) => ({
	FACTORY_HOME: home,
	FACTORY_CLAUDE_BIN: bin,
	FACTORY_OPENCODE_BIN: bin,
	FACTORY_CODEX_BIN: bin,
	FACTORY_AGENT_UPDATE: "off",
	FACTORY_UPDATE_CHECK: "off",
	FACTORY_HEADLESS: "1",
});

describe("factory feedback while a step is running", () => {
	test("is kept, says what happens next, and leaves the step alone", () => {
		const j = j3();
		j.moveTo("build");
		const before = j.task();
		const out = feedback(j.ctx, " bigger title ", "spec");
		expect(out).toContain("type: feedback\n");
		expect(out).toContain("step: build\n");
		expect(out).toContain("goto: spec\n");
		expect(out).toContain("outcome: queued\n");
		expect(out).toContain("bigger title");
		expect(out).toContain("Start `factory run`");
		expect(j.task().progress).toEqual(before.progress);
		// `factory run` takes a new history entry for a closed step.
		expect(j.task().history).toEqual(before.history);
		expect(j.task().queued_feedback).toMatchObject([
			{ step: "build", text: "bigger title", goto: "spec" },
		]);
		expect(step(j.ctx)).toContain("queued_feedback: spec\n");
	});

	test("with a factory run at work, says not to start another one", () => {
		const j = j3();
		j.moveTo("build", {
			run: { pid: process.pid, started_at: new Date().toISOString() },
		});
		const out = feedback(j.ctx, "x", "spec");
		expect(out).toContain("do not start another one");
		expect(out).not.toContain("Start `factory run`");
	});

	test("done keeps the step's work, then goes to the destination without the reviews", () => {
		const j = j3();
		j.moveTo("build", {
			feedback: { step: "human-test", text: "seen before", at: "" },
		});
		feedback(j.ctx, "bigger title", "spec");
		const out = done(j.ctx);
		expect(out).toContain("step: spec\n");
		expect(out).toContain("last_outcome: feedback\n");
		expect(out).toContain(
			"## Developer feedback\n\nAt step build:\n\nbigger title",
		);
		expect(outcomes(j)).toEqual(["build:ok", "build:feedback"]);
		expect(j.task().feedback?.text).toBe("bigger title");
		expect(j.task().queued_feedback).toEqual([]);
		expect(j.task().progress.failed_reviews).toBe(0);
		// Handled by the step it went to, like any feedback.
		done(j.ctx);
		expect(j.task().feedback).toBeNull();
	});

	test("feedback for the step at work runs that step again", () => {
		const j = j3();
		j.moveTo("build");
		feedback(j.ctx, "bigger title", "build");
		expect(done(j.ctx)).toContain("step: build\n");
		expect(j.task().feedback?.text).toBe("bigger title");
	});

	test("after the last step, the task goes on instead of ending", () => {
		const j = j3();
		j.moveTo("pr");
		feedback(j.ctx, "bigger title", "build");
		expect(done(j.ctx)).toContain("step: build\n");
		expect(j.task().progress.status).toBe("active");
	});

	test("the subagent finishes its work and its step's end does not erase the feedback", async () => {
		const j = j3();
		const agent = fakeAgent(
			`if [ $N = 1 ]; then $CLI feedback "bigger title" --goto spec > /dev/null; touch finished; fi`,
		);
		const vars = env(j.home, agent.bin);
		const out = await run(j.ctx, undefined, { env: vars });
		expect(existsSync(join(j.worktree, "finished"))).toBe(true);
		expect(outcomes(j)).toEqual(["spec:ok", "spec:feedback", "spec:ok"]);
		expect(await agent.read(1)).not.toContain("bigger title");
		expect(await agent.read(2)).toContain("bigger title");
		expect(out).toContain("step: spec-validation\n");
	});
});

describe("the destination of feedback outside a human step", () => {
	test("is required, and must be an agent step", () => {
		const j = j3();
		j.moveTo("build");
		expect(() => feedback(j.ctx, "x")).toThrow(
			/step build is not a human step: add --goto .* spec, build, pr/,
		);
		for (const target of ["reviews", "human-test", "nope"])
			expect(() => feedback(j.ctx, "x", target)).toThrow(
				new RegExp(`spec, build, pr, not ${target}`),
			);
		expect(j.task().queued_feedback).toBeUndefined();
	});

	test("a later step gets it when the task reaches it, skipping no step", () => {
		const j = j3();
		feedback(j.ctx, "use the blue button", "build");
		expect(done(j.ctx)).toContain("step: spec-validation\n");
		expect(j.task().feedback).toBeNull();
		const out = approve(j.ctx);
		expect(out).toContain("step: build\n");
		expect(out).toContain("use the blue button");
		expect(j.task().queued_feedback).toEqual([]);
	});
});

describe("several feedbacks before one is handled", () => {
	test("for the same step, are handed over together, in order", () => {
		const j = j3();
		j.moveTo("build");
		feedback(j.ctx, "first", "spec");
		feedback(j.ctx, "second", "spec");
		done(j.ctx);
		expect(j.task().feedback?.text).toBe("first\n\nsecond");
		expect(outcomes(j)).toEqual([
			"build:ok",
			"build:feedback",
			"build:feedback",
		]);
	});

	test("for different steps, go to the earliest first; the other waits for its step", () => {
		const j = j3();
		j.moveTo("build");
		feedback(j.ctx, "for the code", "build");
		feedback(j.ctx, "for the spec", "spec");
		expect(done(j.ctx)).toContain("step: spec\n");
		expect(j.task().feedback?.text).toBe("for the spec");
		expect(done(j.ctx)).toContain("step: spec-validation\n");
		approve(j.ctx);
		expect(j.task().progress.step).toBe("build");
		expect(j.task().feedback?.text).toBe("for the code");
	});

	test("feedback already handed over but not handled yet is not lost", async () => {
		const j = j3();
		j.moveTo("spec-validation");
		feedback(j.ctx, "from the validation");
		feedback(j.ctx, "one more thing", "spec");
		const agent = fakeAgent("");
		await run(j.ctx, undefined, { env: env(j.home, agent.bin) });
		const prompt = await agent.read(1);
		expect(prompt).toContain("from the validation\n\none more thing");
	});

	test("unhandled feedback waits for its own step when the task goes further back", async () => {
		const j = j3();
		j.moveTo("human-test");
		feedback(j.ctx, "fix the button", "build");
		feedback(j.ctx, "change the spec", "spec");
		const agent = fakeAgent("");
		await run(j.ctx, undefined, { env: env(j.home, agent.bin) });
		expect(await agent.read(1)).toContain("change the spec");
		expect(await agent.read(1)).not.toContain("fix the button");
		expect(approve(j.ctx)).toContain("fix the button");
	});
});

describe("feedback during a reviews step", () => {
	test("drops the outdated verdict: no failed review, no leftover report", () => {
		const j = j3();
		j.moveTo("reviews", {
			progress: { step: "reviews", status: "active", failed_reviews: 1 },
		});
		const file = review(j, "fail");
		feedback(j.ctx, "bigger title", "build");
		const out = done(j.ctx);
		expect(out).toContain("step: build\n");
		expect(out).not.toContain("Outdated remark");
		expect(outcomes(j)).toEqual(["reviews:feedback"]);
		expect(j.task().progress).toMatchObject({
			status: "active",
			failed_reviews: 1,
		});
		expect(j.task().last_report).toBeNull();
		// The next round must not trust it.
		expect(existsSync(file)).toBe(false);
		expect(reviewRound(j.task().history, "reviews")).toBe(1);
	});

	test("given while the review scripts run, the failure does not count or block", () => {
		const cli = join(import.meta.dir, "../src/cli.ts");
		const j = j3({
			reviews: `reviews:\n  - id: slow\n    script: '"$BUN" "$CLI" feedback "bigger title" --goto build; exit 1'\n`,
			config: "workflow: ./p\nmax_failed_reviews: 1\n",
		});
		j.moveTo("reviews");
		const vars = { BUN: process.execPath, CLI: cli, FACTORY_HOME: j.home };
		const old = Object.keys(vars).map((k) => [k, process.env[k]] as const);
		Object.assign(process.env, vars);
		try {
			done(j.ctx);
		} finally {
			for (const [k, v] of old)
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
		}
		expect(outcomes(j)).toEqual(["reviews:fail", "reviews:feedback"]);
		expect(j.task().progress).toEqual({
			step: "build",
			status: "active",
			failed_reviews: 0,
		});
		expect(j.task().last_report).toBeNull();
		expect(j.task().feedback?.text).toBe("bigger title");
	});

	test("lets the reviewers at work end, starts no other, even when one crashes", async () => {
		const j = j3({
			reviews: `reviews:\n${["a", "b"].map((n) => `  - id: ${n}\n    agent: claude-code\n    command: Check ${n}\n`).join("")}`,
			config: "workflow: ./p\nrun:\n  max_parallel_agents: 1\n",
		});
		j.moveTo("reviews");
		const agent = fakeAgent(
			`if [ $N = 1 ]; then $CLI feedback "bigger title" --goto build > /dev/null; code=3; fi
if [ $N = 2 ]; then $CLI feedback "smaller title" --goto spec > /dev/null; fi`,
		);
		const out = await run(j.ctx, undefined, { env: env(j.home, agent.bin) });
		expect(await agent.read(1)).toContain("# Review: a ");
		expect(await agent.read(2)).toContain("bigger title");
		expect(await agent.read(2)).not.toContain("# Review:");
		expect(await agent.read(3)).toContain("smaller title");
		expect(out).toContain("step: spec-validation\n");
		expect(j.task().progress.failed_reviews).toBe(0);
	});

	test("on a step nobody works on, factory run hands it over without a review", async () => {
		const j = j3();
		j.moveTo("reviews");
		feedback(j.ctx, "bigger title", "spec");
		const agent = fakeAgent("");
		await run(j.ctx, undefined, { env: env(j.home, agent.bin) });
		expect(await agent.read(1)).toContain("bigger title");
		expect(await agent.read(1)).not.toContain("# Review:");
	});
});

test("on a step sent back with a report, the step gets the report and the feedback", async () => {
	const j = j3();
	const report = join(tmp(), "01-reviews.md");
	writeFileSync(report, "Fix the contrast.\n");
	j.moveTo("build", { last_report: report });
	feedback(j.ctx, "bigger title", "build");
	const agent = fakeAgent("");
	await run(j.ctx, undefined, { env: env(j.home, agent.bin), once: true });
	const prompt = await agent.read(1);
	expect(prompt).toContain("bigger title");
	expect(prompt).toContain("Fix the contrast.");
});

describe("feedback on a blocked task", () => {
	const blocked = () => {
		const j = j3();
		j.moveTo("build", {
			progress: { step: "build", status: "blocked", failed_reviews: 2 },
		});
		return j;
	};

	test("means the developer goes on: the step gets it and the count starts again", () => {
		const j = blocked();
		const out = feedback(j.ctx, "drop the animation", "spec");
		expect(out).toContain("step: spec\n");
		expect(out).toContain("drop the animation");
		expect(j.task().progress).toEqual({
			step: "spec",
			status: "active",
			failed_reviews: 0,
		});
	});

	test("for a later step, is kept and the task stays blocked", () => {
		const j = blocked();
		const out = feedback(j.ctx, "shorter PR title", "pr");
		expect(out).toContain("outcome: queued\n");
		expect(out).toContain("blocked");
		expect(j.task().progress.status).toBe("blocked");
	});
});

test("a done task takes no feedback, and the error says so", () => {
	const j = j3();
	j.moveTo("pr", {
		progress: { step: "pr", status: "done", failed_reviews: 0 },
	});
	expect(() => feedback(j.ctx, "x", "build", "feat/x")).toThrow(
		/the task on branch feat\/x is done/,
	);
	expect(j.task().queued_feedback).toBeUndefined();
});

test("with several open tasks, --branch picks the one that gets the feedback", () => {
	const j = j3();
	start(j.ctx, "another request", "feat/y");
	expect(() => feedback(j.ctx, "x", "spec")).toThrow(/Use --branch/);
	feedback(j.ctx, "for y", "spec", "feat/y");
	expect(j.task().queued_feedback).toBeUndefined();
	const y = readTask(j.home, "demo", "feat/y");
	expect(y?.queued_feedback).toMatchObject([{ text: "for y" }]);
});
