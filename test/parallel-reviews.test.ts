import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "../src/commands/log";
import { run } from "../src/commands/run";
import { j3 } from "./fixture-j3";
import { tmp } from "./helpers";

const NAMES = ["a", "b", "c", "d", "e", "f"];

/** Task at a reviews step with these agent reviews. */
function atReviews(names: string[], max?: number) {
	const j = j3({
		reviews: `reviews:\n${names.map((n) => `  - id: ${n}\n    agent: claude-code\n    command: Check ${n}\n`).join("")}`,
		config: `workflow: ./p\n${max ? `run:\n  max_parallel_agents: ${max}\n` : ""}`,
	});
	j.moveTo("reviews");
	return j;
}

/**
 * Fake reviewer: runs `script` ($ID: the review, $REPORT: its report, $DIR: a
 * shared folder), and records when it starts and ends.
 */
function reviewer(script: string) {
	const dir = tmp("factory-fake-");
	const bin = join(dir, "agent");
	writeFileSync(
		bin,
		`#!/bin/sh
DIR="${dir}"
for a in "$@"; do printf '%s\\n' "$a"; done > "$DIR/prompt-$$"
ID=$(sed -n 's/^# Review: \\([^ ]*\\) .*/\\1/p' "$DIR/prompt-$$")
REPORT=$(grep -o '/[^ ]*review-[^ ]*\\.md' "$DIR/prompt-$$" | head -1)
echo "start $ID" >> "$DIR/events"
code=0
${script}
echo "end $ID" >> "$DIR/events"
echo '{"type":"result","result":"Done.","total_cost_usd":0.1}'
exit $code
`,
	);
	chmodSync(bin, 0o755);
	const events = () =>
		existsSync(join(dir, "events"))
			? readFileSync(join(dir, "events"), "utf8").trim().split("\n")
			: [];
	return {
		dir,
		env: { FACTORY_CLAUDE_BIN: bin, FACTORY_AGENT_UPDATE: "off" },
		started: () =>
			events()
				.filter((e) => e.startsWith("start "))
				.map((e) => e.slice(6))
				.sort(),
		/** Most reviewers at work at the same time. */
		peak: () => {
			let now = 0;
			let most = 0;
			for (const e of events()) {
				now += e.startsWith("start ") ? 1 : -1;
				most = Math.max(most, now);
			}
			return most;
		},
	};
}

/** Waits until `n` reviewers started, or 5 seconds. */
const meet = (n: number) =>
	`i=0; while [ "$(grep -c '^start' "$DIR/events")" -lt ${n} ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i+1)); done`;
const PASS =
	'printf -- "---\\nverdict: pass\\n---\\n%s is fine.\\n" "$ID" > "$REPORT"';
const FAIL =
	'printf -- "---\\nverdict: fail\\n---\\nFix %s.\\n" "$ID" > "$REPORT"';

describe("agent reviews of one step", () => {
	test("run side by side, 4 at most by default", async () => {
		const { ctx, task } = atReviews(NAMES);
		const fake = reviewer(`${meet(4)}\nsleep 0.2\n${PASS}`);
		const out = await run(ctx, undefined, { env: fake.env });
		expect(out).toContain("step: human-test\n");
		expect(fake.started()).toEqual(NAMES);
		expect(fake.peak()).toBe(4);
		const runs = task().agent_runs ?? [];
		expect(new Set(runs.map((r) => r.log)).size).toBe(6);
		expect(runs.every((r) => r.ended_at && r.exit_code === 0)).toBe(true);
	});

	test("run.max_parallel_agents: 1 runs them one after the other", async () => {
		const { ctx } = atReviews(["a", "b", "c"], 1);
		const fake = reviewer(`sleep 0.1\n${PASS}`);
		await run(ctx, undefined, { env: fake.env });
		expect(fake.started()).toEqual(["a", "b", "c"]);
		expect(fake.peak()).toBe(1);
	});

	test("one fail verdict lets the others finish, and one report holds them all", async () => {
		const { ctx, reports } = atReviews(["a", "b"]);
		const fake = reviewer(
			`${meet(2)}\nif [ "$ID" = a ]; then ${FAIL}; else ${PASS}; fi`,
		);
		const out = await run(ctx, undefined, { env: fake.env, once: true });
		expect(out).toContain("step: build\n");
		const text = readFileSync(join(reports, "01-reviews.md"), "utf8");
		expect(text).toContain("| a | fail |");
		expect(text).toContain("| b | pass |");
	});

	test("a crash waits for the reviewers at work, starts no other, and the retry keeps their reports", async () => {
		const { ctx, task } = atReviews(["a", "b", "c"], 2);
		const fake = reviewer(
			`${meet(2)}\nif [ "$ID" = a ]; then code=3; else sleep 0.3; ${PASS}; fi`,
		);
		const out = await run(ctx, undefined, { env: fake.env });
		expect(out).toContain("outcome: failed\n");
		expect(out).toContain("exit_code: 3\n");
		expect(fake.started()).toEqual(["a", "b"]);
		expect(task().progress.step).toBe("reviews");
		expect(task().agent_runs?.every((r) => r.ended_at)).toBe(true);
		expect(task().history.map((h) => h.outcome)).toEqual(["run-failed"]);

		const retry = reviewer(PASS);
		expect(await run(ctx, undefined, { env: retry.env })).toContain(
			"step: human-test\n",
		);
		expect(retry.started()).toEqual(["a", "c"]);
	});

	test("several crashes are all reported", async () => {
		const { ctx, task } = atReviews(["a", "b"]);
		const fake = reviewer(`${meet(2)}\necho "broken $ID" >&2\ncode=3`);
		const out = await run(ctx, undefined, { env: fake.env });
		expect(out.match(/^type: run$/gm)?.length).toBe(1);
		expect(out).toContain("## a\n");
		expect(out).toContain("## b\n");
		expect(out).toContain("broken a");
		expect(out).toContain("broken b");
		expect(task().history.length).toBe(2);
	});

	test("factory log shows every reviewer at work", async () => {
		const { ctx } = atReviews(["a", "b"]);
		const fake = reviewer(
			`${meet(2)}\ni=0; while [ ! -e "$DIR/release" ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i+1)); done\n${PASS}`,
		);
		const running = run(ctx, undefined, { env: fake.env });
		while (fake.started().length < 2) await Bun.sleep(20);
		const out = log(ctx);
		writeFileSync(join(fake.dir, "release"), "");
		await running;
		expect(out).toContain("running: true\n");
		expect(out).toContain("subagents: 2\n");
		expect(out).toContain("silent_for: 0 min\n");
		expect(out).toContain("# Subagent a (claude-code) at work");
		expect(out).toContain("# Subagent b (claude-code) at work");
	});
});
