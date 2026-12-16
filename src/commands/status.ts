import type { Config } from "../config";
import { render, table } from "../output";
import { resolvePreset } from "../preset";
import type { Progress } from "../process";
import { listTasks } from "../state";

const STATUS_LABEL: Record<Progress["status"], string> = {
	active: "en cours",
	blocked: "bloquée : le développeur décide s'il continue",
	done: "terminée",
};

export function status(config: Config | null, home: string): string {
	const tasks = listTasks(home, config?.project).filter(
		(t) => t.progress.status !== "done",
	);
	const preset = config
		? resolvePreset(config.preset, config.root, home).name
		: null;
	const header = {
		project: config?.project ?? null,
		preset,
		tasks: tasks.length,
	};
	const title = config
		? `# Tâches de ${config.project}`
		: "# Tâches de tous les projets";
	if (tasks.length === 0)
		return render(header, `${title}\n\nAucune tâche en cours.`);

	const reviews = (failed: number) =>
		config ? `${failed}/${config.max_failed_reviews}` : `${failed}`;
	const columns = ["Branche", "Étape", "État", "Reviews en échec", "Demande"];
	const rows = tasks.map((t) => [
		t.branch,
		t.progress.step,
		STATUS_LABEL[t.progress.status],
		reviews(t.progress.failed_reviews),
		t.request,
	]);
	const body = config
		? table(columns, rows)
		: table(
				["Projet", ...columns],
				rows.map((row, i) => [tasks[i]?.project ?? "", ...row]),
			);
	return render(header, `${title}\n\n${body}`);
}
