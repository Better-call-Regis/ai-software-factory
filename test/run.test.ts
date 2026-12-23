import { describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	readFileSync,
	realpathSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { log } from "../src/commands/log";
import { run } from "../src/commands/run";
import { j3 } from "./fixture-j3";
import { tmp } from "./helpers";

/**
 * Fake coding agent: saves its arguments, cwd and environment, prints Claude
 * Code's stream-json events, creates `ok` (the fixture's tests need it), writes
 * FAKE_REPORT when given, runs FAKE_RUN and prints FAKE_STDERR on stderr.
 */
function fakeAgent(exit = 0) {
	const dir = tmp("factory-fake-");
	const bin = join(dir, "agent");
	writeFileSync(
		bin,
		`#!/bin/sh
n=$(ls "${dir}" | grep -c '^call-')
out="${dir}/call-$n"
mkdir -p "$out"
for a in "$@"; do printf '%s\\n----\\n' "$a"; done > "$out/args"
pwd > "$out/cwd"
echo "$FACTORY_HEADLESS" > "$out/headless"
echo "$CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS" > "$out/ceiling"
touch ok
if [ -n "$FAKE_REPORT" ]; then printf -- '---\\nverdict: pass\\n---\\nNothing to fix.\\n' > "$FAKE_REPORT"; fi
if [ -n "$FAKE_RUN" ]; then eval "$FAKE_RUN" > "$out/run" 2>&1; fi
if [ -n "$FAKE_STDERR" ]; then echo "$FAKE_STDERR" >&2; fi
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Working on it."},{"type":"tool_use","name":"Bash","input":{"command":"bun test"}}]}}'
echo '{"type":"result","result":"Step done.","total_cost_usd":0.5}'
exit ${exit}
`,
	);
	chmodSync(bin, 0o755);
	const call = (n: number) => ({
		args: readFileSync(join(dir, `call-${n}/args`), "utf8").split("\n----\n"),
		cwd: readFileSync(join(dir, `call-${n}/cwd`), "utf8").trim(),
		headless: readFileSync(join(dir, `call-${n}/headless`), "utf8").trim(),
		ceiling: readFileSync(join(dir, `call-${n}/ceiling`), "utf8").trim(),
	});
	const calls = () =>
		[0, 1, 2, 3, 4, 5].filter((n) => existsSync(join(dir, `call-${n}`))).length;
	return { bin, call, calls };
}

const env = (bin: string, extra: Record<string, string> = {}) => ({
	FACTORY_CLAUDE_BIN: bin,
	FACTORY_OPENCODE_BIN: bin,
	FACTORY_CODEX_BIN: bin,
	...extra,
});

/** What `claude -p` prints when it stops the background work it waited for. */
const CUT =
	'Background tasks still running 10m after the last turn (subagent "Adapt the tests"); stopping them. Set CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 to wait indefinitely.';

describe("factory run", () => {
	test("runs the agent step with the agent's coding agent and model, then closes it", async () => {
		const { ctx, worktree, task } = j3();
		const fake = fakeAgent();
		const out = await run(ctx, undefined, { env: env(fake.bin) });

		const call = fake.call(0);
		expect(call.args).toContain("--model");
		expect(call.args[call.args.indexOf("--model") + 1]).toBe("opus");
		expect(call.cwd).toBe(realpathSync(worktree));
		expect(call.headless).toBe("1");
		const prompt = call.args.at(-2) ?? "";
		expect(prompt).toContain("# Step: spec");
		expect(prompt).toContain("factory ask");
		expect(prompt).not.toContain("Run `factory done`.");
		expect(prompt).not.toContain("## How to run it");
		expect(prompt).toContain("# Step: spec\n\n## Your instructions\n\nRole:");

		expect(out).toContain("step: spec-validation\n");
		expect(out).toContain("last_step: spec\n");
		const [r] = task().agent_runs ?? [];
		expect(r?.step).toBe("spec");
		expect(r?.agent).toBe("spec");
		expect(r?.coding_agent).toBe("claude-code");
		expect(r?.model).toBe("opus");
		expect(r?.exit_code).toBe(0);
		expect(r?.cost).toBe(0.5);
		expect(r?.ended_at).toBeDefined();
		expect(readFileSync(r?.log ?? "", "utf8")).toContain('"Step done."');
	});

	test("Claude runs in auto mode, with access to the task's worktrees", async () => {
		const { ctx, worktree } = j3();
		const fake = fakeAgent();
		await run(ctx, undefined, { env: env(fake.bin), once: true });
		const args = fake.call(0).args;
		expect(args[args.indexOf("--permission-mode") + 1]).toBe("auto");
		expect(args[args.indexOf("--add-dir") + 1]).toBe(worktree);
		// --add-dir takes every value up to the next flag: the prompt must not follow it.
		expect(args.indexOf("--permission-mode")).toBeGreaterThan(
			args.indexOf("--add-dir"),
		);
		expect(args.at(-2)).toContain("If a permission check blocks an action");
	});

	test("Codex may write in the worktree's own git folder: a commit locks its index there", async () => {
		const { ctx, worktree } = j3({ config: "run:\n  coding_agent: codex\n" });
		const fake = fakeAgent();
		await run(ctx, undefined, {
			env: env(fake.bin),
			once: true,
		});
		const args = fake.call(0).args;
		const added = args.filter((_, i) => args[i - 1] === "--add-dir");
		const own = readFileSync(join(worktree, ".git"), "utf8")
			.replace("gitdir: ", "")
			.trim();
		expect(own).toContain("/.git/worktrees/");
		expect(added).toContain(realpathSync(own));
		expect(added).toContain(realpathSync(join(own, "../..")));
	});

	test("a review subagent can also write in the reports folder", async () => {
		const { ctx, moveTo, reports } = j3();
		moveTo("reviews");
		const fake = fakeAgent();
		await run(ctx, undefined, {
			env: env(fake.bin, {
				FAKE_REPORT: join(reports, "review-code-review.md"),
			}),
			once: true,
		});
		expect(fake.call(0).args).toContain(reports);
	});

	test("run.permissions: bypass skips the permission checks", async () => {
		const { ctx } = j3({
			config: "workflow: ./p\nrun:\n  permissions: bypass\n",
		});
		const fake = fakeAgent();
		await run(ctx, undefined, { env: env(fake.bin), once: true });
		const args = fake.call(0).args;
		expect(args[args.indexOf("--permission-mode") + 1]).toBe(
			"bypassPermissions",
		);
		expect(args.at(-2)).not.toContain("If a permission check blocks an action");
	});

	test("chains agent steps, the reviews' subagents and the scripts until a human step", async () => {
		const { ctx, moveTo, reports } = j3();
		moveTo("build");
		const fake = fakeAgent();
		const out = await run(ctx, undefined, {
			env: env(fake.bin, {
				FAKE_REPORT: join(reports, "review-code-review.md"),
			}),
		});
		expect(fake.calls()).toBe(2);
		const review = fake.call(1).args.at(-2) ?? "";
		expect(review).toContain("/code-review high");
		expect(review).toContain(join(reports, "review-code-review.md"));
		expect(out).toContain("step: human-test\n");
		expect(out).toContain("last_step: reviews\n");
		expect(out).toContain("last_outcome: ok\n");
	});

	test("--once stops after one step", async () => {
		const { ctx, moveTo } = j3();
		moveTo("build");
		const fake = fakeAgent();
		const out = await run(ctx, undefined, { env: env(fake.bin), once: true });
		expect(fake.calls()).toBe(1);
		expect(out).toContain("step: reviews\n");
	});

	test("a human step runs nothing and comes back as it is", async () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		const fake = fakeAgent();
		const out = await run(ctx, undefined, { env: env(fake.bin) });
		expect(fake.calls()).toBe(0);
		expect(out).toContain("step: spec-validation\n");
		expect(out).toContain("type: human\n");
	});

	test("when the subagent fails, says so with the end of its log and leaves the step open", async () => {
		const { ctx, task } = j3();
		const fake = fakeAgent(3);
		const out = await run(ctx, undefined, { env: env(fake.bin) });
		expect(out).toContain("type: run\n");
		expect(out).toContain("outcome: failed\n");
		expect(out).toContain("exit_code: 3\n");
		expect(out).toContain("Working on it.");
		expect(task().progress.step).toBe("spec");
		expect(task().history.at(-1)?.outcome).toBe("run-failed");
	});

	test("gives Claude an hour for its background work, or what the developer set", async () => {
		const { ctx } = j3();
		const fake = fakeAgent();
		await run(ctx, undefined, { env: env(fake.bin), once: true });
		expect(fake.call(0).ceiling).toBe("3600000");

		const other = j3();
		await run(other.ctx, undefined, {
			env: env(fake.bin, { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "5000" }),
			once: true,
		});
		expect(fake.call(1).ceiling).toBe("5000");
	});

	test("tells the subagent to wait for its background work", async () => {
		const { ctx } = j3();
		const fake = fakeAgent();
		await run(ctx, undefined, { env: env(fake.bin), once: true });
		const prompt = fake.call(0).args.at(-2) ?? "";
		expect(prompt).toContain("Wait for every agent and command you start");
		expect(prompt).toContain("stop the servers you started");
		expect(prompt).toContain("Never end your turn on a scheduled wakeup");
	});

	describe("when Claude stopped background work", () => {
		test("the step stays open even with exit code 0, and says why", async () => {
			const { ctx, task } = j3();
			const fake = fakeAgent();
			const out = await run(ctx, undefined, {
				env: env(fake.bin, { FAKE_STDERR: CUT }),
			});
			expect(fake.calls()).toBe(1);
			expect(out).toContain("outcome: failed\n");
			expect(out).toContain("exit_code: 0\n");
			expect(out).toContain("background work was cut");
			expect(out).toContain("Adapt the tests");
			expect(out).toContain("`factory run` again to retry");
			expect(task().progress.step).toBe("spec");
			expect(task().history.at(-1)?.outcome).toBe("run-failed");
			expect(task().agent_runs?.[0]?.failure).toContain("cut");

			// The retry works.
			const retry = await run(ctx, undefined, { env: env(fake.bin) });
			expect(retry).toContain("step: spec-validation\n");
			expect(task().agent_runs?.[1]?.failure).toBeUndefined();
		});

		test("an agent review fails too, and its report is not kept for the retry", async () => {
			const { ctx, moveTo, reports, task } = j3();
			moveTo("reviews");
			const fake = fakeAgent();
			const report = join(reports, "review-code-review.md");
			const out = await run(ctx, undefined, {
				env: env(fake.bin, { FAKE_REPORT: report, FAKE_STDERR: CUT }),
			});
			expect(out).toContain("outcome: failed\n");
			expect(task().progress.step).toBe("reviews");
			expect(task().history.at(-1)?.outcome).toBe("run-failed");
			expect(existsSync(report)).toBe(false);

			await run(ctx, undefined, {
				env: env(fake.bin, { FAKE_REPORT: report }),
			});
			expect(fake.calls()).toBe(2);
			expect(task().progress.step).toBe("human-test");
		});

		test("a crashed review whose work was cut over several lines loses its report too", async () => {
			const { ctx, moveTo, reports } = j3();
			moveTo("reviews");
			const report = join(reports, "review-code-review.md");
			const out = await run(ctx, undefined, {
				env: env(fakeAgent(1).bin, {
					FAKE_REPORT: report,
					FAKE_STDERR: CUT.replace("Adapt the tests", "bun dev\nwait"),
				}),
			});
			expect(out).toContain("exit_code: 1\n");
			expect(out).toContain("background work was cut");
			expect(existsSync(report)).toBe(false);
		});

		test("a step the subagent closed itself stays closed", async () => {
			const { ctx, moveTo, home, task } = j3();
			moveTo("pr");
			const fake = fakeAgent();
			const cli = join(import.meta.dir, "../src/cli.ts");
			await run(ctx, undefined, {
				env: env(fake.bin, {
					FAKE_RUN: `rm -f ok; "${process.execPath}" "${cli}" done`,
					FAKE_STDERR: CUT,
					FACTORY_HOME: home,
					FACTORY_CLAUDE_DIR: join(home, "claude"),
					FACTORY_LATEST_VERSION: "0.0.0",
				}),
			});
			expect(task().progress.status).toBe("done");
			expect(task().history.map((h) => h.outcome)).not.toContain("run-failed");
		});

		test("other lines on stderr do not fail the run", async () => {
			const { ctx } = j3();
			const fake = fakeAgent();
			const out = await run(ctx, undefined, {
				env: env(fake.bin, { FAKE_STDERR: "Warning: no stdin data received" }),
			});
			expect(out).toContain("step: spec-validation\n");
		});
	});

	test("the project's run section picks another coding agent and model", async () => {
		const { ctx, task } = j3({
			config:
				"workflow: ./p\nrun:\n  coding_agent: opencode\n  model: opencode/free\n  agents:\n    planner:\n      coding_agent: codex\n",
		});
		const fake = fakeAgent();
		await run(ctx, undefined, { env: env(fake.bin), once: true });
		const args = fake.call(0).args;
		expect(args[0]).toBe("run");
		expect(args[args.indexOf("-m") + 1]).toBe("opencode/free");
		expect(args).not.toContain("opus");
		expect(task().agent_runs?.[0]?.coding_agent).toBe("opencode");
	});

	describe("an agent review without agent", () => {
		const REVIEWS =
			"reviews:\n  - id: check\n    command: Check the docs {level}\n    levels: [deep, quick]\n";

		test("runs with the run section's coding agent and model", async () => {
			const { ctx, moveTo, reports, task } = j3({
				reviews: REVIEWS,
				config:
					"workflow: ./p\nrun:\n  coding_agent: opencode\n  model: opencode/free\n",
			});
			moveTo("reviews");
			const fake = fakeAgent();
			await run(ctx, undefined, {
				env: env(fake.bin, { FAKE_REPORT: join(reports, "review-check.md") }),
				once: true,
			});
			const args = fake.call(0).args;
			expect(args[0]).toBe("run");
			expect(args[args.indexOf("-m") + 1]).toBe("opencode/free");
			expect(args.at(-2)).toContain("Check the docs deep");
			const r = task().agent_runs?.at(-1);
			expect(r?.coding_agent).toBe("opencode");
			expect(r?.model).toBe("opencode/free");
		});

		test("without a run section, runs with Claude Code and its default model", async () => {
			const { ctx, moveTo, reports, task } = j3({ reviews: REVIEWS });
			moveTo("reviews");
			const fake = fakeAgent();
			await run(ctx, undefined, {
				env: env(fake.bin, { FAKE_REPORT: join(reports, "review-check.md") }),
				once: true,
			});
			const args = fake.call(0).args;
			expect(args[0]).toBe("-p");
			expect(args).not.toContain("--model");
			expect(task().agent_runs?.at(-1)?.coding_agent).toBe("claude-code");
		});

		test("a review's own agent still wins over the run section", async () => {
			const { ctx, moveTo, reports, task } = j3({
				config: "workflow: ./p\nrun:\n  coding_agent: opencode\n",
			});
			moveTo("reviews");
			const fake = fakeAgent();
			await run(ctx, undefined, {
				env: env(fake.bin, {
					FAKE_REPORT: join(reports, "review-code-review.md"),
				}),
				once: true,
			});
			expect(fake.call(0).args[0]).toBe("-p");
			expect(task().agent_runs?.at(-1)?.coding_agent).toBe("claude-code");
		});
	});

	test("factory log shows the latest run as readable lines", async () => {
		const { ctx } = j3();
		const fake = fakeAgent();
		await run(ctx, undefined, { env: env(fake.bin), once: true });
		const out = log(ctx);
		expect(out).toContain("type: log\n");
		expect(out).toContain("step: spec\n");
		expect(out).toContain("coding_agent: claude-code\n");
		expect(out).toContain("running: false\n");
		expect(out).toContain("Working on it.");
		expect(out).toContain("→ Bash: bun test");
	});

	test("factory log says how long a running subagent has been silent", () => {
		const { ctx, task, moveTo, home } = j3();
		const file = join(home, "run.jsonl");
		writeFileSync(file, "");
		const ago = (Date.now() - 32 * 60_000) / 1000;
		utimesSync(file, ago, ago);
		const entry = {
			step: "spec",
			agent: "spec",
			coding_agent: "claude-code",
			model: null,
			log: file,
			pid: process.pid,
			started_at: new Date().toISOString(),
		};
		moveTo("spec", { agent_runs: [entry] });
		expect(log(ctx)).toContain("silent_for: 32 min\n");
		moveTo("spec", {
			agent_runs: [{ ...entry, ended_at: new Date().toISOString() }],
		});
		expect(task().agent_runs?.length).toBe(1);
		expect(log(ctx)).not.toContain("silent_for");
	});

	test("factory log says when no subagent ran yet", () => {
		const { ctx } = j3();
		expect(log(ctx)).toContain("No subagent ran");
	});
});
