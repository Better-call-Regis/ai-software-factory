import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CODING_AGENTS } from "./coding-agents";

type Env = Record<string, string | undefined>;

/** Whether a coding agent runs this command: it then talks to the developer itself. */
export function insideAgent(env: Env = process.env): boolean {
	return (
		env.CLAUDECODE === "1" ||
		env.OPENCODE === "1" ||
		Boolean(env.CODEX_THREAD_ID || env.CODEX_SANDBOX)
	);
}

/**
 * Whether the developer's Codex session runs this command in its sandbox, where
 * factory can neither write its state nor start other agents. A Codex subagent
 * of factory run may write what it needs.
 */
export function inCodexSandbox(env: Env = process.env): boolean {
	return Boolean(env.CODEX_SANDBOX) && !env.FACTORY_HEADLESS;
}

/** The coding agents that can open a session, in order of preference, and how each takes its first prompt. */
const SESSIONS: { id: string; bin: string; args: (p: string) => string[] }[] = [
	{ id: "claude-code", bin: "claude", args: (p) => [p] },
	{ id: "opencode", bin: "opencode", args: (p) => ["--prompt", p] },
	{ id: "codex", bin: "codex", args: (p) => [p] },
];

/** The command that opens a session with this prompt, in the first coding agent named by a FACTORY_*_BIN variable, else installed. */
export function openingCommand(
	prompt: string,
	env: Env = process.env,
	home: string = homedir(),
): { command: string[]; binVar: string } {
	const candidates = SESSIONS.map((s) => {
		const binVar = CODING_AGENTS[s.id]?.binVar ?? "";
		const local = join(home, ".opencode/bin/opencode");
		const installed = Bun.which(s.bin, { PATH: env.PATH ?? "" })
			? s.bin
			: s.id === "opencode" && existsSync(local)
				? local
				: null;
		return { ...s, binVar, named: env[binVar] || null, installed };
	});
	const chosen =
		candidates.find((c) => c.named) ?? candidates.find((c) => c.installed);
	const bin = chosen?.named ?? chosen?.installed;
	if (!chosen || !bin)
		throw new Error(
			"no coding agent found: install Claude Code, OpenCode or Codex, then run this again",
		);
	return { command: [bin, ...chosen.args(prompt)], binVar: chosen.binVar };
}
