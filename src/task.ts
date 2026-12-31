import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { type Config, loadConfig } from "./config";
import { resolveEffective } from "./defaults";
import { type Process, parseProcess } from "./process";
import { listTasks, readTask, type Task } from "./state";
import { resolveWorkflow, type Workflow } from "./workflow";

/** Where a command runs. */
export interface Ctx {
	cwd: string;
	home: string;
}

export interface Loaded {
	home: string;
	task: Task;
	config: Config;
	workflow: Workflow;
	process: Process;
}

export class TaskError extends Error {
	override name = "TaskError";
}

export function requireConfig(cwd: string): Config {
	const config = loadConfig(cwd);
	if (!config) {
		throw new TaskError(
			`no factory config found from ${cwd}: run factory --init in the main repo`,
		);
	}
	return config;
}

export function loadProcess(workflow: Workflow): Process {
	return parseProcess(readFileSync(workflow.process, "utf8"), workflow.process);
}

const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);

export function isInside(path: string, dir: string): boolean {
	const p = real(path);
	const d = real(dir);
	return p === d || p.startsWith(d + sep);
}

/**
 * Finds the target task: the one whose folder contains `cwd`, else the one on `branch`,
 * else the project's only open task.
 */
export function resolveTask(
	ctx: Ctx,
	branch?: string,
	options: { worktrees?: boolean } = {},
): Loaded {
	const open = listTasks(ctx.home).filter((t) => t.progress.status !== "done");
	let task = branch
		? undefined
		: open.find((t) => isInside(ctx.cwd, t.task_dir));

	if (!task) {
		const config = requireConfig(ctx.cwd);
		const mine = open.filter((t) => t.project === config.project);
		if (branch) {
			task = mine.find((t) => t.branch === branch);
			if (!task) {
				if (readTask(ctx.home, config.project, branch))
					throw new TaskError(
						`the task on branch ${branch} is done: start a new one with factory start`,
					);
				throw new TaskError(`no task on branch ${branch} in ${config.project}`);
			}
		} else if (mine.length === 0) {
			throw new TaskError(
				`no open task in ${config.project}: run factory start`,
			);
		} else if (mine.length > 1) {
			const names = mine.map((t) => t.branch).sort();
			throw new TaskError(
				`several open tasks: ${names.join(", ")}. Use --branch`,
			);
		} else {
			task = mine[0] as Task;
		}
	}
	if (options.worktrees ?? true) assertWorktrees(task);
	return load(task, ctx.home);
}

/** Commands that work in the worktrees need them: says how to bring back the ones removed. */
function assertWorktrees(task: Task): void {
	const missing = task.worktrees.filter((w) => !existsSync(w.path));
	if (missing.length === 0) return;
	throw new TaskError(
		missing
			.map((w) => {
				// `prune` first: a folder deleted by hand is still registered in git.
				const repo = resolve(task.project_root, w.repo);
				return `the worktree of ${task.branch} was removed: ${w.path} is missing. Bring it back with git -C ${repo} worktree prune && git -C ${repo} worktree add ${w.path} ${task.branch}`;
			})
			.join("\n"),
	);
}

export function load(task: Task, home: string): Loaded {
	const config = requireConfig(task.project_root);
	const workflow = task.workflow_ref
		? resolveWorkflow(task.workflow_ref, config.root, home)
		: resolveEffective(config, home);
	return { home, task, config, workflow, process: loadProcess(workflow) };
}
