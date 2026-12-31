import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { readAgent } from "../agent";
import { chooseAgent } from "../coding-agents";
import { currentRuns, runAlive, silentMinutes } from "../commands/log";
import { reviewAgent } from "../commands/run";
import { readSignal, type Signal } from "../commands/signal";
import { repoBaseBranch } from "../config";
import { lastActivity, type TaskCost, taskCost } from "../cost";
import { destinationPending } from "../describe";
import type { Step } from "../process";
import { pendingQuestions } from "../questions";
import { cutScriptOutputs, reportsDir } from "../reports";
import { reviewRuns } from "../review-runs";
import { loadReviews, readVerdict } from "../reviews";
import {
	type AgentRun,
	type HistoryEntry,
	listTasks,
	type Question,
	readTask,
	type Task,
} from "../state";
import { type Loaded, load, requireConfig } from "../task";
import { taskTitle } from "../title";
import { compareVersions } from "../update";
import { WorkflowError } from "../workflow";
import type { AgentApp } from "./apps";

/** What a task waits for: the developer at a human step, an agent, or the developer after too many failed reviews. */
/** claude: Claude asks the developer something in Claude Code, at an agent step. */
/** question: a subagent of factory run asked the developer with `factory ask`. */
export type Waiting =
	"human" | "agent" | "blocked" | "done" | "claude" | "question";

export interface TaskSummary {
	project: string;
	branch: string;
	/** Short title: the one chosen at start, or one cut from the request. */
	title: string;
	request: string;
	step: string;
	/** Position of the current step, from 1. */
	step_index: number;
	step_count: number;
	waiting: Waiting;
	/** What Claude asks in Claude Code, when waiting is "claude". */
	claude: Signal | null;
	/** Oldest question a subagent waits on, when waiting is "question". */
	question: Question | null;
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
	/** Coding agents the page can open on a new session. */
	apps: AgentApp[];
	/** Open tasks that cannot be shown, each with its project, branch and why. */
	problems?: Problem[];
}

/** An open task that cannot be shown. */
export interface Problem {
	project: string;
	branch: string;
	error: string;
}

export interface Document {
	name: string;
	path: string;
	/** Path inside the main worktree. */
	rel: string;
	content: string;
	/** How the task changed it against the repo's base branch; null when unchanged. */
	change: "added" | "modified" | null;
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
	/** File name of the report the agent wrote, once it gives a verdict. */
	report?: string;
}

/** A report opened in the dashboard. */
export interface Report {
	name: string;
	path: string;
	content: string;
}

export interface StepInfo {
	id: string;
	type: Step["type"];
	/** Who does it: a coding agent's name, "script" or "you". */
	who: string;
	/** Step a failure goes back to. */
	on_fail?: string;
}

