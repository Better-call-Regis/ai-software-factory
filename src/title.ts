export const MAX_TITLE = 80;
const SHORT = 60;

/** Checks the title the agent chose and returns it trimmed. */
export function checkTitle(title: string): string {
	const t = title.trim();
	if (t === "") throw new Error("the title is empty");
	if (/\n/.test(t)) throw new Error("the title must fit on one line");
	if (t.length > MAX_TITLE) {
		throw new Error(
			`the title is too long: ${t.length} characters, ${MAX_TITLE} at most`,
		);
	}
	return t;
}

/** Title cut from the request, for tasks started without one. */
export function shortTitle(request: string): string {
	const line = request.trim().split("\n")[0]?.trim() ?? "";
	if (line.length <= SHORT) return line;
	const cut = line.slice(0, SHORT - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > SHORT / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Title to show for a task: the one chosen at start, or one cut from the request. */
export function taskTitle(task: { request: string; title?: string }): string {
	return task.title ?? shortTitle(task.request);
}
