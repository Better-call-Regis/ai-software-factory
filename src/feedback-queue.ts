import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Process } from "./process";
import { isPendingReview, reportsDir } from "./reports";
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

/**
 * Hands the queued feedback that is due to the step it is for: the task goes to the
 * earliest of these steps, and the rest stays queued until its own step comes, so
 * that no step in between is skipped. Changes nothing when none is due. Call it only
 * when no subagent works on the current step.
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

	// Reviews written before the feedback: the next round must not trust them.
	const reports = reportsDir(home, config, task);
	if (existsSync(reports))
		for (const file of readdirSync(reports))
			if (isPendingReview(file)) rmSync(join(reports, file), { force: true });

	const at = new Date().toISOString();
	return {
		...task,
		progress: { ...task.progress, step: target, status: "active" },
		last_report: target === here ? task.last_report : null,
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
