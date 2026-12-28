import { render } from "../output";
import { pendingQuestions } from "../questions";
import { updateTask } from "../state";
import { type Ctx, resolveTask, TaskError } from "../task";

/** Records the developer's answer to a subagent's question: the oldest pending one, or the one given by id. */
export function answer(
	ctx: Ctx,
	text: string,
	id?: number,
	branch?: string,
): string {
	const reply = text.trim();
	if (!reply) throw new TaskError('give the answer: factory answer "<answer>"');
	const { task, home } = resolveTask(ctx, branch, { worktrees: false });
	const pending = pendingQuestions(task);
	const target =
		id === undefined ? pending[0] : pending.find((q) => q.id === id);
	if (!target) {
		throw new TaskError(
			id === undefined
				? `no pending question on ${task.branch}`
				: `no pending question ${id} on ${task.branch}`,
		);
	}
	const at = new Date().toISOString();
	updateTask(home, task.project, task.branch, (t) => ({
		questions: (t.questions ?? []).map((q) =>
			q.id === target.id ? { ...q, answer: reply, answered_at: at } : q,
		),
	}));
	return render(
		{
			type: "answer",
			task: task.branch,
			question: target.id,
			outcome: "recorded",
		},
		`# Answer recorded\n\nQuestion ${target.id}: ${target.text}\n\nAnswer: ${reply}\n\nThe subagent gets it and resumes by itself.`,
	);
}
