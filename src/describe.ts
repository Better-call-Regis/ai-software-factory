import { existsSync, readFileSync } from "node:fs";
import { readAgent } from "./agent";
import { type HeaderValue, render } from "./output";
import { findStep } from "./process";
import type { Loaded } from "./task";

const REPORT_TAIL = 60;

/** Sortie de `factory step` : l'étape à faire maintenant, lue telle quelle par l'agent. */
export function describeStep(
	{ task, config, preset, process }: Loaded,
	extra: Record<string, HeaderValue> = {},
): string {
	const { progress } = task;
	if (progress.status === "done") {
		return render(
			{ task: task.branch, step: progress.step, status: "done", ...extra },
			`# Tâche terminée\n\nToutes les étapes de ${task.branch} sont closes.`,
		);
	}

	const step = findStep(process, progress.step);
	const header: Record<string, HeaderValue> = {
		task: task.branch,
		step: step.id,
		type: step.type,
		[step.type]: step.target,
		status: progress.status,
		failed_reviews: `${progress.failed_reviews}/${config.max_failed_reviews}`,
	};
	if (task.last_report) header.report = task.last_report;
	Object.assign(header, extra);

	const parts = [`# Étape : ${step.id}`];
	if (step.type === "agent") {
		const file = preset.agents[step.target];
		if (!file)
			throw new Error(
				`agent introuvable dans le preset ${preset.name} : ${step.target}`,
			);
		const agent = readAgent(file);
		parts.push(`Rôle : ${agent.role}`, agent.prompt);
	} else if (step.type === "script") {
		parts.push(
			`Lancez \`factory done\` : le CLI lance le script lui-même (\`${step.target}\`) et renvoie la suite.`,
		);
	} else if (step.type === "human") {
		parts.push(
			step.target === "approve"
				? "En attente du développeur. Présentez-lui le livrable de l'étape précédente, puis transmettez sa réponse : `factory approve` s'il valide, `factory feedback \"<retours>\"` sinon."
				: 'En attente du développeur. Présentez-lui le plan de test, puis transmettez ses retours avec `factory feedback "<retours>"`, ou `factory approve` s\'il valide.',
		);
	} else {
		parts.push(
			`Lancez \`factory done\` : le CLI lance les reviews de ${step.target}.`,
		);
	}

	if (task.last_report) parts.push(reportSection(task.last_report));

	const context = [
		`- Demande : ${task.request}`,
		...task.worktrees.map(
			(w) => `- Worktree ${w.path.split("/").at(-1)} : ${w.path}`,
		),
		`- Dossier des specs : ${config.specs_dir}`,
	];
	parts.push(`## Contexte\n\n${context.join("\n")}`);
	if (step.type === "agent")
		parts.push("## Quand c'est fait\n\nLancez `factory done`.");
	return render(header, parts.join("\n\n"));
}

function reportSection(path: string): string {
	const text = existsSync(path) ? readFileSync(path, "utf8") : "";
	const title = text.match(/^# Rapport : (.+)$/m)?.[1] ?? "?";
	const code = text.match(/^Code de sortie : (\d+)$/m)?.[1] ?? "?";
	const output = text.split("\n```\n")[1] ?? "";
	const lines = output.trimEnd().split("\n");
	const tail = lines.slice(-REPORT_TAIL).join("\n");
	const cut =
		lines.length > REPORT_TAIL ? `(${REPORT_TAIL} dernières lignes)\n\n` : "";
	return `## Rapport à corriger\n\nLe script ${title} a échoué (code ${code}). Rapport complet : ${path}\n\n${cut}\`\`\`\n${tail}\n\`\`\``;
}
