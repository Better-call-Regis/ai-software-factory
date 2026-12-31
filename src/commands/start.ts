import { existsSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { type BootstrapResult, bootstrap } from "../bootstrap";
import { cleanupSection, findCandidates, type PrState } from "../cleanup";
import { type Config, repoBaseBranch } from "../config";
import { type Effective, effectiveWorkflow, machineRefIn } from "../defaults";
import { describeStep } from "../describe";
import { taskEnv } from "../env";
import {
	type Ask,
	type FoundWorkflow,
	findWorkflow,
	updateChoice,
} from "../find-workflow";
import {
	addWorktree,
	assertValidBranch,
	branchExists,
	isRepo,
	removeWorktree,
} from "../git";
import { firstStep } from "../process";
import { runScript } from "../runner";
import { createTask, deleteTask, type Task, type Worktree } from "../state";
import { type Ctx, load, loadProcess, requireConfig, TaskError } from "../task";
import { checkTitle } from "../title";
import { isWorkflowPath, resolveWorkflow, WorkflowError } from "../workflow";

interface StackRepo {
	repo: string;
	abs: string;
	name: string;
	copy: string[];
	base: string;
}

export function start(
	ctx: Ctx,
	request: string,
	branch: string | undefined,
	title?: string,
	workflowName?: string,
	options: { ask?: Ask; update?: boolean; prState?: PrState; now?: Date } = {},
): string {
	if (request.trim() === "") throw new TaskError("the request is empty");
	if (!branch)
		throw new TaskError(
			"the branch name is required: --branch <name>, chosen by the agent",
		);
	assertValidBranch(branch);
	let checked: string | undefined;
	try {
		checked = title === undefined ? undefined : checkTitle(title);
	} catch (e) {
		throw new TaskError((e as Error).message);
	}

	const config = requireConfig(ctx.cwd);
	const repos: StackRepo[] = config.repos.map((r) => {
		const abs = resolve(config.root, r.path);
		return {
			repo: r.path,
			abs,
			name: basename(abs),
			copy: r.copy,
			base: repoBaseBranch(config, r.path),
		};
	});
	const names = new Set<string>();
	for (const r of repos) {
		if (!isRepo(r.abs))
			throw new TaskError(`${r.abs} (${r.repo}) is not a git repo`);
		if (names.has(r.name))
			throw new TaskError(
				`two repos of the stack are named ${r.name}: rename one folder`,
			);
		names.add(r.name);
		if (branchExists(r.abs, branch))
			throw new TaskError(`branch ${branch} already exists in ${r.name}`);
	}
	if (workflowName !== undefined && workflowName.trim() === "")
		throw new TaskError("the workflow name is empty");
	const effective: Effective = workflowName
		? { ref: workflowName, from: "project" }
		: effectiveWorkflow(config, ctx.home);
	// The machine's workflow is an installed one, even when the project has a folder of that name.
	const wanted =
		effective.from === "machine" && effective.ref !== null
			? machineRefIn(effective.ref, config.root, ctx.home)
			: effective.ref;
	let found: FoundWorkflow | null = null;
	try {
		// A machine default is an installed workflow: never searched on the marketplace.
		if (
			effective.from === "machine" &&
			effective.ref !== null &&
			!isWorkflowPath(effective.ref)
		)
			resolveWorkflow(effective.ref, ctx.home, ctx.home);
		found =
			wanted === null
				? null
				: findWorkflow(ctx, config.root, wanted, {
						ask: options.ask,
						// Asked only for a workflow named in the command, not for the project's.
						update: workflowName ? updateChoice(options.update) : "no",
					});
	} catch (e) {
		if (effective.from === "machine" && e instanceof WorkflowError)
			throw new WorkflowError(
				`${effective.file}: machine default: ${e.message}`,
			);
		throw e;
	}
	const workflow = resolveWorkflow(found?.ref ?? null, config.root, ctx.home);
	const process = loadProcess(workflow);

	const taskDir = join(
		ctx.home,
		"worktrees",
		config.project,
		...branch.split("/"),
	);
	const worktrees: Worktree[] = repos.map((r) => ({
		repo: r.repo,
		path: join(taskDir, r.name),
	}));
	const task = createTask(ctx.home, {
		project: config.project,
		project_root: config.root,
		branch,
		request: request.trim(),
		...(checked ? { title: checked } : {}),
		workflow: workflow.name,
		// Recorded whatever chose it: changing a default never moves a started task.
		workflow_ref: found?.ref ?? "default",
		progress: firstStep(process),
		task_dir: taskDir,
		worktrees,
		last_report: null,
	});

	const created: StackRepo[] = [];
	const copies: BootstrapResult[] = [];
	let setup: string | undefined;
	try {
		for (const [i, r] of repos.entries()) {
			const path = (worktrees[i] as Worktree).path;
			addWorktree(r.abs, path, branch, r.base);
			created.push(r);
			copies.push(bootstrap(r.abs, path, r.copy));
		}
		if (config.setup) setup = runSetup(config.setup, task);
	} catch (e) {
		for (const r of created)
			removeWorktree(r.abs, join(taskDir, r.name), branch);
		deleteTask(ctx.home, config.project, branch);
		if (existsSync(taskDir)) rmSync(taskDir, { recursive: true, force: true });
		throw e;
	}
	const origin =
		found && found.origin !== "local"
			? `## Workflow\n\n${found.origin === "downloaded" ? "Downloaded" : "Updated"} ${found.ref} from ${found.source}. Tell the developer.`
			: undefined;
	const cleanup = cleanupProposal(ctx.home, config, branch, options);
	const extra = [
		origin,
		bootstrapSection(repos, copies),
		setup,
		cleanup?.section,
	].filter(Boolean);
	return describeStep(
		load(task, ctx.home),
		cleanup ? { cleanup: cleanup.count } : {},
		extra.length > 0 ? extra.join("\n\n") : undefined,
	);
}

/** Other tasks' worktrees to propose for removal; never fails the start (spec: non-goals). */
function cleanupProposal(
	home: string,
	config: Config,
	branch: string,
	options: { prState?: PrState; now?: Date },
): { count: number; section: string } | undefined {
	try {
		const { candidates, prUnchecked } = findCandidates(home, config, {
			exclude: branch,
			now: options.now,
			prState: options.prState,
		});
		if (candidates.length === 0) return undefined;
		return {
			count: candidates.length,
			section: cleanupSection(candidates, prUnchecked),
		};
	} catch {
		return undefined;
	}
}

/** Runs the config's setup script in the main worktree; throws with its output on failure. */
function runSetup(script: string, task: Task): string {
	const main = (task.worktrees[0] as Worktree).path;
	const r = runScript(script, main, taskEnv(task));
	const output = r.output.trimEnd();
	if (!r.ok) {
		throw new TaskError(
			`setup script failed: ${script} (exit ${r.code}) in ${main}\n\n${output}`,
		);
	}
	return `## Setup\n\n${script}\n\n\`\`\`\n${output}\n\`\`\``;
}

function bootstrapSection(
	repos: StackRepo[],
	copies: BootstrapResult[],
): string | undefined {
	const lines = repos.flatMap((r, i) => {
		const { copied, missing } = copies[i] as BootstrapResult;
		if (copied.length + missing.length === 0) return [];
		const parts = [copied.join(", ")].filter(Boolean);
		if (missing.length > 0)
			parts.push(`missing, not copied: ${missing.join(", ")}`);
		return [`- ${r.name}: ${parts.join("; ")}`];
	});
	return lines.length > 0 ? `## Bootstrap\n\n${lines.join("\n")}` : undefined;
}
