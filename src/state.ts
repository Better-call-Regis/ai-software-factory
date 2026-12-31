import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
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
	/** Repo path in the config (repos[].path). */
	repo: string;
	path: string;
}

export interface Feedback {
	/** Human step where the developer gave the feedback. */
	step: string;
	text: string;
	at: string;
}

/** Feedback given while a step was running, kept for the agent step that must act on it. */
export interface QueuedFeedback extends Feedback {
	goto: string;
}

/** A question a subagent asked with `factory ask`, and the developer's answer. */
export interface Question {
	id: number;
	/** Step the task was at when the subagent asked. */
	step: string;
	/** Workflow agent or review that asked; absent on older tasks. */
	agent?: string;
	text: string;
	asked_at: string;
	answer?: string;
	answered_at?: string;
	/** When `factory ask` handed the answer to the subagent; absent on older tasks. */
	delivered_at?: string;
}

/** A subagent run by `factory run`: one per agent step or agent review. */
export interface AgentRun {
	step: string;
	/** Workflow agent or review that ran. */
	agent: string;
	coding_agent: string;
	model: string | null;
	/** Raw output of the coding agent, one JSON event per line. */
	log: string;
	/** Process of the `factory run` that waits for the subagent. */
	pid: number;
	started_at: string;
	ended_at?: string;
	exit_code?: number;
	/** Why the run counts as failed whatever its exit code: its background work was cut. */
	failure?: string;
	/** API cost the coding agent reported, when it reports one. */
	cost?: number | null;
}

/** The `factory run` at work on a task. One that crashed leaves it behind: check it with `runAlive`. */
export interface Run {
	pid: number;
	started_at: string;
}

export interface Task {
	version: 1;
	project: string;
	project_root: string;
	branch: string;
	request: string;
	/** Short title chosen by the agent at start; absent on older tasks. */
	title?: string;
	/** Name of the workflow the task started with. */
	workflow: string;
	/**
	 * Workflow of the task, recorded by `factory start` whatever chose it (the command,
	 * the project default, the machine default, or `default`): the task keeps it to the
	 * end. Absent on tasks started before: they follow the project's effective workflow.
	 */
	workflow_ref?: string;
	progress: Progress;
	/** Task folder: one worktree per repo of the stack. */
	task_dir: string;
	worktrees: Worktree[];
	/** Report of the last failure, for the next step to fix. */
	last_report: string | null;
	/** Developer feedback, shown until the step that handles it is done. */
	feedback?: Feedback | null;
	/** Feedback given outside a human step, not handed over yet. */
	queued_feedback?: QueuedFeedback[];
	/** URLs of the PRs the agent opened at the pr step. */
	prs?: string[];
	/** Questions asked by the subagents with `factory ask`. */
	questions?: Question[];
	/** Subagents started by `factory run`, oldest first. */
	agent_runs?: AgentRun[];
	/** Set while `factory run` works on the task, scripts and reviews included. */
	run?: Run;
	/** When `factory clean` removed the task's worktrees. */
	worktrees_removed_at?: string;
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
			`a task already exists on branch ${input.branch} of project ${input.project}`,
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
	const file = taskFile(home, project, branch);
	if (!existsSync(file)) return;
	// Under the lock: an update in progress would write the file again.
	locked(file, () => rmSync(file, { force: true }));
}

export function saveTask(home: string, task: Task, now = new Date()): Task {
	const saved = { ...task, updated_at: now.toISOString() };
	write(taskFile(home, task.project, task.branch), saved);
	return saved;
}

/** An update takes milliseconds: a lock this old was left by a process that crashed. */
const STALE_LOCK_MS = 5_000;

/** Runs `write` while no other process updates the same state file. */
function locked<T>(file: string, write: () => T): T {
	const lock = `${file}.lock`;
	for (;;) {
		try {
			closeSync(openSync(lock, "wx"));
			break;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
		}
		const since = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
		if (since !== undefined && Date.now() - since > STALE_LOCK_MS)
			rmSync(lock, { force: true });
		else Bun.sleepSync(5);
	}
	try {
		return write();
	} finally {
		rmSync(lock, { force: true });
	}
}

/**
 * Re-reads the task and saves it with `patch` applied, one process at a time: for
 * writers that run alongside others, like subagents that ask questions together.
 */
export function updateTask(
	home: string,
	project: string,
	branch: string,
	patch: (task: Task) => Partial<Task>,
): Task {
	const missing = () =>
		new StateError(`no task on branch ${branch} of project ${project}`);
	const file = taskFile(home, project, branch);
	if (!existsSync(file)) throw missing();
	return locked(file, () => {
		const task = readTask(home, project, branch);
		if (!task) throw missing();
		return saveTask(home, { ...task, ...patch(task) });
	});
}

export function readTask(
	home: string,
	project: string,
	branch: string,
): Task | null {
	const file = taskFile(home, project, branch);
	return existsSync(file) ? read(file) : null;
}

/** Known tasks, most recently updated first. */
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
			`unreadable state file: ${file} (${(e as Error).message})`,
		);
	}
}

/** Atomic write: temporary file, then rename. */
function write(file: string, task: Task): void {
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(task, null, 2)}\n`);
	renameSync(tmp, file);
}
