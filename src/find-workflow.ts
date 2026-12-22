import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
	type MarketplaceRepo,
	searchMarketplace,
	workflowTitle,
} from "./marketplace";
import type { Ctx } from "./task";
import { validateWorkflow } from "./validate-workflow";
import {
	installedWorkflows,
	isWorkflowPath,
	localWorkflow,
	resolveWorkflow,
	WorkflowError,
} from "./workflow";
import { installSkills, type WorkflowSkill } from "./workflow-skills";

/** Asks the developer in the terminal; null without an answer. */
export type Ask = (question: string) => string | null;

export interface FoundWorkflow {
	dir: string;
	/** What names it in the config and in a task: its name, or a path from the main repo. */
	ref: string;
	origin: "local" | "downloaded" | "updated";
	/** Folder or git URL it comes from. */
	source: string;
	skills: WorkflowSkill[];
}

export function isGitUrl(value: string): boolean {
	return (
		/^(https?|ssh|git|file):\/\//.test(value) ||
		/^git@/.test(value) ||
		value.endsWith(".git")
	);
}

/**
 * Finds a workflow, ready to run. `value` is a name, a folder or a git URL. A name is
 * looked for in the project's `workflows/` folder, among the installed workflows, then
 * on the marketplace, which downloads it. Not found: `ask` gets its git URL from the
 * developer, else the error tells the agent to ask them.
 */
export function findWorkflow(
	ctx: Ctx,
	root: string,
	value: string,
	ask?: Ask,
): FoundWorkflow {
	if (isGitUrl(value)) return fromGit(ctx, root, value);
	if (isWorkflowPath(value)) {
		const here = resolve(ctx.cwd, value);
		return local(existsSync(here) ? here : resolve(root, value), root, value);
	}
	const found = localWorkflow(value, root, ctx.home);
	if (found) {
		const inProject = found === join(root, "workflows", value);
		return local(found, root, inProject ? found : value);
	}
	if (!/^\w[\w.-]*$/.test(value))
		throw new WorkflowError(
			`invalid workflow name: ${value}. Give a name, a folder or a git URL`,
		);

	const installed = installedWorkflows(ctx.home);
	const where = `looked in ${join(root, "workflows")}, ${join(ctx.home, "workflows")} and the marketplace`;
	let problem = `workflow not found: ${value} (${where}). Installed: ${installed.join(", ") || "none"}.`;
	let repos: MarketplaceRepo[] = [];
	try {
		repos = searchMarketplace(value);
	} catch (e) {
		problem = `workflow ${value} is not installed, and the marketplace could not be searched: ${(e as Error).message}.`;
	}
	const [repo, ...others] = repos;
	if (repo && others.length === 0) return fromGit(ctx, root, repo.url);
	if (repo)
		problem = `several workflows of the marketplace are named ${value}:\n\n${repos.map((r) => `- ${r.repo}: ${r.url}`).join("\n")}\n`;

	const answer = ask?.(`${problem}\nGit URL of the workflow ${value}:`)?.trim();
	if (answer) {
		if (!isGitUrl(answer)) throw new WorkflowError(`not a git URL: ${answer}`);
		return fromGit(ctx, root, answer);
	}
	throw new WorkflowError(
		`${problem}\nAsk the developer for its git URL${repo ? ", among these" : ""}, then run the same command with the URL in place of ${value}.`,
	);
}

/** A folder already on this machine; `value` is how the developer named it. */
function local(dir: string, root: string, value: string): FoundWorkflow {
	if (!existsSync(dir))
		throw new WorkflowError(`workflow not found: ${value} (looked in ${dir})`);
	const rel = relative(root, dir);
	const ref = !isWorkflowPath(value)
		? value
		: rel.startsWith("..")
			? rel
			: `./${rel}`;
	return {
		dir,
		ref,
		origin: "local",
		source: dir,
		skills: installSkills(dir),
	};
}

/** Clones the repo into `<home>/workflows/<name>`, or pulls it there. */
function fromGit(ctx: Ctx, root: string, url: string): FoundWorkflow {
	const name =
		url
			.replace(/\/+$/, "")
			.replace(/\.git$/, "")
			.split(/[/:]/)
			.at(-1) ?? "";
	if (!/^\w[\w.-]*$/.test(name))
		throw new WorkflowError(`no repo name in this git URL: ${url}`);
	const parent = join(ctx.home, "workflows");
	const dir = join(parent, name);
	const update = existsSync(dir);
	if (update) {
		const from = git(dir, ["remote", "get-url", "origin"]);
		if (sameRepo(from) !== sameRepo(url))
			throw new WorkflowError(
				`${name} is already installed from ${from}: delete ${dir} first to install it from ${url}`,
			);
		git(dir, ["pull", "-q", "--ff-only"]);
	} else {
		mkdirSync(ctx.home, { recursive: true });
		git(ctx.home, ["clone", "-q", "--depth", "1", "--", url, dir]);
	}
	let skills: WorkflowSkill[];
	try {
		validateWorkflow(dir, root, ctx.home);
		skills = installSkills(dir);
	} catch (e) {
		if (!update) rmSync(dir, { recursive: true, force: true });
		throw e;
	}
	const title = workflowTitle(name);
	const short = resolveWorkflow(title, root, ctx.home).dir === dir;
	return {
		dir,
		ref: short ? title : name,
		origin: update ? "updated" : "downloaded",
		source: url,
		skills,
	};
}

/** The same for the https and ssh addresses of a repo. */
function sameRepo(url: string): string {
	return url
		.replace(/^(https?|ssh|git):\/\//, "")
		.replace(/^[^/@]+@/, "")
		.replace(":", "/")
		.replace(/\/+$/, "")
		.replace(/\.git$/, "")
		.toLowerCase();
}

function git(cwd: string, args: string[]): string {
	const proc = Bun.spawnSync(["git", ...args], { cwd });
	if (proc.exitCode !== 0) {
		throw new WorkflowError(
			`git ${args[0]} failed: ${proc.stderr.toString().trim()}`,
		);
	}
	return proc.stdout.toString().trim();
}
