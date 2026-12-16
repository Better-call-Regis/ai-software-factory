import { describeStep } from "../describe";
import { advance, findStep, resume } from "../process";
import { saveTask } from "../state";
import { type Ctx, resolveTask, TaskError } from "../task";

/** Le développeur valide l'étape humaine, ou décide de continuer une tâche bloquée. */
export function approve(ctx: Ctx, branch?: string): string {
	const loaded = resolveTask(ctx, branch);
	const { task, process, config } = loaded;
	const at = new Date().toISOString();

	if (task.progress.status === "blocked") {
		const saved = saveTask(ctx.home, {
			...task,
			progress: resume(task.progress),
			history: [
				...task.history,
				{ at, step: task.progress.step, outcome: "continue" },
			],
		});
		return describeStep(
			{ ...loaded, task: saved },
			{ last_step: task.progress.step, last_outcome: "continue" },
		);
	}

	const step = findStep(process, task.progress.step);
	if (step.type !== "human")
		throw new TaskError(
			`l'étape ${step.id} n'est pas humaine : rien à valider`,
		);
	const saved = saveTask(ctx.home, {
		...task,
		progress: advance(process, task.progress, "ok", config.max_failed_reviews),
		feedback: null,
		history: [...task.history, { at, step: step.id, outcome: "approve" }],
	});
	return describeStep(
		{ ...loaded, task: saved },
		{ last_step: step.id, last_outcome: "approve" },
	);
}
