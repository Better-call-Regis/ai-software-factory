import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Config, Permissions } from "./config";

type Env = Record<string, string | undefined>;
type Event = Record<string, unknown>;

/** What a subagent may do: only claude-code reads it, the others have their own mode. */
export interface Access {
	permissions: Permissions;
	/** Folders it works in besides the current one. */
	dirs: string[];
	/** Folders its commands write in without working there: git folders, factory's state. */
	internal?: string[];
	/** Folders it only reads: the workflow's skills. */
	read?: string[];
}

/**
 * A force push rewrites what others may have pulled: no subagent may run one.
 * The leading wildcard also matches `git -C <dir> push`, and a command that a hook
 * rewrote (`rtk git push`) before the check.
 */
const FORCE_PUSH = [
	"*git* push *--force*",
	"*git* push -f*",
	"*git* push * -f*",
	"*git* push * +*",
];

/**
 * How long `claude -p` waits for background work after the last turn, then stops
 * it: 10 minutes by default, too short for an agent at work on a large change.
 * Not 0 (no limit): a forgotten server would hang the step forever.
 */
const BACKGROUND_WAIT = "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS";
const BACKGROUND_WAIT_MS = 60 * 60 * 1000;

/** What `claude -p` prints on stderr when it stops that background work; a command it names may span lines. */
const BACKGROUND_CUT =
	/^Background tasks still running [\s\S]*?stopping them\b.*$/m;

/**
 * A wakeup the subagent plans for itself keeps the headless process alive and
 * idle until it fires: background work already reports by itself when it ends.
 */
const WAKEUPS = ["ScheduleWakeup", "CronCreate"];

/**
 * What factory needs from a coding agent to run a step headless: the command
 * line, and how to read its JSON events (one per line) into a readable log,
 * a final message and a cost.
 */
export interface CodingAgent {
	id: string;
	/** Environment variable that points to another binary. */
	binVar: string;
	bin(env: Env): string;
	/** Arguments that update the coding agent itself. */
	update: string[];
	/** Whether it confines itself: macOS cannot nest a sandbox in another. */
	ownSandbox?: boolean;
	/** Variables to add to its environment. */
	env?(env: Env): Record<string, string>;
	/** The message on its stderr that says it stopped work still running, or null. */
	cut?(stderr: string): string | null;
	/** Command line that runs `prompt` headless in the current folder. */
	command(
		prompt: string,
		model: string | null,
		env: Env,
		access?: Access,
	): string[];
	/** Readable lines for one event; none for the events not worth showing. */
	lines(event: Event): string[];
	/** Final message of the run, when this event carries it. */
	text(event: Event): string | null;
	/** Cost this event adds, in USD; null when the agent reports none. */
	cost(event: Event): number | null;
}

const obj = (v: unknown): Event =>
	typeof v === "object" && v !== null ? (v as Event) : {};
const str = (v: unknown): string | null =>
	typeof v === "string" && v !== "" ? v : null;

/** What a tool call works on, for the readable log. */
function target(input: Event): string {
	return (
		str(input.command) ??
		str(input.file_path) ??
		str(input.path) ??
		str(input.filePath) ??
		str(input.pattern) ??
		str(input.description) ??
		""
	);
}

const tool = (name: string, input: Event) => {
	const what = target(input);
	return what ? `→ ${name}: ${what}` : `→ ${name}`;
};

const CLAUDE: CodingAgent = {
	id: "claude-code",
	binVar: "FACTORY_CLAUDE_BIN",
	bin: (env) => env.FACTORY_CLAUDE_BIN || "claude",
	update: ["update"],
	env: (env) => ({
		[BACKGROUND_WAIT]: env[BACKGROUND_WAIT] || String(BACKGROUND_WAIT_MS),
	}),
	cut: (stderr) => stderr.match(BACKGROUND_CUT)?.[0] ?? null,
	command: (prompt, model, env, access) => [
		CLAUDE.bin(env),
		"-p",
		"--output-format",
		"stream-json",
		"--verbose",
		// Each takes every value up to the next flag: keep a flag after it.
		...(access?.dirs.length
			? ["--add-dir", ...access.dirs, ...(access.read ?? [])]
			: []),
		"--disallowedTools",
		...FORCE_PUSH.map((c) => `Bash(${c})`),
		...WAKEUPS,
		"--permission-mode",
		access?.permissions === "bypass" ? "bypassPermissions" : "auto",
		...(model ? ["--model", model] : []),
		prompt,
	],
	lines(event) {
		if (event.type === "result")
			return str(event.result) ? [event.result as string] : [];
		if (event.type !== "assistant") return [];
		const content = obj(event.message).content;
		if (!Array.isArray(content)) return [];
		return content.flatMap((c: Event) => {
			if (c.type === "text" && str(c.text)) return [c.text as string];
			if (c.type === "tool_use") return [tool(String(c.name), obj(c.input))];
			return [];
		});
	},
	text: (event) => (event.type === "result" ? str(event.result) : null),
	cost: (event) =>
		event.type === "result" && typeof event.total_cost_usd === "number"
			? event.total_cost_usd
			: null,
};

/** opencode is often installed in ~/.opencode/bin, outside the PATH. */
function opencodeBin(env: Env): string {
	if (env.FACTORY_OPENCODE_BIN) return env.FACTORY_OPENCODE_BIN;
	if (Bun.which("opencode")) return "opencode";
	const local = join(homedir(), ".opencode/bin/opencode");
	return existsSync(local) ? local : "opencode";
}

