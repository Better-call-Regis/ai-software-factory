import type { Config } from "./config";
import { commitsAhead } from "./git";
import type { Step } from "./process";
import type { Task } from "./state";

/** L'étape PR est l'étape agent `pr` : l'agent ouvre les PR, le CLI enregistre leurs adresses. */
export function isPrStep(step: Step): boolean {
	return step.type === "agent" && step.target === "pr";
}

export interface ModifiedRepo {
	name: string;
	path: string;
}

/** Repos de la tâche dont la branche a des commits absents de la branche d'origine. */
export function modifiedRepos(task: Task, config: Config): ModifiedRepo[] {
	return task.worktrees
		.filter((w) => commitsAhead(w.path, config.base_branch) > 0)
		.map((w) => ({ name: w.path.split("/").at(-1) as string, path: w.path }));
}

export function assertPrUrl(url: string): void {
	let ok = false;
	try {
		ok = ["http:", "https:"].includes(new URL(url).protocol);
	} catch {
		ok = false;
	}
	if (!ok) throw new Error(`adresse de PR invalide : ${url}`);
}
