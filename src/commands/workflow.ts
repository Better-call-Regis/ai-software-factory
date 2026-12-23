import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { type Config, setWorkflowInConfig } from "../config";
import {
	type Ask,
	type FoundWorkflow,
	findWorkflow,
	updateChoice,
} from "../find-workflow";
import { render } from "../output";
import { type Ctx, loadProcess, requireConfig } from "../task";
import { validateWorkflow } from "../validate-workflow";
import { defaultDir, resolveWorkflow } from "../workflow";
import { agentsUsed } from "./run";

/**
 * Finds a workflow (see findWorkflow), checks it and says how to run it. The project's
 * workflow changes only with `makeDefault`.
 */
export function workflow(
	ctx: Ctx,
	value: string,
	options: { makeDefault?: boolean; ask?: Ask; update?: boolean } = {},
): string {
	const makeDefault = options.makeDefault ?? false;
	const config = requireConfig(ctx.cwd);
	const found = findWorkflow(ctx, config.root, value, {
		ask: options.ask,
		update: updateChoice(options.update),
	});
	const { dir, ref, origin, source } = found;
	if (origin === "local") validateWorkflow(dir, config.root, ctx.home);

	const configRel = relative(config.root, config.file);
	if (makeDefault) setWorkflowInConfig(config.file, ref);
	const files = listFiles(dir).map((f) =>
		existsSync(join(defaultDir(), f)) && dir !== defaultDir()
			? `- ${f} (replaces the default workflow's)`
			: `- ${f}`,
	);
	const selection = makeDefault
		? `Selected in ${configRel}: \`workflow: ${ref}\`.`
		: `The project's workflow is unchanged. To make this one the project's workflow: \`factory workflow ${ref} --default\`.`;
	return render(
		{
			workflow: basename(dir),
			origin,
			source,
			default: makeDefault,
			config: configRel,
		},
		[
			`# Workflow ${basename(dir)} ready`,
			`Run a task with it: \`/factory workflow ${ref} "<request>"\` in your coding agent (\`$factory\` in Codex).`,
			selection,
			`## Workflow files\n\n${files.join("\n")}`,
			`## Requirements\n\n${requirements(found, config, ctx.home).join("\n")}`,
			"Everything else comes from the default workflow.",
		].join("\n\n"),
	);
}

/** What the workflow needs to run: its skills, now installed, and coding agents. */
function requirements(
	{ dir, skills }: FoundWorkflow,
	config: Config,
	home: string,
): string[] {
	const workflow = resolveWorkflow(dir, config.root, home);
	const process = loadProcess(workflow);
	const agents = agentsUsed({ workflow, config, process }).map((agent) =>
		Bun.which(agent.bin(globalThis.process.env))
			? `- coding agent ${agent.id}: found`
			: `- coding agent ${agent.id}: not found. Install it, or choose another one in the run section of ${relative(config.root, config.file)}`,
	);
	return [
		...skills.map((s) => `- skill ${s.name}, from ${s.source}: installed`),
		...agents,
	];
}

function listFiles(dir: string, prefix = ""): string[] {
	return readdirSync(join(dir, prefix))
		.filter((name) => name !== ".git" && name !== ".agents")
		.sort()
		.flatMap((name) => {
			const rel = prefix ? `${prefix}/${name}` : name;
			return statSync(join(dir, rel)).isDirectory()
				? listFiles(dir, rel)
				: [rel];
		});
}