/** The developer's inline opencode config, if any, with the force push denied: the last rule wins. */
function opencodeConfig(own: string | undefined): string {
	let config: Event = {};
	try {
		config = obj(JSON.parse(own || "{}"));
	} catch {
		throw new CodingAgentError("OPENCODE_CONFIG_CONTENT is not valid JSON");
	}
	const rules = Array.isArray(config.permissions) ? config.permissions : [];
	const denied = FORCE_PUSH.map((resource) => ({
		action: "shell",
		resource,
		effect: "deny",
	}));
	return JSON.stringify({ ...config, permissions: [...rules, ...denied] });
}

const OPENCODE: CodingAgent = {
	id: "opencode",
	binVar: "FACTORY_OPENCODE_BIN",
	bin: opencodeBin,
	update: ["upgrade"],
	env: (env) => ({
		OPENCODE_CONFIG_CONTENT: opencodeConfig(env.OPENCODE_CONFIG_CONTENT),
	}),
	command: (prompt, model, env) => [
		opencodeBin(env),
		"run",
		"--format",
		"json",
		"--auto",
		// The background service runs outside the sandbox, without our config.
		"--standalone",
		...(model ? ["-m", model] : []),
		prompt,
	],
	lines(event) {
		const part = obj(event.part);
		if (event.type === "text" && str(part.text)) return [part.text as string];
		if (event.type === "tool_use")
			return [tool(String(part.tool), obj(obj(part.state).input))];
		return [];
	},
	text: (event) => (event.type === "text" ? str(obj(event.part).text) : null),
	cost(event) {
		const cost = obj(event.part).cost;
		return event.type === "step_finish" && typeof cost === "number"
			? cost
			: null;
	},
};

const CODEX: CodingAgent = {
	id: "codex",
	binVar: "FACTORY_CODEX_BIN",
	bin: (env) => env.FACTORY_CODEX_BIN || "codex",
	update: ["update"],
	ownSandbox: true,
	command: (prompt, model, env, access) => [
		CODEX.bin(env),
		"exec",
		"--json",
		"--sandbox",
		"workspace-write",
		...[...(access?.dirs ?? []), ...(access?.internal ?? [])].flatMap((d) => [
			"--add-dir",
			d,
		]),
		...(model ? ["-m", model] : []),
		prompt,
	],
	lines(event) {
		if (event.type !== "item.completed") return [];
		const item = obj(event.item);
		if (item.type === "agent_message" && str(item.text))
			return [item.text as string];
		if (item.type === "command_execution") return [tool("shell", item)];
		if (item.type === "file_change") return [tool("edit", item)];
		return [];
	},
	text(event) {
		const item = obj(event.item);
		return event.type === "item.completed" && item.type === "agent_message"
			? str(item.text)
			: null;
	},
	cost: () => null,
};

export const CODING_AGENTS: Record<string, CodingAgent> = {
	"claude-code": CLAUDE,
	codex: CODEX,
	opencode: OPENCODE,
};

export class CodingAgentError extends Error {
	override name = "CodingAgentError";
}

/** The adapter of a coding agent; `where` names the file that asked for it. */
export function codingAgent(id: string, where?: string): CodingAgent {
	const agent = CODING_AGENTS[id];
	if (!agent) {
		const known = Object.keys(CODING_AGENTS).join(", ");
		throw new CodingAgentError(
			`${where ? `${where}: ` : ""}unknown coding agent: ${id} (${known})`,
		);
	}
	return agent;
}

function events(raw: string): (Event | string)[] {
	return raw
		.split("\n")
		.filter((l) => l.trim() !== "")
		.map((l) => {
			try {
				const e = JSON.parse(l);
				return typeof e === "object" && e !== null ? (e as Event) : l;
			} catch {
				return l;
			}
		});
}

/** The raw log of a run as readable lines. A line that is not JSON stays as it is. */
export function readableLog(agent: CodingAgent, raw: string): string[] {
	const out: string[] = [];
	let last: string | null = null;
	for (const e of events(raw)) {
		for (const line of typeof e === "string" ? [e] : agent.lines(e)) {
			// Claude repeats its last message in the result event.
			if (line === last) continue;
			out.push(line);
			last = line;
		}
	}
	return out;
}

/** Final message and cost of a run, from its raw log. */
export function runResult(
	agent: CodingAgent,
	raw: string,
): { text: string; cost: number | null } {
	let text = "";
	let cost: number | null = null;
	for (const e of events(raw)) {
		if (typeof e === "string") continue;
		text = agent.text(e) ?? text;
		const c = agent.cost(e);
		if (c !== null) cost = Math.round(((cost ?? 0) + c) * 1e6) / 1e6;
	}
	return { text, cost };
}

/** Coding agent and model of a workflow agent, after the project's run section. */
export function chooseAgent(
	config: Config,
	name: string,
	meta: Record<string, unknown>,
	file: string,
): { agent: CodingAgent; model: string | null } {
	const own = config.run.agents[name] ?? {};
	const fileAgent =
		typeof meta.coding_agent === "string" ? meta.coding_agent : "claude-code";
	const fileModel = typeof meta.model === "string" ? meta.model : null;
	const id = own.coding_agent ?? config.run.coding_agent ?? fileAgent;
	const fromConfig = id !== fileAgent || own.coding_agent !== undefined;
	const model =
		own.model ??
		(own.coding_agent !== undefined
			? null
			: (config.run.model ?? (fromConfig ? null : fileModel)));
	return {
		agent: codingAgent(id, fromConfig ? config.file : file),
		model,
	};
}
