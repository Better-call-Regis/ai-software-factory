import { describeStep } from "../describe";
import { deliverFeedback, isDue } from "../feedback-queue";
import { render } from "../output";
import { findStep, goTo, resume, returnTo } from "../process";
import { type Task, updateTask } from "../state";
import { type Ctx, type Loaded, resolveTask, TaskError } from "../task";
import { runAlive } from "./log";

/**
 * Passes the developer's feedback on. At a validation, it goes back to the previous
 * agent step. Where the human step lists a goto, the agent picks the destination:
 * without --goto (feedback from factory ui), the feedback is kept and the task stays
 * at the step until the agent runs feedback again with --goto.
 *
 * At any other step, a subagent may be at work: the feedback is queued for the agent
 * step named by --goto, and handed over once the current step ends (`deliverFeedback`).
 */
export function feedback(
	ctx: Ctx,
	text: string,
	target?: string,
	branch?: string,
): string {
	const loaded = resolveTask(ctx, branch);
	const said = text.trim();
	if (said === "") throw new TaskError("the feedback is empty");

	let from = "";
	let queued = false;
	// Read again under the lock: `factory run` may have closed the step just now.
	const task = updateTask(
		ctx.home,
		loaded.task.project,
		loaded.task.branch,
		(t) => {
			from = t.progress.step;
			const next =
				findStep(loaded.process, from).type === "human"
					? atHumanStep(loaded, t, said, target)
					: atOtherStep(loaded, t, said, target);
			queued = next.history.length === t.history.length;
			return next;
		},
	);
	if (queued) return queuedReport(task, target as string);
	return describeStep(
		{ ...loaded, task },
		{ last_step: from, last_outcome: "feedback" },
	);
}

function atHumanStep(
	loaded: Loaded,
	task: Task,
	text: string,
	target?: string,
): Task {
	const { process } = loaded;
	const step = findStep(process, task.progress.step);
	let progress: ReturnType<typeof returnTo>;
	if (step.goto) {
		progress = target ? goTo(process, task.progress, target) : task.progress;
	} else {
		if (target)
			throw new TaskError(
				"--goto is only accepted at steps that list a goto, such as the human test",
			);
		progress = returnTo(process, task.progress);
	}
	const at = new Date().toISOString();
	return {
		...task,
		progress,
		feedback: { step: step.id, text, at },
		history: [
			...task.history,
			{ at, step: step.id, outcome: "feedback", detail: text },
		],
	};
}

function atOtherStep(
	loaded: Loaded,
	task: Task,
	text: string,
	target?: string,
): Task {
	const { process } = loaded;
	const { step } = task.progress;
	if (task.progress.status === "done")
		throw new TaskError(`the task on branch ${task.branch} is done`);
	const agents = process.steps
		.filter((s) => s.type === "agent")
		.map((s) => s.id);
	if (!target)
		throw new TaskError(
			`step ${step} is not a human step: add --goto <step> to say which step must act on the feedback, among ${agents.join(", ")}`,
		);
	if (!agents.includes(target))
		throw new TaskError(
			`from ${step}: goto can target ${agents.join(", ")}, not ${target}`,
		);

	const at = new Date().toISOString();
	const entry = { step, text, at, goto: target };
	const next: Task = {
		...task,
		// No history entry yet: `factory run` takes one for a closed step.
		queued_feedback: [...(task.queued_feedback ?? []), entry],
	};
	// Nothing runs on a blocked task: feedback it can act on now is the developer's decision to go on.
	if (task.progress.status !== "blocked" || !isDue(process, task, entry))
		return next;
	return deliverFeedback(loaded, { ...next, progress: resume(task.progress) });
}

function queuedReport(task: Task, target: string): string {
	const { step, status } = task.progress;
	const then =
		status === "blocked"
			? "The task stays blocked: ask the developer whether to continue, then run `factory approve`."
			: runAlive(task.run)
				? "`factory run` is at work and hands it over by itself: do not start another one."
				: "No `factory run` is at work. Start `factory run` in the background: it hands the feedback over first. If you are carrying out the step yourself, finish it and run `factory done`.";
	return render(
		{
			type: "feedback",
			task: task.branch,
			step,
			status,
			goto: target,
			outcome: "queued",
		},
		`# Feedback kept\n\nStep ${target} gets it as soon as the work in progress at step ${step} ends, or when the task reaches ${target} if it comes later. It does not count as a failed review.\n\n${then}\n\n## Waiting for ${target}\n\n${(
			task.queued_feedback ?? []
		)
			.filter((f) => f.goto === target)
			.map((f) => f.text)
			.join("\n\n")}`,
	);
}
