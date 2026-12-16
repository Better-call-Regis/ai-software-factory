import { existsSync } from "node:fs";
import { join } from "node:path";

export interface ScriptResult {
	ok: boolean;
	code: number;
	/** Standard output and error, in the order they were written. */
	output: string;
}

export class ScriptError extends Error {
	override name = "ScriptError";
}

/** Runs a process command line (e.g. `.factory/control.sh --all`) in `cwd`. */
export function runScript(
	command: string,
	cwd: string,
	env: Record<string, string>,
): ScriptResult {
	const program = command.trim().split(/\s+/)[0] ?? "";
	if (program.includes("/") && !existsSync(join(cwd, program))) {
		throw new ScriptError(`script not found: ${program} in ${cwd}`);
	}
	const proc = Bun.spawnSync(["sh", "-c", `${command} 2>&1`], {
		cwd,
		env: { ...process.env, ...env },
	});
	const code = proc.exitCode ?? 1;
	return { ok: code === 0, code, output: proc.stdout.toString() };
}
