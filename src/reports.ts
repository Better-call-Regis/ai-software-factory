import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config";
import type { Task } from "./state";

/** Reports go locally to `<home>/reports/<project>/<branch>/`, or to reports_dir. */
export function reportsDir(home: string, config: Config, task: Task): string {
	const parts = task.branch.split("/");
	return config.reports_dir
		? join(config.root, config.reports_dir, ...parts)
		: join(home, "reports", task.project, ...parts);
}

/** Where the agent writes an agent review's report, before `factory done`. */
export function pendingReviewFile(
	home: string,
	config: Config,
	task: Task,
	id: string,
): string {
	return join(reportsDir(home, config, task), `review-${id}.md`);
}

/** Whether a file of the reports folder is one `pendingReviewFile` names. */
export function isPendingReview(name: string): boolean {
	return /^review-.*\.md$/.test(name);
}

/** Writes the next numbered report: `01-control.md`, `02-reviews.md`… */
export function writeReport(
	dir: string,
	name: string,
	content: string,
): string {
	mkdirSync(dir, { recursive: true });
	const n = readdirSync(dir).filter((f) => /^\d+-.*\.md$/.test(f)).length + 1;
	const file = join(dir, `${String(n).padStart(2, "0")}-${name}.md`);
	writeFileSync(file, content.endsWith("\n") ? content : `${content}\n`);
	return file;
}

export function scriptSection(
	command: string,
	code: number,
	output: string,
): string {
	return `Command: \`${command}\`\nExit code: ${code}\n\n\`\`\`\n${output.trimEnd()}\n\`\`\``;
}

/** Shortens a report for an agent: each script's output keeps its last `max` lines, everything else stays whole. */
export function cutScriptOutputs(report: string, max: number): string {
	const lines = report.split("\n");
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		out.push(lines[i] as string);
		// The opening fence scriptSection writes.
		const opens =
			lines[i] === "```" &&
			lines[i - 1] === "" &&
			/^Exit code: -?\d+$/.test(lines[i - 2] ?? "") &&
			lines[i - 3]?.startsWith("Command: `");
		if (!opens) continue;
		// The output may hold fences: the last one before the next section closes it.
		const next = lines.findIndex(
			(l, j) =>
				j > i &&
				l.startsWith("## ") &&
				lines[j + 1] === "" &&
				lines[j + 2]?.startsWith("Command: `"),
		);
		const close = lines.lastIndexOf("```", next === -1 ? lines.length : next);
		if (close <= i) continue;
		const output = lines.slice(i + 1, close);
		if (output.length > max)
			out.push(`(last ${max} of ${output.length} lines)`);
		out.push(...output.slice(-max), "```");
		i = close;
	}
	return out.join("\n");
}

export const reportExists = existsSync;
