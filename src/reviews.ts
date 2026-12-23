import { readFileSync } from "node:fs";
import type { Step } from "./process";
import type { HistoryEntry } from "./state";
import { type Workflow, workflowFile } from "./workflow";

export type Review =
	| { id: string; kind: "script"; run: string }
	| {
			id: string;
			kind: "agent";
			/** Coding agent named by the reviews file; null: the project's (run.coding_agent), else claude-code. */
			agent: string | null;
			run: string;
			/** Values of `{level}` in the command, one per round; the last one stays. */
			levels?: string[];
			/** "changed": runs once in each repo the task changed, and a pass must list every changed file. */
			repos?: "changed";
	  };

const LEVEL = "{level}";

export class ReviewsError extends Error {
	override name = "ReviewsError";
}

const KEYS = ["id", "script", "agent", "command", "levels", "repos"];

export function parseReviews(text: string, file: string): Review[] {
	const fail = (message: string): never => {
		throw new ReviewsError(`${file}: ${message}`);
	};
	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text);
	} catch (e) {
		return fail(`invalid YAML (${(e as Error).message})`);
	}
	const list = (raw as { reviews?: unknown } | null)?.reviews;
	if (!Array.isArray(list)) return fail("the file must contain reviews");

	const ids = new Set<string>();
	return list.map((item, i): Review => {
		const data = (item ?? {}) as Record<string, unknown>;
		if (typeof data.id !== "string" || data.id === "")
			return fail(`reviews[${i}].id is required`);
		const id = data.id;
		if (ids.has(id)) fail(`duplicate id: ${id}`);
		ids.add(id);
		for (const key of Object.keys(data)) {
			if (!KEYS.includes(key)) fail(`review ${id}: unknown key: ${key}`);
		}
		const { script, agent, command, levels, repos } = data;
		if (script === undefined && command === undefined)
			fail(
				agent === undefined
					? `review ${id}: script or command is required`
					: `review ${id}: command is required for an agent review`,
			);
		if (script !== undefined && (agent !== undefined || command !== undefined))
			fail(`review ${id}: a script review takes no agent or command`);
		if (script !== undefined) {
			if (typeof script !== "string")
				fail(`review ${id}: script must be a string`);
			if (levels !== undefined)
				fail(`review ${id}: levels is only for an agent review`);
			if (repos !== undefined)
				fail(`review ${id}: repos is only for an agent review`);
			return { id, kind: "script", run: script as string };
		}
		if (agent !== undefined && typeof agent !== "string")
			return fail(`review ${id}: agent must be a string`);
		if (typeof command !== "string")
			return fail(`review ${id}: command is required for an agent review`);
		if (repos !== undefined && repos !== "changed")
			fail(`review ${id}: repos must be changed`);
		const perRepo = repos === "changed" ? { repos: "changed" as const } : {};
		const agentId = (agent as string | undefined) ?? null;
		const usesLevel = command.includes(LEVEL);
		if (levels === undefined) {
			if (usesLevel)
				fail(`review ${id}: the command uses ${LEVEL}, so levels is required`);
			return { id, kind: "agent", agent: agentId, run: command, ...perRepo };
		}
		if (
			!Array.isArray(levels) ||
			levels.length === 0 ||
			!levels.every((l) => typeof l === "string" && l !== "")
		)
			fail(`review ${id}: levels must be a non-empty list of strings`);
		if (!usesLevel)
			fail(`review ${id}: levels is set, so the command must use ${LEVEL}`);
		return {
			id,
			kind: "agent",
			agent: agentId,
			run: command,
			levels: levels as string[],
			...perRepo,
		};
	});
}

/** Command of a review for the given round (1 for the first): `{level}` takes that round's level, and the last level once the list runs out. */
export function reviewCommand(review: Review, round: number): string {
	if (review.kind !== "agent" || !review.levels) return review.run;
	const level =
		review.levels[Math.min(round, review.levels.length) - 1] ??
		review.levels[0];
	return review.run.replaceAll(LEVEL, level as string);
}

/** Round of a reviews step about to run: 1 + the rounds already finished since the developer's last feedback. */
export function reviewRound(history: HistoryEntry[], stepId: string): number {
	let rounds = 0;
	for (const entry of history) {
		if (entry.outcome === "feedback") rounds = 0;
		else if (
			entry.step === stepId &&
			(entry.outcome === "ok" || entry.outcome === "fail")
		)
			rounds++;
	}
	return rounds + 1;
}

/** Verdict of a review report written by the agent: YAML header `verdict: pass|fail`. */
export function readVerdict(file: string): "pass" | "fail" {
	return reviewedFiles(file).verdict;
}

/** Verdict of a review report, and the files its header says were reviewed (`reviewed:`). */
export function reviewedFiles(file: string): {
	verdict: "pass" | "fail";
	reviewed: string[];
} {
	const text = readFileSync(file, "utf8");
	const header = text.match(/^---\n([\s\S]*?)\n---/)?.[1];
	let data: { verdict?: unknown; reviewed?: unknown } = {};
	try {
		data = (header && (Bun.YAML.parse(header) as typeof data | null)) || {};
	} catch {
		// Without a readable header, there is no verdict.
	}
	const verdict = data.verdict;
	if (verdict !== "pass" && verdict !== "fail") {
		throw new ReviewsError(
			`${file}: the report header must give a verdict, and verdict must be pass or fail`,
		);
	}
	const reviewed = Array.isArray(data.reviewed) ? data.reviewed : [];
	return {
		verdict,
		reviewed: reviewed.map((f) => String(f).replace(/^\.\//, "")),
	};
}

/** Reviews of a reviews step, read from the workflow's file (or the default workflow's). */
export function loadReviews(workflow: Workflow, step: Step): Review[] {
	const file = workflowFile(workflow, step.target);
	return parseReviews(readFileSync(file, "utf8"), file);
}
