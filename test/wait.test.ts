import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { approve } from "../src/commands/approve";
import { feedback } from "../src/commands/feedback";
import { wait } from "../src/commands/wait";
import { j3 } from "./fixture-j3";

describe("factory wait", () => {
	test("returns the next step once the developer approves elsewhere (factory ui)", () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		let sleeps = 0;
		const out = wait(ctx, undefined, {
			sleep: () => {
				sleeps++;
				if (sleeps === 2) approve(ctx);
			},
		});
		expect(sleeps).toBe(2);
		expect(out).toContain("step: build\n");
		expect(out).toContain("last_step: spec-validation\n");
		expect(out).toContain("last_outcome: approve\n");
		expect(out).toContain("# Step: build");
	});

	test("returns the step the feedback sent the task back to, with the feedback", () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		const out = wait(ctx, undefined, {
			sleep: () => {
				feedback(ctx, "add the images");
			},
		});
		expect(out).toContain("step: spec\n");
		expect(out).toContain("last_outcome: feedback\n");
		expect(out).toContain("add the images");
	});

	test("gives up after the time limit and says so", () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		let now = 0;
		const out = wait(ctx, undefined, {
			sleep: () => {
				now += 60_000;
			},
			now: () => now,
			maxMs: 5 * 60_000,
		});
		expect(out).toContain("type: wait\n");
		expect(out).toContain("outcome: timeout\n");
		expect(out).toContain("factory wait");
	});

	test("through the CLI, returns as soon as the task moves", async () => {
		const { root, home, ctx, moveTo } = j3();
		moveTo("spec-validation");
		const proc = Bun.spawn(
			["bun", join(import.meta.dir, "../src/cli.ts"), "wait"],
			{
				cwd: root,
				env: {
					...process.env,
					FACTORY_HOME: home,
					FACTORY_CLAUDE_DIR: join(home, "claude"),
					FACTORY_LATEST_VERSION: "0.0.0",
					FACTORY_WAIT_INTERVAL_MS: "50",
				},
				stdout: "pipe",
			},
		);
		// The CLI must read the task before it moves, or it waits for a later move:
		// starting `bun` under the full suite's load can take well over 300 ms.
		await Bun.sleep(2_500);
		approve(ctx);
		const out = await new Response(proc.stdout).text();
		expect(await proc.exited).toBe(0);
		expect(out).toContain("step: build\n");
		// Starts a `bun` process: under the full suite's load it can take
		// longer than the 5 s default.
	}, 20_000);
});
