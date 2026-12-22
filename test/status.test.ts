import { expect, test } from "bun:test";
import { status } from "../src/commands/status";
import { loadConfig } from "../src/config";
import { updateTask } from "../src/state";
import { j3 } from "./fixture-j3";

test("factory status says when a subagent waits for the developer's answer", () => {
	const { ctx, task } = j3();
	const { project, branch } = task();
	const question = {
		id: 1,
		step: "spec",
		text: "Which login?",
		asked_at: new Date().toISOString(),
	};
	const show = () => status(loadConfig(ctx.cwd), ctx.home);

	updateTask(ctx.home, project, branch, () => ({ questions: [question] }));
	expect(show()).toContain("| waiting for the developer's answer |");
	expect(show()).not.toContain("in progress");

	updateTask(ctx.home, project, branch, () => ({
		questions: [{ ...question, answer: "GitHub" }],
	}));
	expect(show()).toContain("| in progress |");
});
