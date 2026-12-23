import { readFileSync } from "node:fs";
import { repoBaseBranch } from "./config";
import { changedFiles } from "./git";
import type { Step } from "./process";
import { pendingReviewFile } from "./reports";
import {
	loadReviews,
	type Review,
	reviewCommand,
	reviewedFiles,
	reviewRound,
} from "./reviews";
import type { Loaded } from "./task";

/** One run of an agent review: the whole task, or one of its changed repos. */
export interface AgentReviewRun {
	/** The review's id, followed by `@<repo>` when it runs per repo. */
	id: string;
	kind: "agent";
	review: Review & { kind: "agent" };
	/** Command with this round's level. */
	command: string;
	cwd: string;
	/** Where the reviewer writes its report. */
	report: string;
	/** Files a pass must cover; null: the review does not run per repo. */
	files: string[] | null;
	/** Branch the files are compared with. */
	base: string | null;
}

export type ReviewRun =
	AgentReviewRun | { id: string; kind: "script"; run: string };

/** What a reviews step runs now: a review with `repos: changed` runs once in each repo the task changed, or once in the main worktree when none changed. */
export function reviewRuns(
	{ home, config, task, workflow }: Loaded,
	step: Step,
): ReviewRun[] {
	const round = reviewRound(task.history, step.id);
	const main = (task.worktrees[0] ?? { path: task.task_dir }).path;
	let changed: { path: string; base: string; files: string[] }[] | null = null;
	const changedRepos = () => {
		changed ??= task.worktrees
			.map(({ path, repo }) => {
				const base = repoBaseBranch(config, repo);
				return { path, base, files: changedFiles(path, base) };
			})
			.filter((r) => r.files.length > 0);
		return changed;
	};
	return loadReviews(workflow, step).flatMap((review): ReviewRun[] => {
		if (review.kind === "script") return [review];
		const agentRun = (
			id: string,
			cwd: string,
			files: string[] | null,
			base: string | null,
		): AgentReviewRun => ({
			id,
			kind: "agent",
			review,
			command: reviewCommand(review, round),
			cwd,
			report: pendingReviewFile(home, config, task, id),
			files,
			base,
		});
		const repos = review.repos ? changedRepos() : [];
		if (repos.length === 0) return [agentRun(review.id, main, null, null)];
		return repos.map((r) =>
			agentRun(
				`${review.id}@${r.path.split("/").at(-1)}`,
				r.path,
				r.files,
				r.base,
			),
		);
	});
}

/** Changed files that a passing report does not say it reviewed. A fail needs none: the step runs again anyway. */
export function unreviewed(run: AgentReviewRun): string[] {
	if (!run.files) return [];
	const { verdict, reviewed } = reviewedFiles(run.report);
	if (verdict === "fail") return [];
	const seen = new Set(reviewed);
	return run.files.filter((f) => !seen.has(f));
}

const SHOWN = 20;

/** "2 changed files: a.ts, b.ts", cut to the first ones. */
export function fileCount(files: string[]): string {
	const more = files.length > SHOWN ? `, and ${files.length - SHOWN} more` : "";
	return `${files.length} changed file${files.length > 1 ? "s" : ""}: ${files.slice(0, SHOWN).join(", ")}${more}`;
}

export function incompletePass(run: AgentReviewRun, left: string[]): string {
	return `${run.report}: the verdict is pass, but reviewed leaves out ${fileCount(left)}`;
}

/** Whether the report of this run can close the step: its header is right and a pass covers every file. */
export function isComplete(run: AgentReviewRun): boolean {
	try {
		return unreviewed(run).length === 0;
	} catch {
		return false;
	}
}

/** Text of a report, without its header. */
export function reportBody(file: string): string {
	return readFileSync(file, "utf8")
		.replace(/^---\n[\s\S]*?\n---\n?/, "")
		.trim();
}
