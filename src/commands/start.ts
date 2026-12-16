import { existsSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { describeStep } from "../describe";
import { addWorktree, assertValidBranch, branchExists, isRepo } from "../git";
import { resolvePreset } from "../preset";
import { firstStep } from "../process";
import { createTask, deleteTask } from "../state";
import { type Ctx, load, loadProcess, requireConfig, TaskError } from "../task";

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
	if (!isRepo(config.root))
		throw new TaskError(`${config.root} n'est pas un repo git`);
	if (branchExists(config.root, branch)) {
		throw new TaskError(
			`la branche ${branch} existe déjà dans ${config.project}`,
		);
	}
	const preset = resolvePreset(config.preset, config.root, ctx.home);
	const process = loadProcess(preset);

	// J2 : le repo principal seulement. Les autres repos de la stack arrivent en J4.
	const taskDir = join(
		ctx.home,
		"worktrees",
		config.project,
		...branch.split("/"),
	);
	const worktree = join(taskDir, basename(resolve(config.root)));
	const task = createTask(ctx.home, {
		project: config.project,
		project_root: config.root,
		branch,
		request: request.trim(),
		preset: preset.name,
		progress: firstStep(process),
		task_dir: taskDir,
		worktrees: [{ repo: ".", path: worktree }],
		last_report: null,
	});
	try {
		addWorktree(config.root, worktree, branch, config.base_branch);
	} catch (e) {
		deleteTask(ctx.home, config.project, branch);
		if (existsSync(taskDir)) rmSync(taskDir, { recursive: true, force: true });
		throw e;
	}
	return describeStep(load(task, ctx.home));
}
