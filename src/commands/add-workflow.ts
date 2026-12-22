import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { readAgent } from "../agent";
import { type Config, setWorkflowInConfig } from "../config";
import { render } from "../output";
import { parseProcess } from "../process";
import { loadReviews, parseReviews } from "../reviews";
import { type Ctx, loadProcess, requireConfig } from "../task";
import {
	DEFAULT_WORKFLOW_DIR,
	resolveWorkflow,
	WorkflowError,
	workflowFile,
} from "../workflow";
import { installSkills, type WorkflowSkill } from "../workflow-skills";
import { agentsUsed } from "./run";

const MARKERS = ["process.yaml", "reviews.yaml", "agents"];

export function isGitUrl(value: string): boolean {
	return (
		/^(https?|ssh|git|file):\/\//.test(value) ||
		/^git@/.test(value) ||
		value.endsWith(".git")
	);
}

/**
 * Adds a workflow (local folder or git repo, cloned into `<home>/workflows`). The
 * project's workflow changes only with `makeDefault`; otherwise a task picks it
 * with `factory start --workflow`.
 */
export function addWorkflow(
	ctx: Ctx,
	source: string,
	options: { makeDefault?: boolean } = {},
): string {
	const makeDefault = options.makeDefault ?? false;
	const config = requireConfig(ctx.cwd);
	let dir: string;
	let value: string;
	let skills: WorkflowSkill[];
	let action = "added";

	if (isGitUrl(source)) {
		const name = basename(source).replace(/\.git$/, "");
		dir = join(ctx.home, "workflows", name);
		value = name;
		if (existsSync(dir)) {
			git(dir, ["pull", "-q", "--ff-only"]);
			action = "updated";
		} else {
			git(ctx.home, ["clone", "-q", "--depth", "1", source, dir]);
		}
		try {
			validateWorkflow(dir, config.root, ctx.home);
			skills = installSkills(dir);
		} catch (e) {
			if (action === "added") rmSync(dir, { recursive: true, force: true });
			throw e;
		}
	} else {
		dir = resolve(ctx.cwd, source);
		if (!existsSync(dir) || !statSync(dir).isDirectory()) {
			throw new WorkflowError(
				`workflow not found: ${source} (looked in ${dir})`,
			);
		}
		const rel = relative(config.root, dir);
		value = rel.startsWith("..") ? rel : `./${rel}`;
		validateWorkflow(dir, config.root, ctx.home);
		skills = installSkills(dir);
	}

	const configRel = relative(config.root, config.file);
	if (makeDefault) setWorkflowInConfig(config.file, value);
	const files = listFiles(dir).map((f) =>
		existsSync(join(DEFAULT_WORKFLOW_DIR, f))
			? `- ${f} (replaces the default workflow's)`
			: `- ${f}`,
	);
	const selection = makeDefault
		? `Selected in ${configRel}: \`workflow: ${value}\`.`
		: `The project's workflow is unchanged. To make this one the project's workflow: \`factory add-workflow ${source} --default\`.`;
	return render(
		{
			workflow: basename(dir),
			source,
			default: makeDefault,
			config: configRel,
		},
		[
			`# Workflow ${basename(dir)} ${action}`,
			`Run a task with it: \`/factory workflow ${value} "<request>"\` in Claude Code (\`factory start … --workflow ${value}\`).`,
			selection,
			`## Workflow files\n\n${files.join("\n")}`,
			`## Requirements\n\n${requirements(dir, config, ctx.home, skills).join("\n")}`,
			"Everything else comes from the default workflow.",
		].join("\n\n"),
	);
}

/** What the workflow needs to run: its skills, now installed, and coding agents. */
function requirements(
	dir: string,
	config: Config,
	home: string,
	skills: WorkflowSkill[],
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

/** Checks a workflow's structure and each of its files. */
export function validateWorkflow(
	dir: string,
	projectRoot: string,
	home: string,
): void {
	if (!MARKERS.some((m) => existsSync(join(dir, m)))) {
		throw new WorkflowError(
			`${dir} is not a workflow: none of process.yaml, reviews.yaml, agents/`,
		);
	}
	const agentsDir = join(dir, "agents");
	if (existsSync(agentsDir)) {
		for (const file of readdirSync(agentsDir).filter((f) =>
			f.endsWith(".md"),
		)) {
			readAgent(join(agentsDir, file));
		}
	}
	const reviews = join(dir, "reviews.yaml");
	if (existsSync(reviews)) parseReviews(readFileSync(reviews, "utf8"), reviews);
	const processFile = join(dir, "process.yaml");
	if (existsSync(processFile)) {
		const process = parseProcess(
			readFileSync(processFile, "utf8"),
			processFile,
		);
		const workflow = resolveWorkflow(dir, projectRoot, home);
		for (const step of process.steps) {
			if (step.type === "agent" && !workflow.agents[step.target]) {
				throw new WorkflowError(
					`${processFile}: step ${step.id}: unknown agent: ${step.target}`,
				);
			}
			if (step.type !== "reviews") continue;
			if (!existsSync(workflowFile(workflow, step.target))) {
				throw new WorkflowError(
					`${processFile}: step ${step.id}: reviews file not found: ${step.target}`,
				);
			}
			loadReviews(workflow, step);
		}
	}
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

function git(cwd: string, args: string[]): void {
	const proc = Bun.spawnSync(["git", ...args], { cwd });
	if (proc.exitCode !== 0) {
		throw new WorkflowError(
			`git ${args[0]} failed: ${proc.stderr.toString().trim()}`,
		);
	}
}
