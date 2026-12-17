import { type Config, repoBaseBranch } from "./config";
import { commitsAhead } from "./git";
import type { Step } from "./process";
import type { Task } from "./state";

/** The PR step is the agent step `pr`: the agent opens the PRs, the CLI records their URLs. */
export function isPrStep(step: Step): boolean {
	return step.type === "agent" && step.target === "pr";
}

export interface ModifiedRepo {
	name: string;
	path: string;
	base: string;
}

/** Task repos whose branch has commits that are not on the base branch. */
export function modifiedRepos(task: Task, config: Config): ModifiedRepo[] {
	return task.worktrees
		.map((w) => ({
			name: w.path.split("/").at(-1) as string,
			path: w.path,
			base: repoBaseBranch(config, w.repo),
		}))
		.filter((m) => commitsAhead(m.path, m.base) > 0);
}

export function assertPrUrl(url: string): void {
	let ok = false;
	try {
		ok = ["http:", "https:"].includes(new URL(url).protocol);
	} catch {
		ok = false;
	}
	if (!ok) throw new Error(`invalid PR URL: ${url}`);
}
