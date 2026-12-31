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

export interface FindOptions {
	ask?: Ask;
	/**
	 * A newer version of a downloaded workflow: `ask` stops for the developer's choice,
	 * `yes` pulls it, `no` (when missing) keeps the installed one without looking.
	 */
	update?: "ask" | "yes" | "no";
}

/** The developer's choice on the command line (--update, --no-update), else to be asked. */
export function updateChoice(update?: boolean): "ask" | "yes" | "no" {
	if (update === undefined) return "ask";
	return update ? "yes" : "no";
}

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
	{ ask, update = "no" }: FindOptions = {},
): FoundWorkflow {
	if (isGitUrl(value)) return fromGit(ctx, root, value);
	if (isWorkflowPath(value)) {
		const here = resolve(ctx.cwd, value);
		return local(existsSync(here) ? here : resolve(root, value), root, value);
	}
	const found = localWorkflow(value, root, ctx.home);
	if (found) {
		const inProject = found === join(root, "workflows", value);
		if (!inProject && wantsUpdate(found, value, update, ask)) {
			git(found, ["pull", "-q", "--ff-only"]);
			const source = git(found, ["remote", "get-url", "origin"]);
			validateWorkflow(found, root, ctx.home);
			return {
				dir: found,
				ref: value,
				origin: "updated",
				source,
				skills: installSkills(found),
			};
		}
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

/** Whether to pull a downloaded workflow: only when its repo has a newer version, and the developer agrees. */
function wantsUpdate(
	dir: string,
	name: string,
	update: "ask" | "yes" | "no",
	ask?: Ask,
): boolean {
	if (update === "no") return false;
	const newer = newerVersion(dir);
	if (!newer) return false;
	if (update === "yes") return true;
	const news = `workflow ${name} has an update (installed: ${newer.installed.slice(0, 7)}, latest: ${newer.latest.slice(0, 7)}).\nSee the changes: ${changesUrl(newer.url, newer.installed, newer.latest)}`;
	if (ask) return /^y(es)?$/i.test(ask(`${news}\nUpdate it? [y/N]`) ?? "");
	throw new WorkflowError(
		`${news}\nNothing was started or updated. Ask the developer whether to update it, giving them this link, then run the same command with --update, or with --no-update to keep the installed version.`,
	);
}

/** The repo's latest commit when a downloaded workflow lacks it; null when it is up to date, or its repo cannot be reached. */
function newerVersion(
	dir: string,
): { url: string; installed: string; latest: string } | null {
	if (!existsSync(join(dir, ".git"))) return null;
	const run = (...args: string[]) => {
		const proc = Bun.spawnSync(["git", ...args], {
			cwd: dir,
			timeout: 10_000,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
		});
		return proc.exitCode === 0 ? proc.stdout.toString().trim() : null;
	};
	const url = run("remote", "get-url", "origin");
	const installed = run("rev-parse", "HEAD");
	const latest = run("ls-remote", "origin", "HEAD")?.split(/\s/)[0];
	if (!url || !installed || !latest) return null;
	const has = run("merge-base", "--is-ancestor", latest, "HEAD") !== null;
	return has ? null : { url, installed, latest };
}

/** Page that shows what changed in a repo: the comparison on GitHub, the repo elsewhere. */
export function changesUrl(url: string, from: string, to: string): string {
	if (url.startsWith("file:")) return url;
	const page = `https://${repoAddress(url)}`;
	return page.startsWith("https://github.com/")
		? `${page}/compare/${from}...${to}`
		: page;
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

/** The repo's name in a git URL: the folder it is cloned into under `<home>/workflows/`. */
export function gitRepoName(url: string): string {
	return (
		url
			.replace(/\/+$/, "")
			.replace(/\.git$/, "")
			.split(/[/:]/)
			.at(-1) ?? ""
	);
}

/** Clones the repo into `<home>/workflows/<name>`, or pulls it there. */
function fromGit(ctx: Ctx, root: string, url: string): FoundWorkflow {
	const name = gitRepoName(url);
	if (!/^\w[\w.-]*$/.test(name))
		throw new WorkflowError(`no repo name in this git URL: ${url}`);
	if (name === "default") throw new WorkflowError(defaultRepoRefusal(url));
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

/** Why a repo named `default` cannot be installed: its folder could never be chosen by name. */
export function defaultRepoRefusal(source: string): string {
	return `${source} cannot be installed: its folder would be ${"`default`"}, and default always names the built-in workflow. Rename the repo, for example factory-workflow-<name>`;
}

/** The same for the https and ssh addresses of a repo. */
function sameRepo(url: string): string {
	return repoAddress(url).toLowerCase();
}

/** host/owner/name, without the scheme and the account. */
function repoAddress(url: string): string {
	return url
		.replace(/^(https?|ssh|git):\/\//, "")
		.replace(/^[^/@]+@/, "")
		.replace(":", "/")
		.replace(/\/+$/, "")
		.replace(/\.git$/, "");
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
