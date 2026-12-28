import { existsSync, readdirSync, rmdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { runAlive } from "./commands/log";
import { type Config, repoBaseBranch } from "./config";
import {
	ignoredEntries,
	pruneWorktrees,
	removeWorktreeOnly,
	uncommittedCount,
	unpushedCount,
} from "./git";
import { table } from "./output";
import type { Progress } from "./process";
import { listTasks, type Task, updateTask } from "./state";
import { isInside } from "./task";

/** State of a PR as `gh` reports it; null when it could not be checked. */
export type PrState = (url: string) => "open" | "merged" | "closed" | null;

/** What removing one worktree of a task would lose. */
export interface WorktreeChanges {
	name: string;
	path: string;
	missing: boolean;
	uncommitted: number;
	unpushed: number;
	/** Git-ignored entries outside regenerable folders (spec: Definitions). */
	ignored: string[];
	/** Why the changes could not be read; the counts are then 0. */
	error?: string;
}

/** A task whose worktrees can likely be removed. */
export interface Candidate {
	task: Task;
	/** `PR merged`, `PR closed` or `inactive for <n> days`. */
	reason: string;
	changes: WorktreeChanges[];
}

/** Removal of one worktree of a task. */
export interface Removal {
	repo: string;
	path: string;
	ok: boolean;
	err: string;
}

const DAY = 24 * 60 * 60 * 1000;

/** Folders whose content can be regenerated: ignored entries in them are not reported. */
export const REGENERABLE: ReadonlySet<string> = new Set([
	"node_modules",
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".next",
	".nuxt",
	".turbo",
	".cache",
	".parcel-cache",
	".venv",
	"venv",
	"__pycache__",
	".pytest_cache",
	".mypy_cache",
	".gradle",
]);

/**
 * The ignored entries removal would lose: those outside regenerable folders. An entry is
 * dropped when one of its folder segments is regenerable: every segment but the last, and
 * the last too when the entry is a folder (`build/`), so a file named `build` is kept.
 */
export function keepIgnored(entries: string[]): string[] {
	return entries.filter((entry) => {
		// `build/` splits into ["build", ""] and `a/build` into ["a", "build"]: dropping
		// the last segment keeps the folders only.
		const folders = entry.split("/").slice(0, -1);
		return !folders.some((s) => REGENERABLE.has(s));
	});
}

/** Time all the `gh` calls of one lookup share: the PRs left then count as not checked. */
const GH_TIMEOUT_MS = 5_000;

/**
 * PR states from `gh pr view` (`FACTORY_GH_BIN` names another binary). A URL `gh`
 * cannot read (non-zero exit, unknown answer) gives null for that URL only. The calls
 * share one time budget, counting only the time spent in `gh`: once `gh` cannot be
 * started, a call runs out of time or the budget is spent, no other PR is asked, so a
 * start is never held up for long.
 */
export function ghPrState(
	env: Record<string, string | undefined> = process.env,
	timeoutMs = GH_TIMEOUT_MS,
): PrState {
	const bin = env.FACTORY_GH_BIN || "gh";
	let unavailable = false;
	let spent = 0;
	return (url) => {
		if (unavailable) return null;
		const left = timeoutMs - spent;
		if (left <= 0) {
			unavailable = true;
			return null;
		}
		const started = Date.now();
		try {
			const proc = Bun.spawnSync(
				[bin, "pr", "view", url, "--json", "state", "--jq", ".state"],
				{ stdin: "ignore", stderr: "ignore", timeout: left },
			);
			if (proc.exitedDueToTimeout) {
				unavailable = true;
				return null;
			}
			if (proc.exitCode !== 0) return null;
			const state = proc.stdout.toString().trim().toLowerCase();
			return state === "open" || state === "merged" || state === "closed"
				? state
				: null;
		} catch {
			unavailable = true;
			return null;
		} finally {
			spent += Date.now() - started;
		}
	};
}

/** Last activity of a task: older state files have no `updated_at`. */
function lastActivity(task: Task): string {
	return task.updated_at ?? task.created_at;
}

/** Reason the PR rule gives, or null when it does not apply (`unchecked`: a state was unknown). */
function prReason(
	prs: string[],
	prState: PrState,
): { reason: string | null; unchecked: boolean } {
	const states: ReturnType<PrState>[] = [];
	for (const url of prs) {
		const state = prState(url);
		// The PR rule is skipped for this task anyway: its other PRs are not asked.
		if (state === null) return { reason: null, unchecked: true };
		states.push(state);
	}
	if (states.some((s) => s === "open"))
		return { reason: null, unchecked: false };
	return {
		reason: states.every((s) => s === "merged") ? "PR merged" : "PR closed",
		unchecked: false,
	};
}

/**
 * The project's tasks whose worktrees can likely be removed (spec: Definitions).
 * `gh` is only asked about tasks that pass every other check and are not inactive yet.
 */
export function findCandidates(
	home: string,
	config: Config,
	options: { exclude?: string; now?: Date; prState?: PrState } = {},
): { candidates: Candidate[]; prUnchecked: boolean } {
	const now = (options.now ?? new Date()).getTime();
	const prState = options.prState ?? ghPrState();
	const delay = config.cleanup_after_days;
	const candidates: Candidate[] = [];
	let prUnchecked = false;
	for (const task of listTasks(home, config.project)) {
		if (task.project !== config.project || task.branch === options.exclude)
			continue;
		if (!task.worktrees.some((w) => existsSync(w.path))) continue;
		if (runAlive(task.run)) continue;
		// A clock that went back, or a `now` before the last update, counts as no idle time.
		const idle = Math.max(0, now - Date.parse(lastActivity(task)));
		let reason: string | null = null;
		if (idle >= delay * DAY) {
			reason = `inactive for ${Math.floor(idle / DAY)} days`;
		} else if (task.prs?.length) {
			const pr = prReason(task.prs, prState);
			reason = pr.reason;
			if (pr.unchecked) prUnchecked = true;
		}
		if (reason)
			candidates.push({ task, reason, changes: changesSummary(task, config) });
	}
	return { candidates, prUnchecked };
}

/** What each worktree of the task holds that removing it would lose. */
export function changesSummary(task: Task, config: Config): WorktreeChanges[] {
	return task.worktrees.map((w) => {
		const name = basename(w.path);
		const none = {
			name,
			path: w.path,
			uncommitted: 0,
			unpushed: 0,
			ignored: [] as string[],
		};
		if (!existsSync(w.path)) return { ...none, missing: true };
		try {
			return {
				...none,
				missing: false,
				uncommitted: uncommittedCount(w.path),
				unpushed: unpushedCount(w.path, repoBaseBranch(config, w.repo)),
				ignored: keepIgnored(ignoredEntries(w.path)),
			};
		} catch (e) {
			return {
				...none,
				missing: false,
				error: e instanceof Error ? e.message : String(e),
			};
		}
	});
}

const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;

/** `3 uncommitted files, 1 ignored file (.env), 2 commits not pushed`, or "" when there is nothing. */
function lost(
	uncommitted: number,
	ignored: string[],
	unpushed: number,
): string {
	const shown =
		ignored.slice(0, 3).join(", ") + (ignored.length > 3 ? ", …" : "");
	return [
		uncommitted > 0
			? plural(uncommitted, "uncommitted file", "uncommitted files")
			: "",
		ignored.length > 0
			? `${plural(ignored.length, "ignored file", "ignored files")} (${shown})`
			: "",
		unpushed > 0
			? plural(unpushed, "commit not pushed", "commits not pushed")
			: "",
	]
		.filter(Boolean)
		.join(", ");
}

/** `factory: 3 uncommitted files, 1 ignored file (.env), 2 commits not pushed`, `api: clean`, `api: missing` or `api: unknown (<why>)`. */
export function describeChanges(c: WorktreeChanges): string {
	if (c.missing) return `${c.name}: missing`;
	if (c.error) return `${c.name}: unknown (${c.error})`;
	return `${c.name}: ${lost(c.uncommitted, c.ignored, c.unpushed) || "clean"}`;
}

/** `⚠ will lose …` when removing would lose work, a warning when it is unknown, else "". */
export function warning(changes: WorktreeChanges[]): string {
	const what = lost(
		changes.reduce((n, c) => n + c.uncommitted, 0),
		changes.flatMap((c) => c.ignored),
		changes.reduce((n, c) => n + c.unpushed, 0),
	);
	return [
		what ? `⚠ will lose ${what}` : "",
		changes.some((c) => c.error)
			? "⚠ changes unknown: check before removing"
			: "",
	]
		.filter(Boolean)
		.join("; ");
}

const STATUS: Record<Progress["status"], string> = {
	active: "in progress",
	blocked: "blocked",
	done: "done",
};

function title(task: Task): string {
	if (task.title) return task.title;
	const line = task.request.split("\n")[0] ?? "";
	return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

/** Table of the candidates (AC-2, AC-3), and a line when PR states could not be checked. */
export function renderCandidates(
	candidates: Candidate[],
	prUnchecked: boolean,
): string {
	const rows = candidates.map((c) => [
		c.task.branch,
		title(c.task),
		STATUS[c.task.progress.status] ?? c.task.progress.status,
		c.reason,
		lastActivity(c.task).slice(0, 10),
		c.changes.map(describeChanges).join("; "),
		warning(c.changes),
	]);
	const parts = [
		table(
			[
				"Branch",
				"Title",
				"Status",
				"Why",
				"Last activity",
				"Changes",
				"Warning",
			],
			rows,
		),
	];
	if (prUnchecked)
		parts.push(
			"PR states could not be checked for some tasks (gh missing, slow, or a PR it cannot read): only inactivity was used for those tasks.",
		);
	return parts.join("\n\n");
}

/** Section added to the `factory start` output when there are candidates (AC-1 to AC-4). */
export function cleanupSection(
	candidates: Candidate[],
	prUnchecked: boolean,
): string {
	return [
		"## Worktrees to clean up",
		"These tasks' worktrees can likely be removed. Removing them keeps the branches and the tasks.",
		renderCandidates(candidates, prUnchecked),
		"Ask the developer which of these worktrees to remove: all, some, or none, showing the warnings. Then run `factory clean <branch> [<branch>…]` with the branches they chose; if they choose none, do nothing. Never choose for them. The new task can go on meanwhile.",
	].join("\n\n");
}

/**
 * Removes every worktree of the task (branches kept), then its folder and the parents
 * left empty. The caller records the removal with `recordRemoval` when every repo
 * succeeded, so a removal and a recording failure can be told apart.
 */
export function removeTaskWorktrees(home: string, task: Task): Removal[] {
	const removals = task.worktrees.map((w): Removal => {
		const repo = resolve(task.project_root, w.repo);
		const r = existsSync(w.path)
			? removeWorktreeOnly(repo, w.path)
			: pruneWorktrees(repo);
		return { repo, path: w.path, ...r };
	});
	removeEmptyFolders(task.task_dir, join(home, "worktrees", task.project));
	return removals;
}

/** Records in the task that its worktrees were removed (AC-10). */
export function recordRemoval(home: string, task: Task): void {
	updateTask(home, task.project, task.branch, (t) => ({
		worktrees_removed_at: new Date().toISOString(),
		history: [
			...t.history,
			{
				at: new Date().toISOString(),
				step: t.progress.step,
				outcome: "worktrees removed",
			},
		],
	}));
}

/** Removes `dir` and its parents while they are empty, up to `stop` (kept). */
function removeEmptyFolders(dir: string, stop: string): void {
	for (
		let current = dir;
		current !== stop && isInside(current, stop) && existsSync(current);
		current = dirname(current)
	) {
		if (readdirSync(current).length > 0) return;
		rmdirSync(current);
	}
}
