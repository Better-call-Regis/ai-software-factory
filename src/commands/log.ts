import { existsSync, readFileSync, statSync } from "node:fs";
import { codingAgent, readableLog } from "../coding-agents";
import { render } from "../output";
import { questionSection } from "../questions";
import type { AgentRun, Run, Task } from "../state";
import { type Ctx, resolveTask } from "../task";

function processExists(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Whether the `factory run` that started this subagent still waits for it. */
export function isRunning(r: AgentRun): boolean {
	return !r.ended_at && processExists(r.pid);
}

/** When a process started, in ms, to the second; null when `ps` cannot tell. */
function processStart(pid: number): number | null {
	try {
		const ps = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], {
			env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
			stderr: "ignore",
		});
		const at = Date.parse(
			`${ps.stdout.toString().trim().replace(/\s+/g, " ")} UTC`,
		);
		return Number.isNaN(at) ? null : at;
	} catch {
		return null;
	}
}

/** `ps` rounds to the second. */
const START_MARGIN = 2_000;

/**
 * Whether the task's `factory run` is still at work. After a crash the system may
 * give its pid to another process, which then started later than the run did.
 */
export function runAlive(run: Run | undefined): boolean {
	if (!run || !processExists(run.pid)) return false;
	const start = processStart(run.pid);
	return start === null || start <= Date.parse(run.started_at) + START_MARGIN;
}

/** Latest subagent of the task, with its log as readable lines (the last `lines`). */
export function latestRun(
	task: Task,
	lines = 40,
): { run: AgentRun; running: boolean; lines: string[] } | null {
	const r = task.agent_runs?.at(-1);
	if (!r) return null;
	const raw = existsSync(r.log) ? readFileSync(r.log, "utf8") : "";
	let readable: string[];
	try {
		readable = readableLog(codingAgent(r.coding_agent), raw);
	} catch {
		readable = raw.split("\n");
	}
	return { run: r, running: isRunning(r), lines: readable.slice(-lines) };
}

/** Minutes since the subagent last wrote to its log: a long command, or a stall. */
export function silentMinutes(r: AgentRun): number {
	const last = existsSync(r.log)
		? statSync(r.log).mtimeMs
		: Date.parse(r.started_at);
	return Math.max(0, Math.floor((Date.now() - last) / 60_000));
}

/** `factory log`: where the subagent stands, for the orchestrator to tell the developer. */
export function log(ctx: Ctx, branch?: string, lines = 40): string {
	const { task } = resolveTask(ctx, branch);
	const question = questionSection(task);
	const pending: Record<string, string> = question
		? { question: "pending" }
		: {};
	const intro = question ? `${question}\n\n` : "";
	const latest = latestRun(task, lines);
	if (!latest) {
		return render(
			{ type: "log", task: task.branch, ...pending },
			`${intro}# No subagent ran yet\n\nStart one with \`factory run\`.`,
		);
	}
	const { run: r, running } = latest;
	return render(
		{
			type: "log",
			task: task.branch,
			step: r.step,
			agent: r.agent,
			coding_agent: r.coding_agent,
			model: r.model,
			running,
			...(running ? { silent_for: `${silentMinutes(r)} min` } : {}),
			...pending,
			log: r.log,
		},
		`${intro}# Subagent ${r.agent} (${r.coding_agent}) ${running ? "at work" : "finished"}\n\nLast ${latest.lines.length} lines of its log:\n\n\`\`\`\n${latest.lines.join("\n")}\n\`\`\``,
	);
}
