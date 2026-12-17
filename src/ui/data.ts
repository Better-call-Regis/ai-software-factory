import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { readSignal, type Signal } from "../commands/signal";
import { repoBaseBranch } from "../config";
import { type TaskCost, taskCost } from "../cost";
import type { Step } from "../process";
import { pendingReviewFile, reportsDir } from "../reports";
import { loadReviews, readVerdict } from "../reviews";
import { type HistoryEntry, listTasks, readTask, type Task } from "../state";
import { type Loaded, load } from "../task";
import { compareVersions } from "../update";

/** What a task waits for: the developer at a human step, an agent, or the developer after too many failed reviews. */
/** claude: Claude asks the developer something in Claude Code, at an agent step. */
export type Waiting = "human" | "agent" | "blocked" | "done" | "claude";

export interface TaskSummary {
	project: string;
	branch: string;
	request: string;
	step: string;
	/** Position of the current step, from 1. */
	step_index: number;
	step_count: number;
	waiting: Waiting;
	/** What Claude asks in Claude Code, when waiting is "claude". */
	claude: Signal | null;
	failed_reviews: number;
	max_failed_reviews: number;
	updated_at: string;
	prs: string[];
	/** Total API cost in dollars: finished tasks on the history list only. */
	total_cost?: number;
}

export interface UpdateState {
	current: string;
	latest: string | null;
	available: boolean;
	skills: string[];
	/** False when update checks are turned off (FACTORY_UPDATE_CHECK=off). */
	checks: boolean;
}

export interface UiState {
	update: UpdateState;
	/** Projects with tasks, open or finished. */
	projects: string[];
	/** Open tasks. */
	tasks: TaskSummary[];
	/** The 5 most recently finished tasks. */
	recent: TaskSummary[];
	/** How many tasks are finished in all. */
	finished: number;
}

export interface Document {
	name: string;
	path: string;
	/** Path inside the main worktree. */
	rel: string;
	content: string;
}

export interface WorktreeInfo {
	repo: string;
	path: string;
	/** Branch the worktree started from and is compared with. */
	base_branch: string;
	files: number;
	added: number;
	removed: number;
}

export interface ReviewInfo {
	id: string;
	kind: "script" | "agent";
	/** at-done: a script review, run by `factory done`; pending: the agent has not written its verdict yet. */
	state: "pass" | "fail" | "pending" | "at-done";
}

export interface TaskDetail extends TaskSummary {
	preset: string;
	base_branch: string;
	created_at: string;
	/** When the task reached its current step. */
	step_since: string;
	steps: { id: string; type: Step["type"] }[];
	current: Step;
	/** Destinations offered with feedback at this step (the human test). */
	goto: string[];
	feedback: Task["feedback"];
	specs_dir: string;
	/** specs_dir inside the main worktree. */
	specs_rel: string;
	documents: Document[];
	/** Document to read at a human step: the one written by the agent step before it. */
	review_document: string | null;
	/** What the developer does at a human step: validate a document, or test the feature by hand (a step with goto). */
	human: { kind: "validation" | "test"; title: string; approve: string } | null;
	plan_tasks: { id: string; text: string; done: boolean }[];
	worktrees: WorktreeInfo[];
	reviews: ReviewInfo[];
	reports: { name: string; path: string }[];
	history: HistoryEntry[];
	/** How many times each step ran, and how many of those runs failed (review rounds). */
	runs: Record<string, { count: number; failed: number }>;
	/** API cost from the Claude Code transcripts; null without a Claude folder. */
	cost: TaskCost | null;
	prs: string[];
}

export function updateState(info: {
	version: string;
	latest: string | null;
	skills: string[];
	checks?: boolean;
}): UpdateState {
	const newer =
		info.latest !== null && compareVersions(info.latest, info.version) > 0;
	return {
		current: info.version,
		latest: info.latest,
		available: newer || info.skills.length > 0,
		skills: info.skills,
		checks: info.checks ?? true,
	};
}

