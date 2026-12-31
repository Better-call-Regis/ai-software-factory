import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { Config } from "../config";
import { chooseDefaults } from "../defaults";
import {
	type Ask,
	type FoundWorkflow,
	findWorkflow,
	updateChoice,
} from "../find-workflow";
import { machineConfigFile } from "../machine-config";
import { render } from "../output";
import { type Ctx, loadProcess, requireConfig } from "../task";
import { uninstallWorkflow } from "../uninstall-workflow";
import { validateWorkflow } from "../validate-workflow";
import { defaultDir, resolveWorkflow, WorkflowError } from "../workflow";
import { agentsUsed } from "./run";

/**
 * Finds a workflow (see findWorkflow), checks it and says how to run it. The project's
 * workflow changes only with `makeDefault`, the machine's only with `makeGlobal`.
 */
export function workflow(
	ctx: Ctx,
	value: string,
	options: {
		makeDefault?: boolean;
		makeGlobal?: boolean;
		ask?: Ask;
		update?: boolean;
	} = {},
): string {
	const makeDefault = options.makeDefault ?? false;
	const makeGlobal = options.makeGlobal ?? false;
	const config = requireConfig(ctx.cwd);
	const found = findWorkflow(ctx, config.root, value, {
		ask: options.ask,
		update: updateChoice(options.update),
	});
	const { dir, ref, origin, source } = found;
	if (origin === "local") validateWorkflow(dir, config.root, ctx.home);

	const configRel = relative(config.root, config.file);
	const machineFile = machineConfigFile(ctx.home);
	// Checked once, then each file written; one that fails does not stop the other.
	const results =
		makeDefault || makeGlobal
			? chooseDefaults(
					ctx,
					{
						value: ref,
						machine: makeGlobal,
						roots: makeDefault ? [config.root] : [],
						from: config.root,
					},
					{ update: "no" },
				)
			: [];
	const failed = results.filter((r) => !r.written);
	if (failed.length > 0) {
		const written = results
			.filter((r) => r.written)
			.map((r) => `${r.file} was written: \`workflow: ${r.ref}\`.`);
		throw new WorkflowError(
			[
				...failed.map((r) => r.error ?? `${r.file}: not written`),
				...written,
			].join("\n"),
		);
	}
	const machineRef = results.find((r) => r.scope === "machine")?.ref ?? null;
	const projectRef = results.find((r) => r.scope === "project")?.ref ?? null;
	const files = listFiles(dir).map((f) =>
		existsSync(join(defaultDir(), f)) && dir !== defaultDir()
			? `- ${f} (replaces the default workflow's)`
			: `- ${f}`,
	);
	const selection = [
		makeDefault
			? `Selected in ${configRel}: \`workflow: ${projectRef}\`.`
			: `The project's workflow is unchanged. To make this one the project's workflow: \`factory workflow ${ref} --default\`.`,
		...(makeGlobal
			? [
					`Selected for this machine in ${machineFile}: \`workflow: ${machineRef}\`. Projects without a workflow of their own use it.`,
				]
			: []),
	].join("\n\n");
	return render(
		{
			workflow: basename(dir),
			origin,
			source,
			default: makeDefault,
			global: makeGlobal,
			config: configRel,
			machine_config: machineFile,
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

/** Output of `factory workflow <name> --uninstall`. */
export function uninstall(ctx: Ctx, name: string): string {
	const { dir, warnings } = uninstallWorkflow(ctx.home, name, { cwd: ctx.cwd });
	const folder = basename(dir);
	const body = [
		`# Workflow ${folder} uninstalled`,
		`Deleted ${dir} and everything in it, its skills included.`,
		...(warnings.length > 0
			? [`## Warnings\n\n${warnings.map((w) => `- ${w}`).join("\n")}`]
			: []),
	];
	return render(
		{ type: "workflow", uninstalled: folder, folder: dir },
		body.join("\n\n"),
	);
}
