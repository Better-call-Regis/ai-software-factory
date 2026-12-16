import { describe, expect, test } from "bun:test";
import { approve } from "../src/commands/approve";
import { j3 } from "./fixture-j3";

describe("factory approve", () => {
	test("approves the human step and moves to the next one", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("spec-validation");
		const out = approve(ctx);
		expect(out).toContain("step: build\n");
		expect(out).toContain("last_step: spec-validation\n");
		expect(out).toContain("last_outcome: approve\n");
		expect(task().progress.step).toBe("build");
		expect(task().history.at(-1)).toMatchObject({
			step: "spec-validation",
			outcome: "approve",
		});
	});

	test("also approves the human test", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("human-test");
		approve(ctx);
		expect(task().progress.step).toBe("pr");
	});

	test("refuses a step that is not human", () => {
		const { ctx } = j3();
		expect(() => approve(ctx)).toThrow(
			/step spec is not a human step: nothing to approve/,
		);
	});

	test("on a blocked task, the developer continues: counter at zero", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("build", {
			progress: { step: "build", status: "blocked", failed_reviews: 2 },
		});
		const out = approve(ctx);
		expect(out).toContain("status: active\n");
		expect(out).toContain("failed_reviews: 0/2\n");
		expect(task().progress).toEqual({
			step: "build",
			status: "active",
			failed_reviews: 0,
		});
		expect(task().history.at(-1)).toMatchObject({
			step: "build",
			outcome: "continue",
		});
	});

	test("clears pending feedback", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("human-test", {
			feedback: { step: "spec-validation", text: "old", at: "x" },
		});
		approve(ctx);
		expect(task().feedback).toBeNull();
	});
});
