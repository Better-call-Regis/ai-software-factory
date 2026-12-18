import { describe, expect, test } from "bun:test";
import { done } from "../src/commands/done";
import { feedback } from "../src/commands/feedback";
import { taskDetail } from "../src/ui/data";
import { j3 } from "./fixture-j3";

describe("factory feedback", () => {
	test("at a validation, sends the feedback back to the previous agent step", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("spec-validation");
		const out = feedback(ctx, "add the empty document case");
		expect(out).toContain("step: spec\n");
		expect(out).toContain("last_outcome: feedback\n");
		expect(out).toContain(
			"## Developer feedback\n\nAt step spec-validation:\n\nadd the empty document case",
		);
		expect(task().feedback).toMatchObject({
			step: "spec-validation",
			text: "add the empty document case",
		});
		expect(task().history.at(-1)).toMatchObject({
			step: "spec-validation",
			outcome: "feedback",
			detail: "add the empty document case",
		});
	});

	test("feedback stays shown until the step that handles it is done", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("spec-validation");
		feedback(ctx, "some feedback");
		done(ctx);
		expect(task().feedback).toBeNull();
		expect(task().progress.step).toBe("spec-validation");
	});

	test("at the human test, feedback without --goto waits for the agent to pick the destination", () => {
		const { ctx, home, task, moveTo } = j3();
		moveTo("human-test");
		const out = feedback(ctx, "the button does not work");
		expect(out).toContain("step: human-test\n");
		expect(out).toContain("last_outcome: feedback\n");
		expect(out).toContain("## Destination to choose");
		expect(out).toContain(
			'`factory feedback "the button does not work" --goto build` for a bug',
		);
		expect(task().progress.step).toBe("human-test");
		expect(task().feedback).toMatchObject({
			step: "human-test",
			text: "the button does not work",
		});
		expect(taskDetail(home, "demo", "feat/x")?.waiting).toBe("agent");

		expect(feedback(ctx, "the button does not work", "build")).toContain(
			"step: build\n",
		);
		expect(task().feedback?.step).toBe("human-test");
		moveTo("human-test");
		expect(() => feedback(ctx, "x", "pr")).toThrow(
			/goto can target build, spec/,
		);
	});

	test("--goto is refused outside the human test", () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		expect(() => feedback(ctx, "x", "build")).toThrow(
			/--goto is only accepted at steps that list a goto/,
		);
	});

	test("refuses empty feedback or feedback outside a human step", () => {
		const { ctx, moveTo } = j3();
		expect(() => feedback(ctx, "x")).toThrow(/step spec is not a human step/);
		moveTo("spec-validation");
		expect(() => feedback(ctx, "  ")).toThrow(/the feedback is empty/);
	});
});
