import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { findStep, type Process } from "./process";
import { isPendingReview, reportsDir, writeReport } from "./reports";
import { reportBody } from "./review-runs";
import { readVerdict } from "./reviews";
import type { QueuedFeedback, Task } from "./state";
import type { Loaded } from "./task";

const indexOf = (process: Process, id: string) =>
	process.steps.findIndex((s) => s.id === id);

/** Whether the task has reached, or gone past, the step a queued feedback is for. */
export function isDue(
	process: Process,
	{ progress }: Pick<Task, "progress">,
	feedback: Pick<QueuedFeedback, "goto">,
): boolean {
	return indexOf(process, feedback.goto) <= indexOf(process, progress.step);
}

export function feedbackDue(
	process: Process,
	task: Pick<Task, "progress" | "queued_feedback">,
): boolean {
	return (task.queued_feedback ?? []).some((f) => isDue(process, task, f));
}

const OUTDATED =
	"These reviews were done before the developer's feedback and do not take it into account. Fix the points that still apply; where one contradicts the feedback, follow the feedback.";

/** Says in a reviews report, under its title, that it was written before the feedback. */
export function markOutdated(report: string): string {
	const [title, ...rest] = readFileSync(report, "utf8").split("\n");
	writeFileSync(report, [title, "", OUTDATED, ...rest].join("\n"));
	return report;
}

/**
 * Removes the reviewers' reports, which the next round must not trust, and gathers
 * the findings of the failed ones in a numbered report. Null when none failed.
 */
function collectFindings(dir: string): string | null {
	if (!existsSync(dir)) return null;
	const files = readdirSync(dir)
		.filter(isPendingReview)
		.sort()
		.map((name) => ({ name, path: join(dir, name) }));
	const sections = files
		.filter(({ path }) => hasFailed(path))
		.map(
			({ name, path }) =>
				`## ${name.replace(/^review-|\.md$/g, "")}\n\n${reportBody(path)}`,
		);
	const report =
		sections.length > 0
			? markOutdated(
					writeReport(
						dir,
						"reviews-before-feedback",
						["# Report: failed reviews", ...sections].join("\n\n"),
					),
				)
			: null;
	for (const { path } of files) rmSync(path, { force: true });
	return report;
}

/** A report without a readable verdict is not finished: it has no findings to pass on. */
function hasFailed(report: string): boolean {
	try {
		return readVerdict(report) === "fail";
	} catch {
		return false;
	}
}

/**
 * Hands the queued feedback that is due to the step it is for: the task goes to the
 * earliest of these steps, and the rest stays queued until its own step comes, so
 * that no step in between is skipped. Changes nothing when none is due. Call it only
 * when no subagent works on the current step.
 *
 * The findings of reviews that failed in the meantime go with it, unless the target
 * comes before the step that fixes them (the reviews' on_fail): a spec agent has no
 * code to fix, and the code is built and reviewed again after it. The numbered report
 * stays in the reports folder either way.
 */
export function deliverFeedback(
	{ home, config, process }: Pick<Loaded, "home" | "config" | "process">,
	task: Task,
): Task {
	if (!feedbackDue(process, task)) return task;
	const here = task.progress.step;
	const queue = task.queued_feedback ?? [];
	const target = queue.reduce((a, b) =>
		indexOf(process, b.goto) < indexOf(process, a.goto) ? b : a,
	).goto;
	// Handed over earlier, but the current step has not run since.
	const unhandled = task.feedback ? [{ ...task.feedback, goto: here }] : [];
	const all = [...unhandled, ...queue];
	const handed = all.filter((f) => f.goto === target);
	const last = handed.at(-1) as QueuedFeedback;

	const findings = collectFindings(reportsDir(home, config, task));
	const fixer = findStep(process, here).on_fail;
	const fixes =
		fixer === undefined || indexOf(process, target) >= indexOf(process, fixer);

	const at = new Date().toISOString();
	return {
		...task,
		progress: { ...task.progress, step: target, status: "active" },
		last_report: target === here ? task.last_report : fixes ? findings : null,
		feedback: {
			step: last.step,
			text: handed.map((f) => f.text).join("\n\n"),
			at: last.at,
		},
		queued_feedback: all.filter((f) => f.goto !== target),
		history: [
			...task.history,
			...queue
				.filter((f) => f.goto === target)
				.map((f) => ({
					at,
					step: f.step,
					outcome: "feedback",
					detail: f.text,
				})),
		],
	};
}
