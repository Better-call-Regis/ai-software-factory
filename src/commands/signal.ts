import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { loadConfig } from "../config";
import { listTasks, type Task } from "../state";
import { isInside } from "../task";

/** What Claude is waiting for, written by the Claude Code hooks. */
export interface Signal {
	kind: "question" | "notification" | "stop";
	text: string;
	/** Step of the task when Claude asked: a signal from another step is stale. */
	step: string;
	at: string;
}

const KINDS = ["question", "notification", "stop", "clear"];

export function signalFile(home: string, project: string, branch: string) {
	return join(
		home,
		"signals",
		encodeURIComponent(project),
		`${encodeURIComponent(branch)}.json`,
	);
}

export function readSignal(
	home: string,
	project: string,
	branch: string,
): Signal | null {
	const file = signalFile(home, project, branch);
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8")) as Signal;
	} catch {
		return null;
	}
}

/**
 * Open tasks the Claude session works on: the one whose folder holds `cwd`,
 * else those of the project `cwd` belongs to.
 */
function tasksFor(home: string, cwd: string): Task[] {
	const open = listTasks(home).filter((t) => t.progress.status !== "done");
	const inside = open.find((t) => isInside(cwd, t.task_dir));
	if (inside) return [inside];
	const config = loadConfig(cwd);
	return config ? open.filter((t) => t.project === config.project) : [];
}

function text(kind: Signal["kind"], data: Record<string, unknown>): string {
	if (kind === "question") {
		const questions = (data.tool_input as { questions?: unknown } | undefined)
			?.questions;
		const first = Array.isArray(questions) ? questions[0] : undefined;
		const q = (first as { question?: unknown } | undefined)?.question;
		return typeof q === "string" ? q : "Claude asks you a question.";
	}
	if (kind === "notification" && typeof data.message === "string")
		return data.message;
	return "Claude finished its turn and waits for your reply.";
}

/** Claude Code's reminder that nobody replied since its turn ended: a stop, not a new request. */
const isIdleReminder = (kind: string, data: Record<string, unknown>) =>
	kind === "notification" && data.notification_type === "idle_prompt";

/**
 * Hook entry point: `factory signal question|notification|stop|clear`, with the
 * hook's JSON on stdin. Prints nothing and never throws: a hook must not get in
 * Claude's way. With several open tasks in the project, the most recently
 * updated one gets the signal. The headless subagents of `factory run` send none.
 */
export function signal(
	home: string,
	kind: string,
	input: string,
	env: Record<string, string | undefined> = process.env,
): void {
	try {
		// A subagent of factory run works headless: nobody to call.
		if (env.FACTORY_HEADLESS === "1") return;
		if (!KINDS.includes(kind)) return;
		const data = JSON.parse(input) as Record<string, unknown>;
		if (typeof data.cwd !== "string") return;
		const tasks = tasksFor(home, data.cwd);
		if (kind === "clear") {
			for (const t of tasks)
				rmSync(signalFile(home, t.project, t.branch), { force: true });
			return;
		}
		const task = tasks[0];
		if (!task) return;
		const known = (
			isIdleReminder(kind, data) ? "stop" : kind
		) as Signal["kind"];
		const value: Signal = {
			kind: known,
			text: text(known, data),
			step: task.progress.step,
			at: new Date().toISOString(),
		};
		const file = signalFile(home, task.project, task.branch);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, `${JSON.stringify(value)}\n`);
	} catch {
		// a hook never fails
	}
}
