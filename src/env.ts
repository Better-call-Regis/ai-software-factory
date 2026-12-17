import type { Task } from "./state";

/** Name for the task's own resources (database…): project and branch, lowercase, [a-z0-9_]. */
export function taskSlug(project: string, branch: string): string {
	return `${project}_${branch}`.toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

/** Variables every project script gets (control, setup, stack). */
export function taskEnv(
	task: Pick<Task, "project" | "branch" | "task_dir" | "worktrees">,
): Record<string, string> {
	return {
		FACTORY_PROJECT: task.project,
		FACTORY_BRANCH: task.branch,
		FACTORY_TASK_DIR: task.task_dir,
		FACTORY_WORKTREES: task.worktrees.map((w) => w.path).join(":"),
		FACTORY_SLUG: taskSlug(task.project, task.branch),
	};
}
