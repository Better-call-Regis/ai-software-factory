import { render } from "../output";
import { pendingQuestions } from "../questions";
import { type Question, readTask, updateTask } from "../state";
import { type Ctx, resolveTask, TaskError } from "../task";

export interface AskOptions {
	sleep?: () => void;
	now?: () => number;
	/**
	 * Gives up after this long: 90 seconds by default (FACTORY_ASK_TIMEOUT_MS),
	 * under the 2 minutes coding agents give a shell command. The subagent then
	 * asks again, and the question stays pending.
	 */
	maxMs?: number;
}

/**
 * A subagent asks the developer a question: the question goes into the task's
 * state, and the command waits until `factory answer` (or factory ui) records the
 * answer, then prints it. Asking the same pending question again reuses it.
 */
export function ask(
	ctx: Ctx,
	text: string,
	branch?: string,
	options: AskOptions = {},
): string {
	const question = text.trim();
	if (!question)
		throw new TaskError('give the question: factory ask "<question>"');
	const interval = Number(process.env.FACTORY_WAIT_INTERVAL_MS) || 2000;
	const sleep = options.sleep ?? (() => Bun.sleepSync(interval));
	const now = options.now ?? Date.now;
	const maxMs =
		options.maxMs ?? (Number(process.env.FACTORY_ASK_TIMEOUT_MS) || 90 * 1000);

	const { task, home } = resolveTask(ctx, branch);
	let id = 0;
	updateTask(home, task.project, task.branch, (t) => {
		const same = pendingQuestions(t).find((q) => q.text === question);
		if (same) {
			id = same.id;
			return {};
		}
		const questions = t.questions ?? [];
		id = Math.max(0, ...questions.map((q) => q.id)) + 1;
		const added: Question = {
			id,
			step: t.progress.step,
			text: question,
			asked_at: new Date().toISOString(),
		};
		return { questions: [...questions, added] };
	});

	const start = now();
	for (;;) {
		const current = readTask(home, task.project, task.branch);
		const found = current?.questions?.find((q) => q.id === id);
		if (found?.answer !== undefined) {
			return render(
				{
					type: "answer",
					task: task.branch,
					question: id,
					outcome: "answered",
				},
				`# Answer from the developer\n\n${found.answer}`,
			);
		}
		if (now() - start >= maxMs) break;
		sleep();
	}
	return render(
		{ type: "answer", task: task.branch, question: id, outcome: "timeout" },
		`# No answer yet\n\nThe developer has not answered yet. Run the same \`factory ask\` command again right away: the question stays pending, and asking again does not ask it twice.`,
	);
}
