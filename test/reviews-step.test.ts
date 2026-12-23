import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { status } from "../src/commands/status";
import { step } from "../src/commands/step";
import { loadConfig } from "../src/config";
import { j3 } from "./fixture-j3";

function atReviews() {
	const f = j3();
	f.moveTo("build");
	const out = done(f.ctx);
	const pending = join(f.reports, "review-code-review.md");
	const review = (verdict: string) =>
		writeFileSync(pending, `---\nverdict: ${verdict}\n---\nReview opinion.\n`);
	return { ...f, out, pending, review };
}

describe("reviews step", () => {
	test("after the build, waits for the agent's AI review and says where to write the report", () => {
		const { out, pending, task, worktree } = atReviews();
		expect(out).toContain("step: reviews\n");
		expect(out).toContain("- tests: `sh tests.sh`, run by the CLI.");
		expect(out).toContain(
			`- code-review: run \`/code-review high\` in ${worktree}, then write its report to ${pending}`,
		);
		expect(out).toContain("`verdict: pass`");
		expect(task().history.map((h) => h.step)).toEqual(["build"]);
	});

	test("everything passes: the CLI runs the scripts, reads the verdict and moves on", () => {
		const { ctx, worktree, reports, pending, review, task } = atReviews();
		writeFileSync(join(worktree, "ok"), "");
		review("pass");
		const out = done(ctx);
		expect(out).toContain("step: human-test\n");
		expect(out).toContain("last_outcome: ok\n");
		expect(task().progress.failed_reviews).toBe(0);
		expect(existsSync(pending)).toBe(false);
		const report = readFileSync(join(reports, "01-reviews.md"), "utf8");
		expect(report).toContain("Result: pass");
		expect(report).toContain("tests of feat/x");
		expect(report).toContain("Review opinion.");
	});

	test("a fail verdict goes back to build with the report and counts the failure", () => {
		const { ctx, worktree, reports, review, task } = atReviews();
		writeFileSync(join(worktree, "ok"), "");
		review("fail");
		const out = done(ctx);
		expect(out).toContain("step: build\n");
		expect(out).toContain("failed_reviews: 1/2\n");
		expect(out).toContain("## Report to fix");
		expect(out).toContain("| code-review | fail |");
		expect(task().last_report).toBe(join(reports, "01-reviews.md"));
	});

	test("the build gets every remark of the reviews, only the scripts' output is cut", () => {
		const f = j3({
			reviews:
				"reviews:\n  - id: tests\n    script: seq -f 'line %g.' 1 200; echo '```'; echo last; exit 1\n  - id: code-review\n    agent: claude-code\n    command: /code-review high\n",
		});
		f.moveTo("build");
		done(f.ctx);
		const remarks = Array.from({ length: 200 }, (_, i) => `- remark ${i + 1}.`);
		writeFileSync(
			join(f.reports, "review-code-review.md"),
			`---\nverdict: fail\n---\n${remarks.join("\n")}\n\n\`\`\`\ncode kept\n\`\`\`\n`,
		);
		const out = done(f.ctx);
		expect(out).toContain("step: build\n");
		expect(out).toContain("| tests | fail |");
		for (const remark of remarks) expect(out).toContain(remark);
		expect(out).toContain("code kept");
		expect(out).toContain("Exit code: 1");
		expect(out).toContain("(last 80 of 202 lines)\nline 123.\n");
		expect(out).not.toContain("line 122.");
		expect(out).toContain("line 200.\n```\nlast\n```");
		const full = readFileSync(join(f.reports, "01-reviews.md"), "utf8");
		expect(full).toContain("line 1.\n");
	});

	test("each round lowers the review level, down to the last one", () => {
		const f = j3({
			reviews:
				"reviews:\n  - id: code-review\n    agent: claude-code\n    command: /code-review {level}\n    levels: [high, medium, low]\n",
			config: "workflow: ./p\nmax_failed_reviews: 5\n",
		});
		f.moveTo("build");
		const pending = join(f.reports, "review-code-review.md");
		const fail = () => {
			writeFileSync(pending, "---\nverdict: fail\n---\nTo fix.\n");
			done(f.ctx); // reviews fail: back to build
			return done(f.ctx); // build done: reviews again
		};
		let out = done(f.ctx);
		expect(out).toContain("review_round: 1\n");
		expect(out).toContain("run `/code-review high`");
		out = fail();
		expect(out).toContain("review_round: 2\n");
		expect(out).toContain("run `/code-review medium`");
		out = fail();
		expect(out).toContain("review_round: 3\n");
		expect(out).toContain("run `/code-review low`");
	});

	test("a failing review script fails the step", () => {
		const { ctx, review, task } = atReviews();
		review("pass");
		done(ctx);
		expect(task().progress).toMatchObject({ step: "build", failed_reviews: 1 });
	});

	test("without the agent's report, done refuses and the state stays untouched", () => {
		const { ctx, pending, task } = atReviews();
		const before = task();
		expect(() => done(ctx)).toThrow(
			`report of review code-review is missing: ${pending}`,
		);
		expect(task()).toEqual(before);
	});

	test("at the maximum of failures in a row, the task blocks with a summary", () => {
		const { ctx, review, reports, task, home, root } = atReviews();
		review("fail");
		done(ctx);
		done(ctx);
		review("fail");
		const out = done(ctx);
		expect(task().progress).toEqual({
			step: "build",
			status: "blocked",
			failed_reviews: 2,
		});
		expect(out).toContain("status: blocked\n");
		expect(out).toContain("# Task blocked");
		expect(out).toContain("2 failed reviews in a row (maximum: 2)");
		expect(out).toContain(join(reports, "01-reviews.md"));
		expect(out).toContain(join(reports, "02-reviews.md"));
		expect(out).toContain("`factory approve`");
		expect(step(ctx)).toBe(
			out.replace(/last_step: .*\nlast_outcome: .*\n/, ""),
		);
		expect(() => done(ctx)).toThrow(/blocked/);
		expect(status(loadConfig(root), home)).toContain("blocked");
	});

	test("script-only reviews chain after the build", () => {
		const f = j3({
			reviews: "reviews:\n  - id: tests\n    script: sh tests.sh\n",
		});
		writeFileSync(join(f.worktree, "ok"), "");
		f.moveTo("build");
		expect(done(f.ctx)).toContain("step: human-test\n");
	});
});
