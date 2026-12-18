import { describeStep } from "../describe";
import { findStep, goTo, returnTo } from "../process";
import { saveTask } from "../state";
import { type Ctx, resolveTask, TaskError } from "../task";

/**
 * Passes the developer's feedback on at a human step. At a validation, it goes back
 * to the previous agent step. Where the step lists a goto, the agent picks the
 * destination: without --goto (feedback from factory ui), the feedback is kept and
 * the task stays at the step until the agent runs feedback again with --goto.
 */
export function feedback(
	ctx: Ctx,
	text: string,
	target?: string,
	branch?: string,
): string {
	const loaded = resolveTask(ctx, branch);
	const { task, process } = loaded;
	const step = findStep(process, task.progress.step);
	if (step.type !== "human")
		throw new TaskError(
			`step ${step.id} is not a human step: no feedback to pass on`,
		);
	if (text.trim() === "") throw new TaskError("the feedback is empty");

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
	const saved = saveTask(ctx.home, {
		...task,
		progress,
		feedback: { step: step.id, text: text.trim(), at },
		history: [
			...task.history,
			{ at, step: step.id, outcome: "feedback", detail: text.trim() },
		],
	});
	return describeStep(
		{ ...loaded, task: saved },
		{ last_step: step.id, last_outcome: "feedback" },
	);
}
