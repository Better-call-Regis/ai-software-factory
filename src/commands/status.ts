import type { Config } from "../config";
import { render, table } from "../output";
import type { Progress } from "../process";
import { pendingQuestions } from "../questions";
import { listTasks, type Task } from "../state";
import { taskTitle } from "../title";
import { resolveWorkflow } from "../workflow";

const STATUS_LABEL: Record<Progress["status"], string> = {
	active: "in progress",
	blocked: "blocked: the developer decides whether to continue",
	done: "done",
};

function label(task: Task): string {
	const { status } = task.progress;
	return status === "active" && pendingQuestions(task).length > 0
		? "waiting for the developer's answer"
		: STATUS_LABEL[status];
}

export function status(config: Config | null, home: string): string {
	const tasks = listTasks(home, config?.project).filter(
		(t) => t.progress.status !== "done",
	);
	const workflow = config
		? resolveWorkflow(config.workflow, config.root, home).name
		: null;
	const header = {
		project: config?.project ?? null,
		workflow: workflow,
		tasks: tasks.length,
	};
	const title = config
		? `# Tasks of ${config.project}`
		: "# Tasks of all projects";
	if (tasks.length === 0) return render(header, `${title}\n\nNo open task.`);

	const reviews = (failed: number) =>
		config ? `${failed}/${config.max_failed_reviews}` : `${failed}`;
	const columns = [
		"Branch",
		"Workflow",
		"Step",
		"Status",
		"Failed reviews",
		"Title",
	];
	const rows = tasks.map((t) => [
		t.branch,
		t.workflow,
		t.progress.step,
		label(t),
		reviews(t.progress.failed_reviews),
		taskTitle(t),
	]);
	const body = config
		? table(columns, rows)
		: table(
				["Project", ...columns],
				rows.map((row, i) => [tasks[i]?.project ?? "", ...row]),
			);
	return render(header, `${title}\n\n${body}`);
}
