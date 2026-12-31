import { expect, test } from "bun:test";
import { clean } from "../src/commands/clean";
import { status } from "../src/commands/status";
import { loadConfig } from "../src/config";
import { readTask, updateTask } from "../src/state";
import { j3 } from "./fixture-j3";
import { demoProject, writeTree } from "./helpers";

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

// Spec: AC-13 (factory status keeps showing a task whose worktrees were removed).
test("factory status still lists an open task whose worktrees were removed", () => {
	const { ctx } = j3();
	expect(clean(ctx, ["feat/x"], { prState: () => "open" }).code).toBe(0);
	expect(
		readTask(ctx.home, "demo", "feat/x")?.worktrees_removed_at,
	).toBeDefined();
	const out = status(loadConfig(ctx.cwd), ctx.home);
	expect(out).toContain("tasks: 1\n");
	expect(out).toContain("| feat/x |");
});

// Spec: AC-16 (factory status resolves the machine default for a project without workflow:).
test("factory status shows the machine default of a project without workflow:", () => {
	const { root, home } = demoProject();
	writeTree(home, {
		"config.yaml": "workflow: web\n",
		"workflows/factory-workflow-web/process.yaml":
			"steps:\n  - id: draw\n    agent: spec\n",
	});
	expect(status(loadConfig(root), home)).toContain(
		"workflow: factory-workflow-web\n",
	);
});
