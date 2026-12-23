import type { Question, Task } from "./state";

/** Questions still waiting for the developer's answer, oldest first. */
export function pendingQuestions(task: Task): Question[] {
	return (task.questions ?? []).filter((q) => q.answer === undefined);
}

/** Section of `factory step` that hands a subagent's question to the orchestrator. */
export function questionSection(task: Task): string | null {
	const pending = pendingQuestions(task);
	if (pending.length === 0) return null;
	const list = pending
		.map(
			(q) =>
				`- Question ${q.id} (step ${q.step}${q.agent && q.agent !== q.step ? `, ${q.agent}` : ""}): ${q.text}`,
		)
		.join("\n");
	const id = pending.length > 1 ? " --id <n>" : "";
	return `## Question from the subagent\n\nThe subagent running this step waits for the developer:\n\n${list}\n\nAsk the developer, then pass on their answer: \`factory answer "<answer>"${id}\`. The subagent resumes by itself. The developer may also answer in factory ui.`;
}
