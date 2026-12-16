import { existsSync, readFileSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { type Config, loadConfig } from "./config";
import { type Preset, resolvePreset } from "./preset";
import { type Process, parseProcess } from "./process";
import { listTasks, type Task } from "./state";

/** Où une commande est lancée. */
export interface Ctx {
	cwd: string;
	home: string;
}

export interface Loaded {
	home: string;
	task: Task;
	config: Config;
	preset: Preset;
	process: Process;
}

export class TaskError extends Error {
	override name = "TaskError";
}

export function requireConfig(cwd: string): Config {
	const config = loadConfig(cwd);
	if (!config) {
		throw new TaskError(
			`aucune config factory trouvée depuis ${cwd} : lancez factory --init dans le repo principal`,
		);
	}
	return config;
}

export function loadProcess(preset: Preset): Process {
	return parseProcess(readFileSync(preset.process, "utf8"), preset.process);
}

const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);

export function isInside(path: string, dir: string): boolean {
	const p = real(path);
	const d = real(dir);
	return p === d || p.startsWith(d + sep);
}

/**
 * Trouve la tâche visée : celle dont le dossier contient `cwd`, sinon celle de `branch`,
 * sinon la seule tâche en cours du projet.
 */
export function resolveTask(ctx: Ctx, branch?: string): Loaded {
	const open = listTasks(ctx.home).filter((t) => t.progress.status !== "done");
	let task = branch
		? undefined
		: open.find((t) => isInside(ctx.cwd, t.task_dir));

	if (!task) {
		const config = requireConfig(ctx.cwd);
		const mine = open.filter((t) => t.project === config.project);
		if (branch) {
			task = mine.find((t) => t.branch === branch);
			if (!task)
				throw new TaskError(
					`aucune tâche sur la branche ${branch} dans ${config.project}`,
				);
		} else if (mine.length === 0) {
			throw new TaskError(
				`aucune tâche en cours dans ${config.project} : lancez factory start`,
			);
		} else if (mine.length > 1) {
			const names = mine.map((t) => t.branch).sort();
			throw new TaskError(
				`plusieurs tâches en cours : ${names.join(", ")}. Précisez --branch`,
			);
		} else {
			task = mine[0] as Task;
		}
	}
	return load(task, ctx.home);
}

export function load(task: Task, home: string): Loaded {
	const config = requireConfig(task.project_root);
	const preset = resolvePreset(config.preset, config.root, home);
	return { home, task, config, preset, process: loadProcess(preset) };
}
