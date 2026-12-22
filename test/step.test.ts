import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { readTask, saveTask } from "../src/state";
import { demoProject } from "./helpers";

function started() {
	const project = demoProject({
		".factory/config.yaml": "specs_dir: docs/specs/\nplans_dir: docs/plans/\n",
	});
	const ctx = { cwd: project.root, home: project.home };
	const out = start(ctx, "add a PDF export", "feat/export-pdf");
	const worktree = join(project.home, "worktrees/demo/feat/export-pdf/demo");
	return { ...project, ctx, out, worktree };
}

function moveTo(home: string, stepId: string) {
	const task = readTask(home, "demo", "feat/export-pdf");
	if (!task) throw new Error("missing task");
	saveTask(home, { ...task, progress: { ...task.progress, step: stepId } });
}

describe("factory step", () => {
	test("returns the agent step: header, role, prompt and context", () => {
		const { ctx, worktree } = started();
		const out = step(ctx);
		expect(out).toStartWith(
			[
				"---",
				"task: feat/export-pdf",
				"step: spec",
				"type: agent",
				"agent: spec",
				"status: active",
				"failed_reviews: 0/15",
				"---",
				"# Step: spec",
			].join("\n"),
		);
		expect(out).toContain("Role: Writes the spec of the requested feature");
		expect(out).toContain("You write the spec of the request");
		expect(out).toContain("- Request: add a PDF export");
		expect(out).toContain(`- Worktree demo: ${worktree}`);
		expect(out).toContain(
			"- Specs folder: docs/specs/\n- Plans folder: docs/plans/",
		);
		expect(out).toContain("## When you are done\n\nRun `factory done`.");
		expect(out).toContain(
			"## How to run it\n\nStart `factory run` now, in the background, before you ask the developer anything, then `factory wait`, which returns when the subagent asks a question. `factory run` runs this step headless with claude-code (model opus)",
		);
		expect(out).toContain(
			"Do not carry it out yourself, unless `factory run` cannot start the coding agent",
		);
		// The orchestrator reads what to do before the subagent's instructions.
		expect(out.indexOf("## How to run it")).toBeLessThan(
			out.indexOf(
				"## The subagent's instructions\n\nFor the subagent only: it does this work and asks the developer its own questions.\n\nRole:",
			),
		);
	});

	test("changes no state and returns the same as start", () => {
		const { ctx, home, out } = started();
		const before = readTask(home, "demo", "feat/export-pdf");
		expect(step(ctx)).toBe(out);
		expect(step(ctx)).toBe(out);
		expect(readTask(home, "demo", "feat/export-pdf")).toEqual(before);
	});

	test("finds the task from its worktree, even with several tasks", () => {
		const { ctx, home, worktree } = started();
		start(ctx, "other request", "feat/other");
		expect(step({ cwd: join(worktree, ".factory"), home })).toContain(
			"task: feat/export-pdf",
		);
	});

	test("from the main repo, asks for --branch when there are several tasks", () => {
		const { ctx } = started();
		start(ctx, "other request", "feat/other");
		expect(() => step(ctx)).toThrow(
			/several open tasks: feat\/export-pdf, feat\/other. Use --branch/,
		);
		expect(step(ctx, "feat/other")).toContain("task: feat/other");
		expect(() => step(ctx, "feat/unknown")).toThrow(
			/no task on branch feat\/unknown/,
		);
	});

	test("without a task, suggests factory start", () => {
		const { root, home } = demoProject();
		expect(() => step({ cwd: root, home })).toThrow(
			/no open task in demo: run factory start/,
		);
	});

	test("a human step waits for the developer", () => {
		const { ctx, home } = started();
		moveTo(home, "spec-validation");
		const out = step(ctx);
		expect(out).toContain("type: human\n");
		expect(out).toContain("human: approve\n");
		expect(out).toContain("# Step: spec-validation");
		expect(out).toContain("factory approve");
		expect(out).toContain("factory feedback");
	});

	test("the human test asks to show the test plan and gives its destinations", () => {
		const { ctx, home } = started();
		moveTo(home, "human-test");
		const out = step(ctx);
		expect(out).toContain("Show them what step `test-plan` produced");
		expect(out).toContain('`factory feedback "<text>" --goto build` for a bug');
		expect(out).toContain("`--goto spec` for a change to the spec");
	});

	test("a feedback step offers its own destinations, not the default process's", () => {
		const { root, home } = demoProject({
			"w/process.yaml":
				"steps:\n  - id: spec\n    agent: spec\n  - id: mockup\n    agent: builder\n  - id: look\n    human: feedback\n    goto: [mockup, spec]\n",
		});
		const ctx = { cwd: root, home };
		start(ctx, "request", "feat/export-pdf", undefined, "./w");
		moveTo(home, "look");
		const out = step(ctx);
		expect(out).toContain("Show them what step `mockup` produced");
		expect(out).toContain('`factory feedback "<text>" --goto mockup`');
		expect(out).toContain("`--goto spec` for a change to the spec");
		expect(out).not.toContain("--goto build");
		expect(out).not.toContain("test plan");
	});

	test("a script step runs through factory done", () => {
		const { ctx, home } = started();
		moveTo(home, "control");
		const out = step(ctx);
		expect(out).toContain("type: script\n");
		expect(out).toContain("script: .factory/control.sh\n");
		expect(out).toContain("Run `factory done`: the CLI runs the script itself");
	});
});
