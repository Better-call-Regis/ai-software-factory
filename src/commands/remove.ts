import { deleteTask, readTask } from "../state";
import { TaskError } from "../task";
import { runAlive } from "./log";

/**
 * Forgets a task, for example one whose coding agent session was deleted. Only its
 * state goes: its branch and its worktrees stay. It needs no config, so a task whose
 * project folder is gone can be removed too.
 */
export function remove(home: string, project: string, branch: string): void {
	const task = readTask(home, project, branch);
	if (!task) throw new TaskError(`no task on branch ${branch} in ${project}`);
	if (task.run && runAlive(task.run))
		throw new TaskError(
			`factory run is still at work on ${branch} (process ${task.run.pid}): stop it before removing the task`,
		);
	deleteTask(home, project, branch);
}
