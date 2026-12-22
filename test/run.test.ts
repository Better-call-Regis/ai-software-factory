import { describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { log } from "../src/commands/log";
import { run } from "../src/commands/run";
import { j3 } from "./fixture-j3";
import { tmp } from "./helpers";

/**
 * Fake coding agent: saves its arguments, cwd and environment, prints Claude
 * Code's stream-json events, creates `ok` (the fixture's tests need it) and
 * writes FAKE_REPORT when given.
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
touch ok
if [ -n "$FAKE_REPORT" ]; then printf -- '---\\nverdict: pass\\n---\\nNothing to fix.\\n' > "$FAKE_REPORT"; fi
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

describe("factory run", () => {
	test("runs the agent step with the agent's coding agent and model, then closes it", () => {
		const { ctx, worktree, task } = j3();
		const fake = fakeAgent();
		const out = run(ctx, undefined, { env: env(fake.bin) });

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

	test("Claude runs in auto mode, with access to the task's worktrees", () => {
		const { ctx, worktree } = j3();
		const fake = fakeAgent();
		run(ctx, undefined, { env: env(fake.bin), once: true });
		const args = fake.call(0).args;
		expect(args[args.indexOf("--permission-mode") + 1]).toBe("auto");
		expect(args[args.indexOf("--add-dir") + 1]).toBe(worktree);
		// --add-dir takes every value up to the next flag: the prompt must not follow it.
		expect(args.indexOf("--permission-mode")).toBeGreaterThan(
			args.indexOf("--add-dir"),
		);
		expect(args.at(-2)).toContain("If a permission check blocks an action");
	});

	test("a review subagent can also write in the reports folder", () => {
		const { ctx, moveTo, reports } = j3();
		moveTo("reviews");
		const fake = fakeAgent();
		run(ctx, undefined, {
			env: env(fake.bin, {
				FAKE_REPORT: join(reports, "review-code-review.md"),
			}),
			once: true,
		});
		expect(fake.call(0).args).toContain(reports);
	});

	test("run.permissions: bypass skips the permission checks", () => {
		const { ctx } = j3({
			config: "workflow: ./p\nrun:\n  permissions: bypass\n",
		});
		const fake = fakeAgent();
		run(ctx, undefined, { env: env(fake.bin), once: true });
		const args = fake.call(0).args;
		expect(args[args.indexOf("--permission-mode") + 1]).toBe(
			"bypassPermissions",
		);
		expect(args.at(-2)).not.toContain("If a permission check blocks an action");
	});

	test("chains agent steps, the reviews' subagents and the scripts until a human step", () => {
		const { ctx, moveTo, reports } = j3();
		moveTo("build");
		const fake = fakeAgent();
		const out = run(ctx, undefined, {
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

	test("--once stops after one step", () => {
		const { ctx, moveTo } = j3();
		moveTo("build");
		const fake = fakeAgent();
		const out = run(ctx, undefined, { env: env(fake.bin), once: true });
		expect(fake.calls()).toBe(1);
		expect(out).toContain("step: reviews\n");
	});

	test("a human step runs nothing and comes back as it is", () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		const fake = fakeAgent();
		const out = run(ctx, undefined, { env: env(fake.bin) });
		expect(fake.calls()).toBe(0);
		expect(out).toContain("step: spec-validation\n");
		expect(out).toContain("type: human\n");
	});

	test("when the subagent fails, says so with the end of its log and leaves the step open", () => {
		const { ctx, task } = j3();
		const fake = fakeAgent(3);
		const out = run(ctx, undefined, { env: env(fake.bin) });
		expect(out).toContain("type: run\n");
		expect(out).toContain("outcome: failed\n");
		expect(out).toContain("exit_code: 3\n");
		expect(out).toContain("Working on it.");
		expect(task().progress.step).toBe("spec");
		expect(task().history.at(-1)?.outcome).toBe("run-failed");
	});

	test("the project's run section picks another coding agent and model", () => {
		const { ctx, task } = j3({
			config:
				"workflow: ./p\nrun:\n  coding_agent: opencode\n  model: opencode/free\n  agents:\n    planner:\n      coding_agent: codex\n",
		});
		const fake = fakeAgent();
		run(ctx, undefined, { env: env(fake.bin), once: true });
		const args = fake.call(0).args;
		expect(args[0]).toBe("run");
		expect(args[args.indexOf("-m") + 1]).toBe("opencode/free");
		expect(args).not.toContain("opus");
		expect(task().agent_runs?.[0]?.coding_agent).toBe("opencode");
	});

	describe("an agent review without agent", () => {
		const REVIEWS =
			"reviews:\n  - id: check\n    command: Check the docs {level}\n    levels: [deep, quick]\n";

		test("runs with the run section's coding agent and model", () => {
			const { ctx, moveTo, reports, task } = j3({
				reviews: REVIEWS,
				config:
					"workflow: ./p\nrun:\n  coding_agent: opencode\n  model: opencode/free\n",
			});
			moveTo("reviews");
			const fake = fakeAgent();
			run(ctx, undefined, {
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

		test("without a run section, runs with Claude Code and its default model", () => {
			const { ctx, moveTo, reports, task } = j3({ reviews: REVIEWS });
			moveTo("reviews");
			const fake = fakeAgent();
			run(ctx, undefined, {
				env: env(fake.bin, { FAKE_REPORT: join(reports, "review-check.md") }),
				once: true,
			});
			const args = fake.call(0).args;
			expect(args[0]).toBe("-p");
			expect(args).not.toContain("--model");
			expect(task().agent_runs?.at(-1)?.coding_agent).toBe("claude-code");
		});

		test("a review's own agent still wins over the run section", () => {
			const { ctx, moveTo, reports, task } = j3({
				config: "workflow: ./p\nrun:\n  coding_agent: opencode\n",
			});
			moveTo("reviews");
			const fake = fakeAgent();
			run(ctx, undefined, {
				env: env(fake.bin, {
					FAKE_REPORT: join(reports, "review-code-review.md"),
				}),
				once: true,
			});
			expect(fake.call(0).args[0]).toBe("-p");
			expect(task().agent_runs?.at(-1)?.coding_agent).toBe("claude-code");
		});
	});

	test("factory log shows the latest run as readable lines", () => {
		const { ctx } = j3();
		const fake = fakeAgent();
		run(ctx, undefined, { env: env(fake.bin), once: true });
		const out = log(ctx);
		expect(out).toContain("type: log\n");
		expect(out).toContain("step: spec\n");
		expect(out).toContain("coding_agent: claude-code\n");
		expect(out).toContain("running: false\n");
		expect(out).toContain("Working on it.");
		expect(out).toContain("→ Bash: bun test");
	});

	test("factory log says when no subagent ran yet", () => {
		const { ctx } = j3();
		expect(log(ctx)).toContain("No subagent ran");
	});
});
