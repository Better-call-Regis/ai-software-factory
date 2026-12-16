import { existsSync } from "node:fs";
import { join } from "node:path";

export interface ScriptResult {
	ok: boolean;
	code: number;
	/** Sorties standard et d'erreur, dans l'ordre d'écriture. */
	output: string;
}

export class ScriptError extends Error {
	override name = "ScriptError";
}

/** Lance une ligne de commande du processus (ex. `.factory/control.sh --all`) dans `cwd`. */
export function runScript(
	command: string,
	cwd: string,
	env: Record<string, string>,
): ScriptResult {
	const program = command.trim().split(/\s+/)[0] ?? "";
	if (program.includes("/") && !existsSync(join(cwd, program))) {
		throw new ScriptError(`script introuvable : ${program} dans ${cwd}`);
	}
	const proc = Bun.spawnSync(["sh", "-c", `${command} 2>&1`], {
		cwd,
		env: { ...process.env, ...env },
	});
	const code = proc.exitCode ?? 1;
	return { ok: code === 0, code, output: proc.stdout.toString() };
}