function summary(loaded: Loaded): TaskSummary {
	const { task, process, config } = loaded;
	const index = process.steps.findIndex((s) => s.id === task.progress.step);
	const step = process.steps[index];
	const waiting: Waiting =
		task.progress.status === "done"
			? "done"
			: task.progress.status === "blocked"
				? "blocked"
				: step?.type === "human"
					? "human"
					: "agent";
	const raw =
		waiting === "agent"
			? readSignal(loaded.home, task.project, task.branch)
			: null;
	// A signal left from another step is stale.
	const claude = raw && raw.step === task.progress.step ? raw : null;
	return {
		project: task.project,
		branch: task.branch,
		request: task.request,
		step: task.progress.step,
		step_index: index + 1,
		step_count: process.steps.length,
		waiting: claude ? "claude" : waiting,
		claude,
		failed_reviews: task.progress.failed_reviews,
		max_failed_reviews: config.max_failed_reviews,
		updated_at: task.updated_at,
		prs: task.prs ?? [],
	};
}

/** Open tasks of every project, for the menu and the home screen. */
export function uiState(
	home: string,
	info: {
		version: string;
		latest: string | null;
		skills: string[];
		checks?: boolean;
		claudeDir?: string;
	},
): UiState {
	const all = listTasks(home);
	const tasks = summaries(
		all.filter((t) => t.progress.status !== "done"),
		home,
	);
	const done = pastTasks(home, { all, claudeDir: info.claudeDir });
	const projects = [...new Set(all.map((t) => t.project))].sort();
	return {
		update: updateState(info),
		projects,
		tasks,
		recent: done.slice(0, 5),
		finished: done.length,
	};
}

function summaries(tasks: Task[], home: string): TaskSummary[] {
	const out: TaskSummary[] = [];
	for (const task of tasks) {
		try {
			out.push(summary(load(task, home)));
		} catch {
			// a task whose project or preset can no longer be read is left out
		}
	}
	return out;
}

function runs(task: Task): TaskDetail["runs"] {
	const out: TaskDetail["runs"] = {};
	for (const h of task.history) {
		const r = out[h.step] ?? { count: 0, failed: 0 };
		r.count++;
		if (h.outcome === "fail") r.failed++;
		out[h.step] = r;
	}
	return out;
}

/** Finished tasks, most recently finished first, with their API cost. */
export function pastTasks(
	home: string,
	options: { claudeDir?: string; all?: Task[] } = {},
): TaskSummary[] {
	const all = options.all ?? listTasks(home);
	const done = all.filter((t) => t.progress.status === "done");
	const list = summaries(done, home);
	if (options.claudeDir) {
		const claude = options.claudeDir;
		for (const s of list) {
			const t = done.find(
				(d) => d.project === s.project && d.branch === s.branch,
			);
			if (!t) continue;
			const cost = taskCost(claude, t);
			// No session found: unknown, not free.
			if (cost.sessions > 0) s.total_cost = cost.total;
		}
	}
	return list;
}

const DOC_ORDER = ["spec.md", "plan.md", "test-plan.md"];

function documents(dir: string, root: string): Document[] {
	if (!existsSync(dir)) return [];
	const names = readdirSync(dir).filter((f) => f.endsWith(".md"));
	const rank = (n: string) => {
		const i = DOC_ORDER.indexOf(n);
		return i === -1 ? DOC_ORDER.length : i;
	};
	return names
		.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
		.map((name) => ({
			name,
			path: join(dir, name),
			rel: relative(root, join(dir, name)),
			content: readFileSync(join(dir, name), "utf8"),
		}));
}

/** Checkbox lines of the plan: `- [x] T1 text`. */
export function planTasks(text: string): TaskDetail["plan_tasks"] {
	const tasks: TaskDetail["plan_tasks"] = [];
	for (const line of text.split("\n")) {
		const m = line.match(
			/^\s*[-*]\s+\[([ xX])\]\s+(?:\*\*)?(T\d+)(?:\*\*)?:?\s+(.*)$/,
		);
		if (m)
			tasks.push({
				id: m[2] as string,
				text: (m[3] as string).trim(),
				done: m[1] !== " ",
			});
	}
	return tasks;
}

