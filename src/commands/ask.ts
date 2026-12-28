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
	/** Who asks: the workflow agent or review (FACTORY_AGENT, set by `factory run`). */
	agent?: string;
}

/**
 * A subagent asks the developer a question: the question goes into the task's
 * state, and the command waits until `factory answer` (or factory ui) records the
 * answer, then prints it. Asking the same question again reuses it while it is
 * pending, or while its answer has not reached the subagent: the developer may
 * answer between two calls. Two subagents that ask the same thing each get their
 * own question. Once delivered, the same text is a new question.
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

	const agent = options.agent ?? process.env.FACTORY_AGENT;

	const { task, home } = resolveTask(ctx, branch, { worktrees: false });
	let id = 0;
	updateTask(home, task.project, task.branch, (t) => {
		const same =
			pendingQuestions(t).find(
				(q) => q.text === question && q.agent === agent,
			) ??
			t.questions?.findLast(
				(q) =>
					q.text === question &&
					q.agent === agent &&
					q.step === t.progress.step &&
					q.delivered_at === undefined,
			);
		if (same) {
			id = same.id;
			return {};
		}
		const questions = t.questions ?? [];
		id = Math.max(0, ...questions.map((q) => q.id)) + 1;
		const added: Question = {
			id,
			step: t.progress.step,
			...(agent ? { agent } : {}),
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
			const at = new Date().toISOString();
			updateTask(home, task.project, task.branch, (t) => ({
				questions: t.questions?.map((q) =>
					q.id === id ? { ...q, delivered_at: at } : q,
				),
			}));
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
		`# No answer yet\n\nThe developer has not answered yet. Run the same \`factory ask\` command again right away: the question stays pending, asking again does not ask it twice, and an answer given in the meantime is handed to you then.`,
	);
}
