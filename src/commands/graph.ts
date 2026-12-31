import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "../config";
import { resolveEffective } from "../defaults";
import { processGraph } from "../graph";
import { type HeaderValue, render } from "../output";
import { ProcessError, parseProcess } from "../process";
import type { Ctx } from "../task";
import { resolveWorkflow } from "../workflow";

/** Output of `factory graph`: the drawing of a process file, or of the project's workflow. */
export function graph(
	ctx: Ctx,
	file?: string,
	options: { defaultWorkflow?: boolean } = {},
): string {
	const header: Record<string, HeaderValue> = {};
	let path: string;
	if (file) {
		path = resolve(ctx.cwd, file);
		if (!existsSync(path))
			throw new ProcessError(`process file not found: ${path}`);
	} else {
		const config = options.defaultWorkflow ? null : loadConfig(ctx.cwd);
		const workflow = config
			? resolveEffective(config, ctx.home)
			: resolveWorkflow(null, ctx.cwd, ctx.home);
		header.workflow = workflow.name;
		path = workflow.process;
	}
	const process = parseProcess(readFileSync(path, "utf8"), path);
	return render(
		{ ...header, process: path, steps: process.steps.length },
		`# Process\n\n\`\`\`\n${processGraph(process)}\n\`\`\``,
	);
}
