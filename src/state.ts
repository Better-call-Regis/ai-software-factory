import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Progress } from "./process";

export interface HistoryEntry {
	at: string;
	step: string;
	outcome: string;
	detail?: string;
}

export interface Worktree {
	/** Chemin du repo dans la config (repos[].path). */
	repo: string;
	path: string;
}

export interface Feedback {
	/** Étape humaine où le développeur a fait ses retours. */
	step: string;
	text: string;
	at: string;
}

export interface Task {
	version: 1;
	project: string;
	project_root: string;
	branch: string;
	request: string;
	preset: string;
	progress: Progress;
	/** Dossier de tâche : un worktree par repo de la stack. */
	task_dir: string;
	worktrees: Worktree[];
	/** Rapport du dernier échec, à corriger par l'étape suivante. */
	last_report: string | null;
	/** Retours du développeur, affichés jusqu'à la fin de l'étape qui les traite. */
	feedback?: Feedback | null;
	/** Adresses des PR ouvertes par l'agent à l'étape pr. */
	prs?: string[];
	history: HistoryEntry[];
	created_at: string;
	updated_at: string;
}

export type NewTask = Omit<
	Task,
	"version" | "history" | "created_at" | "updated_at"
>;

export class StateError extends Error {
	override name = "StateError";
}

export function factoryHome(
	env: Record<string, string | undefined> = process.env,
): string {
	return env.FACTORY_HOME || join(homedir(), ".factory");
}

export function taskFile(
	home: string,
	project: string,
	branch: string,
): string {
	return join(
		home,
		"tasks",
		encodeURIComponent(project),
		`${encodeURIComponent(branch)}.json`,
	);
}

export function createTask(
	home: string,
	input: NewTask,
	now = new Date(),
): Task {
	const file = taskFile(home, input.project, input.branch);
	if (existsSync(file)) {
		throw new StateError(
			`une tâche existe déjà sur la branche ${input.branch} du projet ${input.project}`,
		);
	}
	const at = now.toISOString();
	const task: Task = {
		version: 1,
		...input,
		history: [],
		created_at: at,
		updated_at: at,
	};
	write(file, task);
	return task;
}

export function deleteTask(
	home: string,
	project: string,
	branch: string,
): void {
	rmSync(taskFile(home, project, branch), { force: true });
}

export function saveTask(home: string, task: Task, now = new Date()): Task {
	const saved = { ...task, updated_at: now.toISOString() };
	write(taskFile(home, task.project, task.branch), saved);
	return saved;
}

export function readTask(
	home: string,
	project: string,
	branch: string,
): Task | null {
	const file = taskFile(home, project, branch);
	return existsSync(file) ? read(file) : null;
}

/** Tâches connues, les plus récemment modifiées d'abord. */
export function listTasks(home: string, project?: string): Task[] {
	const root = join(home, "tasks");
	if (!existsSync(root)) return [];
	const projects = project ? [encodeURIComponent(project)] : readdirSync(root);
	const tasks: Task[] = [];
	for (const dir of projects) {
		const projectDir = join(root, dir);
		if (!existsSync(projectDir)) continue;
		for (const file of readdirSync(projectDir)) {
			if (file.endsWith(".json")) tasks.push(read(join(projectDir, file)));
		}
	}
	return tasks.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

function read(file: string): Task {
	try {
		return JSON.parse(readFileSync(file, "utf8")) as Task;
	} catch (e) {
		throw new StateError(
			`fichier d'état illisible : ${file} (${(e as Error).message})`,
		);
	}
}

/** Écriture atomique : fichier temporaire puis renommage. */
function write(file: string, task: Task): void {
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(task, null, 2)}\n`);
	renameSync(tmp, file);
}
