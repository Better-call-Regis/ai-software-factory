import { describeStep } from "../describe";
import { render } from "../output";
import { pendingQuestions } from "../questions";
import { readTask, type Task } from "../state";
import { type Ctx, load, resolveTask } from "../task";

export interface WaitOptions {
	sleep?: () => void;
	now?: () => number;
	/** Gives up after this long; 6 hours by default. */
	maxMs?: number;
}

const snapshot = (t: Task) =>
	JSON.stringify([
		t.progress,
		t.feedback ?? null,
		t.history.length,
		pendingQuestions(t).map((q) => q.id),
	]);

/**
 * Waits until the task moves (the developer answered in factory ui, anyone ran
 * approve, feedback or done, or a subagent asked a question), then returns the
 * step to do now, like `factory step`. A question already pending returns at once.
 * Claude runs it in the background at a human step, so it resumes by itself.
 */
export function wait(ctx: Ctx, branch?: string, options: WaitOptions = {}) {
	const interval = Number(process.env.FACTORY_WAIT_INTERVAL_MS) || 2000;
	const sleep = options.sleep ?? (() => Bun.sleepSync(interval));
	const now = options.now ?? Date.now;
	const maxMs = options.maxMs ?? 6 * 60 * 60 * 1000;

	const { task, home } = resolveTask(ctx, branch, { worktrees: false });
	// Asked before the wait began: nothing would wake it up.
	if (pendingQuestions(task).length > 0) return describeStep(load(task, home));
	const before = snapshot(task);
	const start = now();
	while (now() - start < maxMs) {
		sleep();
		const current = readTask(home, task.project, task.branch);
		if (!current) {
			return render(
				{ type: "wait", task: task.branch, outcome: "removed" },
				"# Task removed\n\nThe task no longer exists.",
			);
		}
		if (snapshot(current) !== before) {
			const last = current.history.at(-1);
			return describeStep(load(current, home), {
				...(last ? { last_step: last.step, last_outcome: last.outcome } : {}),
			});
		}
	}
	return render(
		{
			type: "wait",
			task: task.branch,
			step: task.progress.step,
			outcome: "timeout",
		},
		"# Still waiting\n\nThe developer has not answered yet. Ask them in this session, or run `factory wait` again in the background.",
	);
}