export interface TaskDetail extends TaskSummary {
	workflow: string;
	base_branch: string;
	created_at: string;
	/** When the task reached its current step. */
	step_since: string;
	steps: StepInfo[];
	current: Step;
	/** Destinations offered with feedback at this step (the human test). */
	goto: string[];
	feedback: Task["feedback"];
	specs_dir: string;
	/** specs_dir inside the main worktree. */
	specs_rel: string;
	documents: Document[];
	/** Factory's documents not written yet; empty when the project uses its own spec layout. */
	expected_documents: string[];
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
	/** Subagents of `factory run` at work, or the latest one, with the end of their logs; empty when none ran. */
	agent_runs: (AgentRun & {
		running: boolean;
		/** Minutes since it last wrote to its log. */
		silent: number;
		/** The coding agent's name. */
		who: string;
		lines: string[];
	})[];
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

/** Claude went on working after this signal: a background task woke it, with no prompt to clear it. */
const STALE_AFTER = 2_000;

function summary(loaded: Loaded, claudeDir?: string): TaskSummary {
	const { task, process, config } = loaded;
	const index = process.steps.findIndex((s) => s.id === task.progress.step);
	const step = process.steps[index];
	const waiting: Waiting =
		task.progress.status === "done"
			? "done"
			: task.progress.status === "blocked"
				? "blocked"
				: step?.type === "human" && !destinationPending(task, step)
					? "human"
					: "agent";
	const raw =
		waiting === "agent"
			? readSignal(loaded.home, task.project, task.branch)
			: null;
	// A signal left from another step is stale.
	const stale =
		raw !== null &&
		raw.kind !== "question" &&
		claudeDir !== undefined &&
		lastActivity(claudeDir, task) > Date.parse(raw.at) + STALE_AFTER;
	const current = raw && raw.step === task.progress.step && !stale ? raw : null;
	// Claude ends its turn while factory run works in the background: nobody is waited for.
	const claude =
		current?.kind === "stop" && runAlive(task.run) ? null : current;
	const question =
		task.progress.status === "done"
			? null
			: (pendingQuestions(task)[0] ?? null);
	return {
		project: task.project,
		branch: task.branch,
		title: taskTitle(task),
		request: task.request,
		step: task.progress.step,
		step_index: index + 1,
		step_count: process.steps.length,
		waiting: question ? "question" : claude ? "claude" : waiting,
		claude,
		question,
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
		apps?: AgentApp[];
	},
): UiState {
	const all = listTasks(home);
	const problems: Problem[] = [];
	const tasks = summaries(
		all.filter((t) => t.progress.status !== "done"),
		home,
		info.claudeDir,
		problems,
	);
	const done = pastTasks(home, { all, claudeDir: info.claudeDir });
	const projects = [...new Set(all.map((t) => t.project))].sort();
	return {
		update: updateState(info),
		projects,
		tasks,
		recent: done.slice(0, 5),
		finished: done.length,
		apps: info.apps ?? [],
		problems,
	};
}

/**
 * Loads a task to show it. A done task whose workflow is gone (uninstalled), or no
 * longer the one it ran (a default changed by hand before it was pinned), still shows:
 * its steps are those of its history, in the order they first ran.
 */
function loadForUi(task: Task, home: string): Loaded {
	let loaded: Loaded;
	try {
		loaded = load(task, home);
	} catch (e) {
		if (task.progress.status !== "done" || !(e instanceof WorkflowError))
			throw e;
		return fromHistory(task, home);
	}
	if (
		task.progress.status === "done" &&
		!loaded.process.steps.some((s) => s.id === task.progress.step)
	)
		return fromHistory(task, home);
	return loaded;
}

function fromHistory(task: Task, home: string): Loaded {
	const config = requireConfig(task.project_root);
	const ids = [
		...new Set([...task.history.map((h) => h.step), task.progress.step]),
	];
	return {
		home,
		task,
		config,
		workflow: {
			name: task.workflow,
			dir: "",
			process: "",
			reviews: "",
			agents: {},
		},
		// The step types are not recorded: shown as plain steps.
		process: { steps: ids.map((id) => ({ id, type: "agent", target: "" })) },
	};
}

function summaries(
	tasks: Task[],
	home: string,
	claudeDir?: string,
	problems?: Problem[],
): TaskSummary[] {
	const out: TaskSummary[] = [];
	for (const task of tasks) {
		try {
			out.push(summary(loadForUi(task, home), claudeDir));
		} catch (e) {
			// a task whose project or workflow can no longer be read is left out, and named
			problems?.push({
				project: task.project,
				branch: task.branch,
				error: (e as Error).message,
			});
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

type Change = "added" | "modified";

function gitOut(cwd: string, args: string[]): string | null {
	const proc = Bun.spawnSync(["git", ...args], { cwd, stderr: "ignore" });
	return proc.exitCode === 0 ? proc.stdout.toString() : null;
}

/** Files under `dir` that the worktree added or modified against `base`, committed or not. */
function changedFiles(
	worktree: string,
	base: string,
	dir: string,
): Map<string, Change> {
	const changes = new Map<string, Change>();
	const rel = relative(worktree, dir) || ".";
	const fork = gitOut(worktree, ["merge-base", base, "HEAD"])?.trim();
	const diff = fork
		? gitOut(worktree, [
				"diff",
				"--name-status",
				"--no-renames",
				fork,
				"--",
				rel,
			])
		: null;
	for (const line of (diff ?? "").split("\n")) {
		const [status, file] = line.split("\t");
		if (!file) continue;
		if (status === "A") changes.set(join(worktree, file), "added");
		if (status === "M") changes.set(join(worktree, file), "modified");
	}
	const untracked = gitOut(worktree, [
		"ls-files",
		"--others",
		"--exclude-standard",
		"--",
		rel,
	]);
	for (const file of (untracked ?? "").split("\n").filter(Boolean)) {
		changes.set(join(worktree, file), "added");
	}
	return changes;
}

function readText(path: string): string | null {
	if (!existsSync(path) || !statSync(path).isFile()) return null;
	const text = readFileSync(path, "utf8");
	return text.includes("\0") ? null : text;
}

interface SpecDocuments {
	documents: Document[];
	/** Documents outside factory's own task folder: the project's own layout. */
	own: Document[];
	specs_dir: string;
	specs_rel: string;
	expected: string[];
}

/** Factory's task folder, plus every other spec file the task added or modified. */
function specDocuments(
	worktree: string,
	base: string,
	specsRoot: string,
	taskFolder: string,
	plansRoot: string | null,
): SpecDocuments {
	const changes = changedFiles(worktree, base, specsRoot);
	if (plansRoot)
		for (const [path, change] of changedFiles(worktree, base, plansRoot))
			changes.set(path, change);
	const doc = (path: string, name: string): Document | null => {
		const content = readText(path);
		if (content === null) return null;
		return {
			name,
			path,
			rel: relative(worktree, path),
			content,
			change: changes.get(path) ?? null,
		};
	};
	const rank = (n: string) => {
		const i = DOC_ORDER.indexOf(n);
		return i === -1 ? DOC_ORDER.length : i;
	};
	const folder = existsSync(taskFolder)
		? readdirSync(taskFolder)
				.filter((f) => f.endsWith(".md"))
				.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
				.map((name) => doc(join(taskFolder, name), name))
				.filter((d): d is Document => d !== null)
		: [];
	const own = [...changes.keys()]
		.filter((path) => !path.startsWith(`${taskFolder}/`))
		.map((path) =>
			doc(
				path,
				path.startsWith(`${specsRoot.replace(/\/$/, "")}/`)
					? relative(specsRoot, path)
					: relative(worktree, path),
			),
		)
		.filter((d): d is Document => d !== null)
		.sort(
			(a, b) =>
				(a.change === "added" ? 0 : 1) - (b.change === "added" ? 0 : 1) ||
				a.name.localeCompare(b.name),
		);
	const ownLayout = own.length > 0;
	const shown = ownLayout ? specsRoot : taskFolder;
	return {
		documents: [...folder, ...own],
		own,
		specs_dir: shown,
		specs_rel: relative(worktree, shown),
		expected: ownLayout
			? []
			: DOC_ORDER.filter((n) => !folder.some((d) => d.name === n)),
	};
}

/** When a step last started, in ms: the history entry before its last run, or the task's start. */
function stepStart(task: Task, stepId: string): number {
	const i = task.history.findLastIndex((h) => h.step === stepId);
	const at = i > 0 ? task.history[i - 1]?.at : task.created_at;
	return Date.parse(at ?? task.created_at);
}

/** Newest added document, else newest modified one; only those written since `since` (ms) when given. */
function newest(docs: Document[], since = 0): string | null {
	const pick = (change: Change) =>
		docs
			.filter((d) => d.change === change && statSync(d.path).mtimeMs >= since)
			.sort((a, b) => statSync(b.path).mtimeMs - statSync(a.path).mtimeMs)[0];
	return (pick("added") ?? pick("modified"))?.name ?? null;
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
	let runs: { id: string; kind: "script" | "agent"; report?: string }[];
	try {
		runs = reviewRuns(loaded, step);
	} catch {
		// A base branch renamed or deleted must not keep the task from opening.
		runs = loadReviews(loaded.workflow, step).map(({ id, kind }) => ({
			id,
			kind,
		}));
	}
	return runs.map((r) => {
		if (r.kind === "script")
			return { id: r.id, kind: "script", state: "at-done" };
		let state: ReviewInfo["state"] = "pending";
		if (r.report && existsSync(r.report)) {
			try {
				state = readVerdict(r.report);
			} catch {
				state = "pending";
			}
		}
		return {
			id: r.id,
			kind: "agent",
			state,
			...(r.report && state !== "pending"
				? { report: basename(r.report) }
				: {}),
		};
	});
}

const AGENT_NAMES: Record<string, string> = {
	"claude-code": "Claude Code",
	codex: "Codex",
	opencode: "OpenCode",
};
const agentName = (id: string) => AGENT_NAMES[id] ?? id;

/** Who does a step: the coding agent that last ran it, else the one the workflow and the config choose. */
function whoDoes(loaded: Loaded, step: Step): string {
	const { task, config, workflow } = loaded;
	if (step.type === "human") return "you";
	if (step.type === "script") return "script";
	const ran = task.agent_runs?.findLast((r) => r.step === step.id);
	if (ran) return agentName(ran.coding_agent);
	try {
		if (step.type === "agent") {
			const file = workflow.agents[step.target];
			if (!file) return "agent";
			const { meta } = readAgent(file);
			return agentName(chooseAgent(config, step.target, meta, file).agent.id);
		}
		const agents = loadReviews(workflow, step).flatMap((r) =>
			r.kind === "agent"
				? [agentName(reviewAgent(config, r, workflow.dir).agent.id)]
				: [],
		);
		return [...new Set(agents)].join(", ") || "script";
	} catch {
		// An unknown coding agent is reported when its step runs, not here.
		return "agent";
	}
}

/** Lines kept of each script's output: a full test run writes megabytes. */
const REPORT_LINES = 500;

/**
 * One report of the task by file name: a numbered one, or a reviewer's own.
 * Read when the developer opens it: the task screen, polled, only lists them.
 */
export function taskReport(
	home: string,
	project: string,
	branch: string,
	name: string,
): Report | null {
	const task = readTask(home, project, branch);
	if (!task) return null;
	const dir = reportsDir(home, requireConfig(task.project_root), task);
	// Only a name found in the folder: the request never makes a path.
	if (!existsSync(dir) || !readdirSync(dir).includes(name)) return null;
	if (!/^(\d+|review)-.*\.md$/.test(name)) return null;
	const path = join(dir, name);
	const content = cutScriptOutputs(readFileSync(path, "utf8"), REPORT_LINES);
	return { name, path, content };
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
	const loaded = loadForUi(task, home);
	const { process, config, workflow } = loaded;
	const current = process.steps.find((s) => s.id === task.progress.step);
	if (!current) return null;

	const main = task.worktrees.find((w) => w.repo === ".") ?? task.worktrees[0];
	const specs =
		main && existsSync(main.path)
			? specDocuments(
					main.path,
					repoBaseBranch(config, main.repo),
					join(main.path, config.specs_dir),
					join(main.path, config.specs_dir, task.branch.replaceAll("/", "-")),
					config.plans_dir ? join(main.path, config.plans_dir) : null,
				)
			: null;
	const docs = specs?.documents ?? [];

	let review: string | null = null;
	if (current.type === "human") {
		const index = process.steps.indexOf(current);
		const before = process.steps
			.slice(0, index)
			.reverse()
			.find((s) => s.type === "agent");
		const name = before ? `${before.id}.md` : null;
		review = docs.some((d) => d.name === name)
			? name
			: specs && specs.own.length > 0 && before
				? (newest(specs.own, stepStart(task, before.id)) ?? newest(specs.own))
				: null;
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
		...summary(loaded, claudeDir),
		workflow: workflow.name,
		base_branch: [
			...new Set(task.worktrees.map((w) => repoBaseBranch(config, w.repo))),
		].join(", "),
		created_at: task.created_at,
		step_since: task.history.at(-1)?.at ?? task.created_at,
		steps: process.steps.map((s) => ({
			id: s.id,
			type: s.type,
			who: whoDoes(loaded, s),
			...(s.on_fail ? { on_fail: s.on_fail } : {}),
		})),
		current,
		goto: current.goto ?? [],
		feedback: task.feedback ?? null,
		specs_dir: specs?.specs_dir ?? "",
		specs_rel: specs?.specs_rel ?? "",
		documents: docs,
		expected_documents: specs?.expected ?? [],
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
				...(existsSync(w.path)
					? diffStat(w.path, base)
					: { files: 0, added: 0, removed: 0 }),
			};
		}),
		reviews: reviews(loaded, current),
		reports,
		history: task.history,
		runs: runs(task),
		agent_runs: currentRuns(task, 60).map(({ run, running, lines }) => ({
			...run,
			running,
			silent: silentMinutes(run),
			who: agentName(run.coding_agent),
			lines,
		})),
		cost: claudeDir ? taskCost(claudeDir, task) : null,
		prs: task.prs ?? [],
	};
}
