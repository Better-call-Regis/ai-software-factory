import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { readTask, saveTask } from "../src/state";
import { demoProject } from "./helpers";

const PROCESS = `steps:
  - id: build
    agent: builder
  - id: control
    script: .factory/control.sh
    on_fail: build
  - id: lint
    script: sh lint.sh
    on_fail: build
  - id: doc
    agent: spec
  - id: validation
    human: approve
  - id: reviews
    reviews: reviews.yaml
    on_fail: build
`;

function started(config = "workflow: ./workflows/test\n") {
	const project = demoProject(
		{
			".factory/config.yaml": config,
			"workflows/test/process.yaml": PROCESS,
			".factory/control.sh":
				'#!/bin/sh\necho "control of $FACTORY_BRANCH"\ntest -f ok\n',
			"lint.sh": "echo lint ok\n",
		},
		[".factory/control.sh"],
	);
	const ctx = { cwd: project.root, home: project.home };
	start(ctx, "add a PDF export", "feat/x");
	const worktree = join(project.home, "worktrees/demo/feat/x/demo");
	const task = () => {
		const t = readTask(project.home, "demo", "feat/x");
		if (!t) throw new Error("missing task");
		return t;
	};
	return { ...project, ctx, worktree, task };
}

describe("factory done", () => {
	test("closes the agent step, runs the control, and goes back to build with the report on failure", () => {
		const { ctx, home, task } = started();
		const out = done(ctx);

		const report = join(home, "reports/demo/feat/x/01-control.md");
		expect(out).toContain("step: build\n");
		expect(out).toContain("last_step: control\n");
		expect(out).toContain("last_outcome: fail\n");
		expect(out).toContain(`report: ${report}\n`);
		expect(out).toContain("## Report to fix");
		expect(out).toContain("Exit code: 1");
		expect(out).toContain("control of feat/x");

		expect(readFileSync(report, "utf8")).toContain("control of feat/x");
		expect(task().progress).toEqual({
			step: "build",
			status: "active",
			failed_reviews: 0,
		});
		expect(task().last_report).toBe(report);
		expect(task().history.map((h) => [h.step, h.outcome])).toEqual([
			["build", "ok"],
			["control", "fail"],
		]);
		expect(step(ctx)).toContain("## Report to fix");
	});

	test("chains passing scripts up to the next agent step", () => {
		const { ctx, home, worktree, task } = started();
		done(ctx);
		writeFileSync(join(worktree, "ok"), "");
		const out = done(ctx);
		expect(out).toContain("step: doc\n");
		expect(out).toContain("last_step: lint\n");
		expect(out).toContain("last_outcome: ok\n");
		expect(out).not.toContain("Report to fix");
		expect(task().last_report).toBeNull();
		expect(task().history.map((h) => [h.step, h.outcome])).toEqual([
			["build", "ok"],
			["control", "fail"],
			["build", "ok"],
			["control", "ok"],
			["lint", "ok"],
		]);
		expect(
			readFileSync(join(home, "reports/demo/feat/x/02-control.md"), "utf8"),
		).toContain("Exit code: 0");
	});

	test("writes reports to reports_dir when the config sets one", () => {
		const { ctx, root } = started(
			"workflow: ./workflows/test\nreports_dir: .factory/reports\n",
		);
		const out = done(ctx);
		expect(out).toContain(
			`report: ${join(root, ".factory/reports/feat/x/01-control.md")}\n`,
		);
	});

	test("runs the current script when the task stopped on it", () => {
		const { ctx, home, worktree, task } = started();
		saveTask(home, {
			...task(),
			progress: { ...task().progress, step: "control" },
		});
		writeFileSync(join(worktree, "ok"), "");
		expect(done(ctx)).toContain("step: doc\n");
		expect(task().history.map((h) => h.step)).toEqual(["control", "lint"]);
	});

	test("refuses to close a human step", () => {
		const { ctx, home, task } = started();
		saveTask(home, {
			...task(),
			progress: { ...task().progress, step: "validation" },
		});
		expect(() => done(ctx)).toThrow(
			/validation is a human step: use factory approve or factory feedback/,
		);
	});

	test("at the reviews, done requires the AI review report", () => {
		const { ctx, home, task } = started();
		saveTask(home, {
			...task(),
			progress: { ...task().progress, step: "reviews" },
		});
		expect(() => done(ctx)).toThrow(/report of review code-review is missing/);
	});

	test("a missing script leaves the state untouched", () => {
		const { ctx, home, worktree, task } = started();
		Bun.spawnSync(["rm", join(worktree, ".factory/control.sh")]);
		const before = task();
		expect(() => done(ctx)).toThrow(/script not found: .factory\/control.sh/);
		expect(readTask(home, "demo", "feat/x")).toEqual(before);
	});

	test("closing the last step ends the task", () => {
		const PROCESS_COURT = "steps:\n  - id: build\n    agent: builder\n";
		const project = demoProject({
			".factory/config.yaml": "workflow: ./p\n",
			"p/process.yaml": PROCESS_COURT,
		});
		const ctx = { cwd: project.root, home: project.home };
		start(ctx, "request", "feat/short");
		const out = done(ctx);
		expect(out).toContain("status: done\n");
		expect(out).toContain("# Task done");
		expect(() => done(ctx)).toThrow(/no open task/);
	});
});
