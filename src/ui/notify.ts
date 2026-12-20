import type { TaskSummary } from "./data";

/** A desktop notification: a task that has just started waiting for the developer. */
export interface Note {
	project: string;
	branch: string;
	title: string;
	body: string;
}

/** What each open task waited for at the last look, by "project\tbranch". */
export type Snapshot = Record<string, string>;

const NEEDS_YOU = new Set(["human", "claude", "blocked", "question"]);

/** What the developer is waited for: the step, and when Claude asked, so a new question counts again. */
function state(t: TaskSummary): string {
	return [t.waiting, t.step, t.claude?.at ?? "", t.question?.id ?? ""].join(
		"|",
	);
}

function body(t: TaskSummary): string {
	const where = `${t.project} / ${t.branch}`;
	if (t.waiting === "blocked")
		return `${t.failed_reviews} failed reviews in a row: continue or stop · ${where}`;
	if (t.waiting === "question" && t.question)
		return `The subagent asks: ${t.question.text} · ${where}`;
	if (t.waiting === "claude" && t.claude) {
		const what =
			t.claude.kind === "question"
				? `Claude asks: ${t.claude.text}`
				: t.claude.text;
		return `${what} · ${where}`;
	}
	return `${t.step} waits for you · ${where}`;
}

/**
 * Tasks that started waiting for the developer since the last look. The first
 * look (no snapshot yet) notifies nothing: it would repeat what is already on
 * screen when the app opens.
 */
export function notifications(
	before: Snapshot | null,
	tasks: TaskSummary[],
): { notes: Note[]; snapshot: Snapshot } {
	const snapshot: Snapshot = {};
	const notes: Note[] = [];
	for (const t of tasks) {
		const key = `${t.project}\t${t.branch}`;
		snapshot[key] = state(t);
		if (!before || !NEEDS_YOU.has(t.waiting)) continue;
		if (before[key] === snapshot[key]) continue;
		notes.push({
			project: t.project,
			branch: t.branch,
			title: t.title,
			body: body(t),
		});
	}
	return { notes, snapshot };
}
