import { readFileSync, rmSync } from "node:fs";
import { describeStep } from "../describe";
import type { HeaderValue } from "../output";
import { assertPrUrl, isPrStep, modifiedRepos } from "../pr";
import { advance, findStep, type Progress, type Step } from "../process";
import {
	pendingReviewFile,
	reportExists,
	reportsDir,
	scriptSection,
	writeReport,
} from "../reports";
import { loadReviews, type Review, readVerdict } from "../reviews";
import { runScript } from "../runner";
import { type HistoryEntry, saveTask, type Task } from "../state";
import { type Ctx, type Loaded, resolveTask, TaskError } from "../task";

const MAX_CHAINED_STEPS = 50;

interface Outcome {
	ok: boolean;
	report: string;
}

/** Closes the current step, runs the scripts and reviews that follow, and returns what comes next. */
export function done(ctx: Ctx, branch?: string, prs: string[] = []): string {
	const loaded = resolveTask(ctx, branch);
	const { config, process } = loaded;
	const task = loaded.task;
	const history: HistoryEntry[] = [];
	let progress: Progress = task.progress;
	let last: { step: string; outcome: string } | null = null;
	let report = task.last_report;
	let feedback = task.feedback ?? null;

	const current = findStep(process, progress.step);
	if (current.type === "human") {
		throw new TaskError(
			`${current.id} is a human step: use factory approve or factory feedback`,
		);
	}
	let recordedPrs = task.prs;
	if (prs.length > 0 && !isPrStep(current)) {
		throw new TaskError("--pr is only accepted at the pr step");
	}
	if (isPrStep(current)) {
		const modified = modifiedRepos(task, config);
		if (prs.length !== modified.length) {
			const names = modified.map((m) => m.name).join(", ");
			throw new TaskError(
				`the pr step expects one URL per PR: ${modified.length} changed repos (${names}), ${prs.length} URL(s) received. Pass them with --pr <url>`,
			);
		}
		for (const url of prs) {
			try {
				assertPrUrl(url);
			} catch (e) {
				throw new TaskError((e as Error).message);
			}
		}
		recordedPrs = prs;
	}
	if (current.type === "agent") {
		history.push({
			at: now(),
			step: current.id,
			outcome: "ok",
			...(prs.length > 0 ? { detail: prs.join(" ") } : {}),
		});
		progress = advance(process, progress, "ok", config.max_failed_reviews);
		last = { step: current.id, outcome: "ok" };
		report = null;
		feedback = null;
	}

	for (let i = 0; progress.status === "active"; i++) {
		if (i >= MAX_CHAINED_STEPS)
			throw new TaskError(
				"too many chained steps: check the process's on_fail entries",
			);
		const step = findStep(process, progress.step);
		let result: Outcome;
		if (step.type === "script") {
			result = runScriptStep(loaded, step);
		} else if (step.type === "reviews") {
			const reviews = loadReviews(loaded.preset, step);
			const missing = reviews.filter(
				(r) =>
					r.kind === "agent" &&
					!reportExists(pendingReviewFile(ctx.home, config, task, r.id)),
			);
			// Reached from another step: hand back to the agent for its reviews.
			if (missing.length > 0 && step.id !== current.id) break;
			const [first] = missing;
			if (first) {
				throw new TaskError(
					`report of review ${first.id} is missing: ${pendingReviewFile(ctx.home, config, task, first.id)}`,
				);
			}
			result = runReviews(loaded, reviews);
		} else {
			break;
		}
		const outcome = result.ok ? "ok" : "fail";
		history.push({ at: now(), step: step.id, outcome, detail: result.report });
		progress = advance(process, progress, outcome, config.max_failed_reviews);
		last = { step: step.id, outcome };
		report = result.ok ? null : result.report;
	}

	const saved = saveTask(ctx.home, {
		...task,
		progress,
		last_report: report,
		feedback,
		...(recordedPrs ? { prs: recordedPrs } : {}),
		history: [...task.history, ...history],
	});
	const extra: Record<string, HeaderValue> = last
		? { last_step: last.step, last_outcome: last.outcome }
		: {};
	return describeStep({ ...loaded, task: saved }, extra);
}

function now(): string {
	return new Date().toISOString();
}

function env(task: Task, step: string): Record<string, string> {
	return {
		FACTORY_PROJECT: task.project,
		FACTORY_BRANCH: task.branch,
		FACTORY_TASK_DIR: task.task_dir,
		FACTORY_STEP: step,
		FACTORY_WORKTREES: task.worktrees.map((w) => w.path).join(":"),
	};
}

function mainWorktree(task: Task): string {
	return (task.worktrees[0] ?? { path: task.task_dir }).path;
}

function runScriptStep({ home, config, task }: Loaded, step: Step): Outcome {
	const r = runScript(step.target, mainWorktree(task), env(task, step.id));
	const content = `# Report: ${step.id}\n\nDate: ${now()}\n${scriptSection(step.target, r.code, r.output)}`;
	return {
		ok: r.ok,
		report: writeReport(reportsDir(home, config, task), step.id, content),
	};
}

/** Runs the script reviews, reads the agent reviews' verdicts, writes one combined report. */
function runReviews(
	{ home, config, task }: Loaded,
	reviews: Review[],
): Outcome {
	const rows: string[] = [];
	const sections: string[] = [];
	const pending: string[] = [];
	for (const review of reviews) {
		let ok: boolean;
		if (review.kind === "script") {
			const r = runScript(
				review.run,
				mainWorktree(task),
				env(task, `review:${review.id}`),
			);
			ok = r.ok;
			sections.push(
				`## ${review.id}\n\n${scriptSection(review.run, r.code, r.output)}`,
			);
		} else {
			const file = pendingReviewFile(home, config, task, review.id);
			ok = readVerdict(file) === "pass";
			const body = readFileSync(file, "utf8")
				.replace(/^---\n[\s\S]*?\n---\n?/, "")
				.trim();
			sections.push(
				`## ${review.id}\n\nCommand: \`${review.run}\` (agent ${review.agent})\n\n${body}`,
			);
			pending.push(file);
		}
		rows.push(`| ${review.id} | ${ok ? "pass" : "fail"} |`);
	}
	const ok = rows.every((r) => r.endsWith("pass |"));
	const content = [
		"# Report: reviews",
		`Date: ${now()}\nResult: ${ok ? "pass" : "fail"}`,
		["| Review | Result |", "| --- | --- |", ...rows].join("\n"),
		...sections,
	].join("\n\n");
	const report = writeReport(
		reportsDir(home, config, task),
		"reviews",
		content,
	);
	// Each round of reviews needs a fresh report from the agent.
	for (const file of pending) rmSync(file);
	return { ok, report };
}
