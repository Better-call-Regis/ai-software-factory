import { relative } from "node:path";
import { loadConfig } from "../config";
import {
	defaultBranch,
	detectBootstrap,
	detectSiblingRepos,
	detectSpecs,
	findRepoRoot,
	initPrompt,
} from "../init";
import { render } from "../output";
import { installSkill } from "../skill";
import { type Ctx, TaskError } from "../task";

export interface InitOptions {
	/** --project : config dans `factory.yaml` à la racine plutôt que `.factory/config.yaml`. */
	project: boolean;
	claudeDir: string;
	/** Lancé depuis Claude Code : on renvoie le prompt au lieu d'ouvrir une session. */
	insideClaude: boolean;
	reason?: string;
}

export type InitResult =
	{ mode: "print"; output: string } | { mode: "spawn"; output: string };

export function init(ctx: Ctx, options: InitOptions): InitResult {
	const config = loadConfig(ctx.cwd);
	const root = config?.root ?? findRepoRoot(ctx.cwd);
	if (!root) {
		throw new TaskError(
			`factory --init se lance dans le repo principal du projet : ${ctx.cwd} n'est pas dans un repo git`,
		);
	}
	const configFile = config
		? relative(config.root, config.file)
		: options.project
			? "factory.yaml"
			: ".factory/config.yaml";
	const skill = installSkill(options.claudeDir);
	const prompt = initPrompt({
		root,
		configFile,
		existingConfig: config !== null,
		baseBranch: config?.base_branch ?? defaultBranch(root),
		specs: detectSpecs(root),
		bootstrap: detectBootstrap(root),
		siblings: detectSiblingRepos(root),
		skill,
	});
	if (!options.insideClaude) return { mode: "spawn", output: prompt };
	return {
		mode: "print",
		output: render(
			{
				type: "init",
				project: config?.project ?? root.split("/").at(-1) ?? "",
				config: configFile,
				existing_config: config !== null,
				skill,
				...(options.reason ? { reason: options.reason } : {}),
			},
			prompt,
		),
	};
}