/** Changes of the worktree against the base branch, uncommitted ones included. */
function diffStat(path: string, base: string) {
	const proc = Bun.spawnSync(["git", "diff", "--shortstat", base], {
		cwd: path,
		stderr: "ignore",
	});
	const out = proc.exitCode === 0 ? proc.stdout.toString() : "";
	const n = (re: RegExp) => Number(out.match(re)?.[1] ?? 0);
	return {
		files: n(/(\d+) files? changed/),
		added: n(/(\d+) insertions?/),
		removed: n(/(\d+) deletions?/),
	};
}

function reviews(loaded: Loaded, step: Step): ReviewInfo[] {
	if (step.type !== "reviews") return [];
	const { home, config, task, preset } = loaded;
	return loadReviews(preset, step).map((r) => {
		if (r.kind === "script")
			return { id: r.id, kind: "script", state: "at-done" };
		const file = pendingReviewFile(home, config, task, r.id);
		let state: ReviewInfo["state"] = "pending";
		if (existsSync(file)) {
			try {
				state = readVerdict(file);
			} catch {
				state = "pending";
			}
		}
		return { id: r.id, kind: "agent", state };
	});
}

/** Everything the task screen shows, read from the state, the worktrees and the reports. */
export function taskDetail(
	home: string,
	project: string,
	branch: string,
	claudeDir?: string,
): TaskDetail | null {
	const task = readTask(home, project, branch);
	if (!task) return null;
	const loaded = load(task, home);
	const { process, config, preset } = loaded;
	const current = process.steps.find((s) => s.id === task.progress.step);
	if (!current) return null;

	const main = task.worktrees.find((w) => w.repo === ".") ?? task.worktrees[0];
	const specsDir = main
		? join(main.path, config.specs_dir, task.branch.replaceAll("/", "-"))
		: "";
	const docs = main && specsDir ? documents(specsDir, main.path) : [];

	let review: string | null = null;
	if (current.type === "human") {
		const index = process.steps.indexOf(current);
		const before = process.steps
			.slice(0, index)
			.reverse()
			.find((s) => s.type === "agent");
		const name = before ? `${before.id}.md` : null;
		review = docs.some((d) => d.name === name) ? name : null;
	}
	const plan = docs.find((d) => d.name === "plan.md");

	const dir = reportsDir(home, config, task);
	const reports = existsSync(dir)
		? readdirSync(dir)
				.filter((f) => /^\d+-.*\.md$/.test(f))
				.sort()
				.map((name) => ({ name, path: join(dir, name) }))
		: [];

	return {
		...summary(loaded),
		preset: preset.name,
		base_branch: [
			...new Set(task.worktrees.map((w) => repoBaseBranch(config, w.repo))),
		].join(", "),
		created_at: task.created_at,
		step_since: task.history.at(-1)?.at ?? task.created_at,
		steps: process.steps.map((s) => ({ id: s.id, type: s.type })),
		current,
		goto: current.goto ?? [],
		feedback: task.feedback ?? null,
		specs_dir: specsDir,
		specs_rel: main ? relative(main.path, specsDir) : "",
		documents: docs,
		review_document: review,
		human:
			current.type !== "human"
				? null
				: current.goto
					? {
							kind: "test",
							title: "Test the feature",
							approve: "Everything works",
						}
					: (() => {
							const label = review
								? `Approve ${review.replace(/\.md$/, "")}`
								: `Approve ${current.id}`;
							return {
								kind: "validation" as const,
								title: label,
								approve: label,
							};
						})(),
		plan_tasks: plan ? planTasks(plan.content) : [],
		worktrees: task.worktrees.map((w) => {
			const base = repoBaseBranch(config, w.repo);
			return {
				repo: w.repo,
				path: w.path,
				base_branch: base,
				...diffStat(w.path, base),
			};
		}),
		reviews: reviews(loaded, current),
		reports,
		history: task.history,
		runs: runs(task),
		cost: claudeDir ? taskCost(claudeDir, task) : null,
		prs: task.prs ?? [],
	};
}
