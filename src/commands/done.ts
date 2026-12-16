import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describeStep } from "../describe";
import type { HeaderValue } from "../output";
import { advance, findStep, type Progress } from "../process";
import { runScript } from "../runner";
import { type HistoryEntry, saveTask, type Task } from "../state";
import { type Ctx, type Loaded, resolveTask, TaskError } from "../task";

const MAX_CHAINED_SCRIPTS = 50;

/** Clôt l'étape courante, lance les scripts qui suivent, et renvoie la suite. */
export function done(ctx: Ctx, branch?: string): string {
	const loaded = resolveTask(ctx, branch);
	const { config, process } = loaded;
	let task = loaded.task;
	const history: HistoryEntry[] = [];
	let progress: Progress = task.progress;
	let last: { step: string; outcome: string } | null = null;
	let report: string | null = task.last_report;

	const current = findStep(process, progress.step);
	if (current.type === "human") {
		throw new TaskError(
			`${current.id} est une étape humaine : utilisez factory approve ou factory feedback`,
		);
	}
	if (current.type === "agent") {
		history.push({ at: now(), step: current.id, outcome: "ok" });
		progress = advance(process, progress, "ok", config.max_failed_reviews);
		last = { step: current.id, outcome: "ok" };
		report = null;
	}

	for (let i = 0; progress.status === "active"; i++) {
		const step = findStep(process, progress.step);
		if (step.type === "reviews") {
			if (last === null)
				throw new TaskError(
					"les étapes reviews ne sont pas encore disponibles (J3)",
				);
			break;
		}
		if (step.type !== "script") break;
		if (i >= MAX_CHAINED_SCRIPTS)
			throw new TaskError(
				"trop de scripts enchaînés : vérifiez les on_fail du processus",
			);

		const cwd = (task.worktrees[0] ?? { path: task.task_dir }).path;
		const result = runScript(step.target, cwd, {
			FACTORY_PROJECT: task.project,
			FACTORY_BRANCH: task.branch,
			FACTORY_TASK_DIR: task.task_dir,
			FACTORY_STEP: step.id,
		});
		const outcome = result.ok ? "ok" : "fail";
		const file = writeReport(
			ctx.home,
			loaded,
			task,
			step.id,
			step.target,
			result.code,
			result.output,
		);
		history.push({ at: now(), step: step.id, outcome, detail: file });
		progress = advance(process, progress, outcome, config.max_failed_reviews);
		last = { step: step.id, outcome };
		report = result.ok ? null : file;
	}

	task = saveTask(ctx.home, {
		...task,
		progress,
		last_report: report,
		history: [...task.history, ...history],
	});
	const extra: Record<string, HeaderValue> = last
		? { last_step: last.step, last_outcome: last.outcome }
		: {};
	return describeStep({ ...loaded, task }, extra);
}

function now(): string {
	return new Date().toISOString();
}

/** Rapports en local dans `<home>/reports/<projet>/<branche>/`, ou dans reports_dir. */
function reportsDir(home: string, { config }: Loaded, task: Task): string {
	const parts = task.branch.split("/");
	return config.reports_dir
		? join(config.root, config.reports_dir, ...parts)
		: join(home, "reports", task.project, ...parts);
}

function writeReport(
	home: string,
	loaded: Loaded,
	task: Task,
	stepId: string,
	command: string,
	code: number,
	output: string,
): string {
	const dir = reportsDir(home, loaded, task);
	mkdirSync(dir, { recursive: true });
	const n = existsSync(dir)
		? readdirSync(dir).filter((f) => f.endsWith(".md")).length + 1
		: 1;
	const file = join(dir, `${String(n).padStart(2, "0")}-${stepId}.md`);
	writeFileSync(
		file,
		`# Rapport : ${stepId}\n\nCommande : \`${command}\`\nCode de sortie : ${code}\nDate : ${now()}\n\n\`\`\`\n${output.trimEnd()}\n\`\`\`\n`,
	);
	return file;
}
