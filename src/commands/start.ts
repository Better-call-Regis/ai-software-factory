import { existsSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { type BootstrapResult, bootstrap } from "../bootstrap";
import { describeStep } from "../describe";
import {
	addWorktree,
	assertValidBranch,
	branchExists,
	isRepo,
	removeWorktree,
} from "../git";
import { resolvePreset } from "../preset";
import { firstStep } from "../process";
import { createTask, deleteTask, type Worktree } from "../state";
import { type Ctx, load, loadProcess, requireConfig, TaskError } from "../task";

interface StackRepo {
	repo: string;
	abs: string;
	name: string;
	copy: string[];
}

export function start(
	ctx: Ctx,
	request: string,
	branch: string | undefined,
): string {
	if (request.trim() === "") throw new TaskError("la demande est vide");
	if (!branch)
		throw new TaskError(
			"le nom de branche est obligatoire : --branch <nom>, choisi par l'agent",
		);
	assertValidBranch(branch);

	const config = requireConfig(ctx.cwd);
	const repos: StackRepo[] = config.repos.map((r) => {
		const abs = resolve(config.root, r.path);
		return { repo: r.path, abs, name: basename(abs), copy: r.copy };
	});
	const names = new Set<string>();
	for (const r of repos) {
		if (!isRepo(r.abs))
			throw new TaskError(`${r.abs} (${r.repo}) n'est pas un repo git`);
		if (names.has(r.name))
			throw new TaskError(
				`deux repos de la stack s'appellent ${r.name} : renommez un dossier`,
			);
		names.add(r.name);
		if (branchExists(r.abs, branch))
			throw new TaskError(`la branche ${branch} existe déjà dans ${r.name}`);
	}
	const preset = resolvePreset(config.preset, config.root, ctx.home);
	const process = loadProcess(preset);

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
		preset: preset.name,
		progress: firstStep(process),
		task_dir: taskDir,
		worktrees,
		last_report: null,
	});

	const created: StackRepo[] = [];
	const copies: BootstrapResult[] = [];
	try {
		for (const [i, r] of repos.entries()) {
			const path = (worktrees[i] as Worktree).path;
			addWorktree(r.abs, path, branch, config.base_branch);
			created.push(r);
			copies.push(bootstrap(r.abs, path, r.copy));
		}
	} catch (e) {
		for (const r of created)
			removeWorktree(r.abs, join(taskDir, r.name), branch);
		deleteTask(ctx.home, config.project, branch);
		if (existsSync(taskDir)) rmSync(taskDir, { recursive: true, force: true });
		throw e;
	}
	return describeStep(
		load(task, ctx.home),
		{},
		bootstrapSection(repos, copies),
	);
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
			parts.push(`absent, non copié : ${missing.join(", ")}`);
		return [`- ${r.name} : ${parts.join(" ; ")}`];
	});
	return lines.length > 0 ? `## Bootstrap\n\n${lines.join("\n")}` : undefined;
}
