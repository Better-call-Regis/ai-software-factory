import {
	changesSummary,
	describeChanges,
	findCandidates,
	type PrState,
	recordRemoval,
	removeTaskWorktrees,
	renderCandidates,
	warning,
} from "../cleanup";
import { loadConfig } from "../config";
import { render } from "../output";
import { listTasks, readTask } from "../state";
import { type Ctx, isInside, requireConfig } from "../task";
import { runAlive } from "./log";

const CLEAN_USAGE = "factory clean <branch> [<branch>…]";

/**
 * `factory clean`: without branch, lists the worktrees to clean up; with branches,
 * removes their worktrees (branches and tasks stay).
 */
export function clean(
	ctx: Ctx,
	branches: string[],
	options: { prState?: PrState; now?: Date } = {},
): { text: string; code: number } {
	const config = projectConfig(ctx);
	if (branches.length === 0) {
		const { candidates, prUnchecked } = findCandidates(ctx.home, config, {
			now: options.now,
			prState: options.prState,
		});
		const body =
			candidates.length === 0
				? "No worktree to clean up."
				: [
						renderCandidates(candidates, prUnchecked),
						`Remove some with \`${CLEAN_USAGE}\`: the branches and the tasks stay.`,
					].join("\n\n");
		return {
			text: render(
				{
					type: "cleanup",
					project: config.project,
					candidates: candidates.length,
				},
				`# Worktrees to clean up\n\n${body}`,
			),
			code: 0,
		};
	}

	const sections: string[] = [];
	let removed = 0;
	let failed = 0;
	for (const branch of [...new Set(branches)]) {
		const refuse = (reason: string) => {
			failed++;
			sections.push(`## ${branch}\n\nNot removed: ${reason}`);
		};
		const task = readTask(ctx.home, config.project, branch);
		if (!task) {
			refuse(`no task on branch ${branch} in ${config.project}`);
			continue;
		}
		if (runAlive(task.run)) {
			refuse(`a factory run is working on ${branch}: wait for it or stop it`);
			continue;
		}
		if (isInside(ctx.cwd, task.task_dir)) {
			refuse(
				`the current directory is inside its task folder ${task.task_dir}: run factory clean from elsewhere`,
			);
			continue;
		}
		let changes: ReturnType<typeof changesSummary>;
		let removals: ReturnType<typeof removeTaskWorktrees>;
		try {
			changes = changesSummary(task, requireConfig(task.project_root));
			removals = removeTaskWorktrees(ctx.home, task);
		} catch (e) {
			refuse(message(e));
			continue;
		}
		const lines = removals.map((r, i) => {
			const what = describeChanges(changes[i] as (typeof changes)[number]);
			return r.ok
				? `- ${what}: ${r.path} removed`
				: `- ${what}: ${r.path} not removed (${r.err})`;
		});
		const lose = warning(changes);
		const body = [lines.join("\n"), ...(lose ? [lose] : [])].join("\n\n");
		if (!removals.every((r) => r.ok)) {
			failed++;
			sections.push(
				`## ${branch}\n\nNot all removed: the task stays a candidate.\n\n${body}`,
			);
			continue;
		}
		try {
			recordRemoval(ctx.home, task);
		} catch (e) {
			// The folders are gone: say so, but the task does not record it (AC-10).
			failed++;
			sections.push(
				`## ${branch}\n\nRemoved, but not recorded in the task: ${message(e)}\n\n${body}`,
			);
			continue;
		}
		removed++;
		sections.push(`## ${branch}\n\nRemoved:\n\n${body}`);
	}
	return {
		text: render(
			{ type: "cleanup", project: config.project, removed, failed },
			["# Worktrees removed", "Branches and tasks are kept.", ...sections].join(
				"\n\n",
			),
		),
		code: failed > 0 ? 1 : 0,
	};
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Config of the project: the current directory's, or that of the task folder it is in. */
function projectConfig(ctx: Ctx) {
	const config = loadConfig(ctx.cwd);
	if (config) return config;
	const task = listTasks(ctx.home).find((t) => isInside(ctx.cwd, t.task_dir));
	return requireConfig(task?.project_root ?? ctx.cwd);
}
