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

export const reportExists = existsSync;
