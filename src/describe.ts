import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { readAgent } from "./agent";
import type { Config } from "./config";
import { type HeaderValue, render } from "./output";
import { isPrStep, modifiedRepos } from "./pr";
import { findStep, type Step } from "./process";
import { pendingReviewFile } from "./reports";
import { loadReviews } from "./reviews";
import type { Task } from "./state";
import type { Loaded } from "./task";

const REPORT_TAIL = 80;

/** Sortie de `factory step` : l'étape à faire maintenant, lue telle quelle par l'agent. */
export function describeStep(
	loaded: Loaded,
	extra: Record<string, HeaderValue> = {},
	note?: string,
): string {
	const { task, config } = loaded;
	const { progress } = task;
	if (progress.status === "done") {
		return render(
			{ task: task.branch, step: progress.step, status: "done", ...extra },
			[
				`# Tâche terminée\n\nToutes les étapes de ${task.branch} sont closes.`,
				...(task.prs?.length
					? [`## PR\n\n${task.prs.map((p) => `- ${p}`).join("\n")}`]
					: []),
			].join("\n\n"),
		);
	}

	const step = findStep(loaded.process, progress.step);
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

	if (progress.status === "blocked")
		return render(header, blockedRecap(loaded));

	const parts = [`# Étape : ${step.id}`, ...instructions(loaded, step)];
	if (task.feedback) {
		parts.push(
			`## Retours du développeur\n\nÀ l'étape ${task.feedback.step} :\n\n${task.feedback.text}`,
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
	if (note) parts.push(note);
	if ((step.type === "agent" && !isPrStep(step)) || step.type === "reviews") {
		parts.push("## Quand c'est fait\n\nLancez `factory done`.");
	}
	return render(header, parts.join("\n\n"));
}

function instructions(
	{ home, task, config, preset }: Loaded,
	step: Step,
): string[] {
	switch (step.type) {
		case "agent": {
			const file = preset.agents[step.target];
			if (!file)
				throw new Error(
					`agent introuvable dans le preset ${preset.name} : ${step.target}`,
				);
			const agent = readAgent(file);
			const lines = [`Rôle : ${agent.role}`, agent.prompt];
			if (isPrStep(step)) lines.push(prSection(task, config));
			return lines;
		}
		case "script":
			return [
				`Lancez \`factory done\` : le CLI lance le script lui-même (\`${step.target}\`) et renvoie la suite.`,
			];
		case "human":
			return [
				step.target === "approve"
					? "En attente du développeur. Présentez-lui le livrable de l'étape précédente, puis transmettez sa réponse : `factory approve` s'il valide, `factory feedback \"<retours>\"` sinon."
					: 'En attente du développeur. Présentez-lui le plan de test, puis transmettez sa réponse : `factory approve` s\'il valide, `factory feedback "<retours>" --goto build` pour un bug, `--goto spec` pour un amendement.',
			];
		case "reviews": {
			// Le dossier doit exister pour que l'agent y dépose ses rapports.
			mkdirSync(dirname(pendingReviewFile(home, config, task, "x")), {
				recursive: true,
			});
			const lines = loadReviews(preset, step).map((r) =>
				r.kind === "script"
					? `- ${r.id} : \`${r.run}\`, lancée par le CLI.`
					: `- ${r.id} : lancez \`${r.run}\` dans le worktree, puis écrivez son rapport dans ${pendingReviewFile(home, config, task, r.id)}, avec un en-tête YAML \`verdict: pass\` (rien à corriger) ou \`verdict: fail\`.`,
			);
			return [`## Reviews\n\n${lines.join("\n")}`];
		}
	}
}

function blockedRecap({ task, config }: Loaded): string {
	const failed = task.history
		.filter(
			(h) =>
				h.step !== undefined &&
				h.outcome === "fail" &&
				h.detail?.endsWith("-reviews.md"),
		)
		.slice(-task.progress.failed_reviews)
		.map((h) => `- ${h.detail}`);
	return [
		"# Tâche bloquée",
		`${task.progress.failed_reviews} reviews en échec d'affilée (maximum : ${config.max_failed_reviews}). Présentez ce récap au développeur et demandez-lui s'il continue.`,
		`- Il continue : \`factory approve\`. Le compteur repart à zéro et la tâche reprend à l'étape ${task.progress.step}.\n- Il arrête : ne lancez plus rien, la tâche reste en l'état.`,
		`## Rapports des reviews\n\n${failed.join("\n")}`,
	].join("\n\n");
}

function reportSection(path: string): string {
	const text = existsSync(path)
		? readFileSync(path, "utf8").trimEnd()
		: "(rapport introuvable)";
	const lines = text.split("\n");
	const cut =
		lines.length > REPORT_TAIL ? `(${REPORT_TAIL} dernières lignes)\n\n` : "";
	return `## Rapport à corriger\n\nRapport complet : ${path}\n\n${cut}${lines.slice(-REPORT_TAIL).join("\n")}`;
}

function prSection(task: Task, config: Config): string {
	const modified = modifiedRepos(task, config);
	if (modified.length === 0) {
		return "## Repos modifiés\n\nAucun repo modifié : aucune PR à ouvrir. Lancez `factory done`.";
	}
	const list = modified.map((m) => `- ${m.name} : ${m.path}`).join("\n");
	const args = modified.map(() => "--pr <adresse>").join(" ");
	return `## Repos modifiés\n\nUne PR par repo, de ${task.branch} vers ${config.base_branch} :\n\n${list}\n\nQuand elles sont ouvertes : \`factory done ${args}\`, dans l'ordre de la liste.`;
}
