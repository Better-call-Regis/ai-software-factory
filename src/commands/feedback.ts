import { describeStep } from "../describe";
import { findStep, goTo, returnTo } from "../process";
import { saveTask } from "../state";
import { type Ctx, resolveTask, TaskError } from "../task";

/**
 * Transmet les retours du développeur à une étape humaine. À une validation, ils repartent
 * à l'étape agent précédente ; là où l'étape liste un goto, l'agent choisit la destination.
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
			`l'étape ${step.id} n'est pas humaine : pas de retours à transmettre`,
		);
	if (text.trim() === "") throw new TaskError("les retours sont vides");

	let progress: ReturnType<typeof returnTo>;
	if (step.goto) {
		if (!target) {
			throw new TaskError(
				`précisez la destination : ${step.goto.map((g) => `--goto ${g}`).join(" ou ")}`,
			);
		}
		progress = goTo(process, task.progress, target);
	} else {
		if (target)
			throw new TaskError(
				"--goto n'est accepté qu'aux étapes qui listent un goto, comme le test humain",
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
