import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "../config";
import { processGraph } from "../graph";
import { type HeaderValue, render } from "../output";
import { resolvePreset } from "../preset";
import { ProcessError, parseProcess } from "../process";
import type { Ctx } from "../task";

/** Output of `factory graph`: the drawing of a process file, or of the project's preset process. */
export function graph(
	ctx: Ctx,
	file?: string,
	options: { defaultPreset?: boolean } = {},
): string {
	const header: Record<string, HeaderValue> = {};
	let path: string;
	if (file) {
		path = resolve(ctx.cwd, file);
		if (!existsSync(path))
			throw new ProcessError(`process file not found: ${path}`);
	} else {
		const config = options.defaultPreset ? null : loadConfig(ctx.cwd);
		const preset = resolvePreset(
			config?.preset ?? null,
			config?.root ?? ctx.cwd,
			ctx.home,
		);
		header.preset = preset.name;
		path = preset.process;
	}
	const process = parseProcess(readFileSync(path, "utf8"), path);
	return render(
		{ ...header, process: path, steps: process.steps.length },
		`# Process\n\n\`\`\`\n${processGraph(process)}\n\`\`\``,
	);
}
