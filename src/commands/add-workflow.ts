import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { readAgent } from "../agent";
import { setWorkflowInConfig } from "../config";
import { render } from "../output";
import { parseProcess } from "../process";
import { parseReviews } from "../reviews";
import { type Ctx, requireConfig } from "../task";
import {
	DEFAULT_WORKFLOW_DIR,
	resolveWorkflow,
	WorkflowError,
} from "../workflow";

const MARKERS = ["process.yaml", "reviews.yaml", "agents"];

export function isGitUrl(value: string): boolean {
	return (
		/^(https?|ssh|git|file):\/\//.test(value) ||
		/^git@/.test(value) ||
		value.endsWith(".git")
	);
}

/** Adds a workflow (local folder or git repo) and selects it in the project config. */
export function addWorkflow(ctx: Ctx, source: string): string {
	const config = requireConfig(ctx.cwd);
	let dir: string;
	let value: string;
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
	}

	setWorkflowInConfig(config.file, value);
	const files = listFiles(dir).map((f) =>
		existsSync(join(DEFAULT_WORKFLOW_DIR, f))
			? `- ${f} (replaces the default workflow's)`
			: `- ${f}`,
	);
	return render(
		{
			workflow: basename(dir),
			source,
			config: relative(config.root, config.file),
		},
		[
			`# Workflow ${basename(dir)} ${action}`,
			`Selected in ${relative(config.root, config.file)}: \`workflow: ${value}\`.`,
			`## Workflow files\n\n${files.join("\n")}`,
			"Everything else comes from the default workflow.",
		].join("\n\n"),
	);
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
		}
	}
}

function listFiles(dir: string, prefix = ""): string[] {
	return readdirSync(join(dir, prefix))
		.filter((name) => name !== ".git")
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
