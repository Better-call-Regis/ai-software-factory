import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CodingAgent } from "./coding-agents";

type Env = Record<string, string | undefined>;

/** Long enough for a package manager's download; past it, the task starts anyway. */
const TIMEOUT_MS = 10 * 60 * 1000;

function version(bin: string, env: Env): string {
	const proc = Bun.spawnSync([bin, "--version"], {
		env,
		stdin: "ignore",
		stderr: "ignore",
		timeout: 30_000,
	});
	const out = proc.stdout.toString();
	return out.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? "unknown version";
}

/**
 * Updates the coding agents with their own update command, which keeps the way
 * they were installed and their release channel. Returns one line per agent. An
 * update that fails is reported and never stops the task. Leaves alone an agent
 * whose binary is set by a FACTORY_*_BIN variable, or that is not installed.
 */
export function updateCodingAgents(
	agents: CodingAgent[],
	dir: string,
	env: Env,
): string[] {
	return agents.flatMap((agent) => {
		if (env[agent.binVar]) return [];
		const bin = Bun.which(agent.bin(env), { PATH: env.PATH });
		if (!bin) return [];
		const before = version(bin, env);
		const proc = Bun.spawnSync([bin, ...agent.update], {
			env,
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
			timeout: TIMEOUT_MS,
		});
		mkdirSync(dir, { recursive: true });
		const log = join(dir, `update-${agent.id}.log`);
		writeFileSync(log, `${proc.stdout.toString()}${proc.stderr.toString()}`);
		const after = version(bin, env);
		if (proc.exitCode !== 0) {
			const why = proc.exitedDueToTimeout
				? "timed out"
				: `exit ${proc.exitCode ?? proc.signalCode}`;
			return [
				`- ${agent.id}: update failed (${why}), still ${after}. Log: ${log}`,
			];
		}
		return [
			before === after
				? `- ${agent.id}: ${after}, no newer version on its release channel`
				: `- ${agent.id}: ${before} → ${after}`,
		];
	});
}
