import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { readAgent } from "../agent";
import { updateCodingAgents } from "../agent-update";
import {
	type CodingAgent,
	chooseAgent,
	codingAgent,
	readableLog,
	runResult,
} from "../coding-agents";
import type { Config } from "../config";
import { describeStep, SUBAGENT_HEADING } from "../describe";
import { taskEnv } from "../env";
import { deliverFeedback, feedbackDue } from "../feedback-queue";
import { render } from "../output";
import { isPrStep } from "../pr";
import { findStep, type Step } from "../process";
import { reportExists, reportsDir } from "../reports";
import {
	type AgentReviewRun,
	fileCount,
	incompletePass,
	isComplete,
	reviewRuns,
	unreviewed,
} from "../review-runs";
import { loadReviews, type Review, reviewRound } from "../reviews";
import { confine, taskGitDirs, taskLimits } from "../sandbox";
import {
	type AgentRun,
	type HistoryEntry,
	listTasks,
	readTask,
	type Task,
	updateTask,
} from "../state";
import { type Ctx, type Loaded, load, resolveTask, TaskError } from "../task";
import { installSkills, skillsFolder, skillsSection } from "../workflow-skills";
import { done } from "./done";
import { isRunning } from "./log";

type Env = Record<string, string | undefined>;

export interface RunOptions {
	/** Added to the environment: FACTORY_CLAUDE_BIN, FACTORY_OPENCODE_BIN… */
	env?: Env;
	/** Stops after one step instead of going on until the developer is needed. */
	once?: boolean;
}

const MAX_STEPS = 50;
const LOG_TAIL = 30;

/** Where `factory run` keeps the subagents' logs: `<home>/runs/<project>/<branch>/`. */
export function runsDir(home: string, task: Task): string {
	return join(home, "runs", task.project, ...task.branch.split("/"));
}

/** Command that runs this very CLI, for the subagent's `factory ask`. */
export function selfCommand(env: Env = process.env): string {
	if (env.FACTORY_SELF) return env.FACTORY_SELF;
	const quote = (v: string) =>
		/^[\w/.:@%+,=-]*$/.test(v) ? v : `'${v.replaceAll("'", "'\\''")}'`;
	if (Bun.main.endsWith("cli.ts"))
		return `${quote(process.execPath)} ${quote(Bun.main)}`;
	if (!["bun", "bun.exe"].includes(basename(process.execPath)))
		return quote(process.execPath);
	return "factory";
}

/**
 * Runs the task headless, step after step: each agent step and each agent review
 * in a subagent of the coding agent its workflow agent names (claude -p, codex
 * exec, opencode run), the agent reviews of a step side by side, the scripts through `factory done`. Stops at a human
 * step, at a blocked or done task, or when a subagent fails, and returns what
 * comes next, like `factory step`. The task's first run also updates the coding
 * agents its workflow uses, and says so at the end of what it returns.
 */
export async function run(
	ctx: Ctx,
	branch?: string,
	options: RunOptions = {},
): Promise<string> {
	const env: Env = { ...process.env, ...options.env };
	const loaded = resolveTask(ctx, branch);
	const { progress } = loaded.task;
	const works =
		progress.status === "active" &&
		findStep(loaded.process, progress.step).type !== "human";
	// Nothing to run: it only says what comes next.
	if (!works) return runSteps(ctx, loaded, env, options.once ?? false);
	const { home, task } = loaded;
	updateTask(home, task.project, task.branch, () => ({
		run: { pid: process.pid, started_at: new Date().toISOString() },
	}));
	try {
		installSkills(loaded.workflow.dir, env);
		const updates = updateAtFirstRun(loaded, env);
		const out = await runSteps(ctx, loaded, env, options.once ?? false);
		if (updates.length === 0) return out;
		return `${out.trimEnd()}\n\n## Coding agent updates\n\n${updates.join("\n")}\n`;
	} finally {
		// Another run may have taken over, or the task may be gone.
		if (readTask(home, task.project, task.branch)?.run?.pid === process.pid)
			updateTask(home, task.project, task.branch, () => ({ run: undefined }));
	}
}

/** Updates the coding agents before the task's first subagent; one line per agent. */
function updateAtFirstRun(loaded: Loaded, env: Env): string[] {
	const { task, home, process: steps } = loaded;
	if (env.FACTORY_AGENT_UPDATE === "off") return [];
	if (task.agent_runs?.length || task.progress.status !== "active") return [];
	if (findStep(steps, task.progress.step).type === "human") return [];
	// Replacing the binary under a subagent at work could break it.
	if (listTasks(home).some((t) => t.agent_runs?.some(isRunning)))
		return ["- not updated: a subagent of another task is running"];
	return updateCodingAgents(agentsUsed(loaded), runsDir(home, task), env);
}

/** Coding agents of the workflow's agent steps and agent reviews, each once. */
export function agentsUsed({
	workflow,
	config,
	process,
}: Pick<Loaded, "workflow" | "config" | "process">): CodingAgent[] {
	const used = process.steps.flatMap((step) => {
		if (step.type === "agent") {
			const file = workflow.agents[step.target];
			// A missing agent is reported when its step runs.
			if (!file) return [];
			const { meta } = readAgent(file);
			return [chooseAgent(config, step.target, meta, file).agent];
		}
		if (step.type !== "reviews") return [];
		return loadReviews(workflow, step).flatMap((r) =>
			r.kind === "agent" ? [reviewAgent(config, r, workflow.dir).agent] : [],
		);
	});
	return [...new Set(used)];
}

async function runSteps(
	ctx: Ctx,
	first: Loaded,
	env: Env,
	once: boolean,
): Promise<string> {
	let loaded = first;
	const { home } = loaded;
	const { project } = loaded.task;
	const name = loaded.task.branch;
	const reload = (): Loaded => {
		const task = readTask(home, project, name);
		if (!task) throw new TaskError(`the task ${name} no longer exists`);
		return load(task, home);
	};

	let out = "";
	for (let i = 0; i < MAX_STEPS; i++) {
		// No subagent works at this point: feedback given in the meantime goes first.
		if (
			loaded.task.progress.status === "active" &&
			feedbackDue(loaded.process, loaded.task)
		) {
			updateTask(home, project, name, (t) => deliverFeedback(loaded, t));
			loaded = reload();
		}
		const { task, process } = loaded;
		// What the last `factory done` returned says how the task got here.
		const stop = i === 0 ? describeStep(loaded) : out;
		if (task.progress.status !== "active") return stop;
		const step = findStep(process, task.progress.step);
		if (step.type === "human") return stop;

		const mark = moves(task);
		if (step.type === "agent") {
			const failed = await runAgentStep(loaded, step, env);
			if (failed) return failed;
		} else if (step.type === "reviews") {
			const failed = await runAgentReviews(loaded, step, env);
			// Reviews that feedback made outdated need no retry.
			if (failed && !feedbackDue(process, reload().task)) return failed;
		}
		const now = reload();
		if (moves(now.task) !== mark) {
			// The subagent closed the step itself (the pr step).
			out = describeStep(now);
		} else {
			try {
				out = done({ cwd: ctx.cwd, home }, name);
			} catch (e) {
				return failureReport(now.task, step.id, [
					{ name: step.id, run: null, reason: (e as Error).message },
				]);
			}
		}
		loaded = reload();
		if (once) return out;
	}
	throw new TaskError(
		`more than ${MAX_STEPS} steps in one factory run: check the process's on_fail entries`,
	);
}

/** Changes when a step closes. */
function moves(t: Task): string {
	return JSON.stringify([t.progress, t.history.length]);
}

/** Whether the subagent's actions go through Claude Code's auto mode. */
function isChecked(agent: CodingAgent, config: Config): boolean {
	return agent.id === "claude-code" && config.run.permissions === "auto";
}

function headless(self: string, pr: boolean, checked: boolean): string {
	const closing = pr
		? `- Once the PRs are open, close the step yourself as it says, with \`${self} done --pr <url> …\`.`
		: "- Do not run `factory done`, `factory approve` or `factory feedback`: factory closes the step once you finish.";
	const blocked = checked
		? `\n- If a permission check blocks an action, do not work around it: carry on without it, or, if the step needs it, ask the developer with \`${self} ask\`, giving the exact command and why.`
		: "";
	return `# You are a factory subagent

\`factory run\` started you headless to carry out one step of a task. Nobody reads your messages while you work.

- Work in the task's worktrees, listed under "Context", never in the original repos.
${closing}
- If you need the developer, for a choice the request, the spec and the code do not settle, run \`${self} ask "<question>"\` in the shell. It waits for their answer and prints it; if it prints \`outcome: timeout\`, run it again. Ask only what you cannot decide yourself.${blocked}
- Wait for every agent and command you start, and read its result, before you end your turn: ending your turn ends the step, and what still runs is stopped. Before that, also stop the servers you started. Never end your turn on a scheduled wakeup or a promise to come back later: nobody restarts you.
- End with a short summary of what you did.`;
}

async function runAgentStep(
	loaded: Loaded,
	step: Step,
	env: Env,
): Promise<string | null> {
	const { workflow, config } = loaded;
	const file = workflow.agents[step.target];
	if (!file)
		throw new TaskError(
			`agent not found in workflow ${workflow.name}: ${step.target}`,
		);
	const meta = readAgent(file).meta;
	const { agent, model } = chooseAgent(config, step.target, meta, file);
	const pr = isPrStep(step);
	const self = selfCommand(env);
	let stepText = describeStep(loaded)
		.replace(/^---\n[\s\S]*?\n---\n/, "")
		.replace(/\n*## How to run it\n\n[^\n]*\n?/, "\n")
		.replace(SUBAGENT_HEADING, "## Your instructions");
	if (!pr)
		stepText = stepText.replace(
			/\n*## When you are done\n\nRun `factory done`\.\n?/,
			"\n",
		);
	else stepText = stepText.replaceAll("`factory done", `\`${self} done`);
	const prompt = `${headless(self, pr, isChecked(agent, config))}\n\n${stepText.trim()}\n`;
	const failed = await spawn(
		loaded,
		step.id,
		step.target,
		agent,
		model,
		prompt,
		env,
	);
	return failed ? recordFailures(loaded, step.id, [failed]) : null;
}

/** Times a reviewer is asked to complete a pass that leaves files out. */
const COMPLETIONS = 1;

/**
 * Runs the agent reviews side by side, `run.max_parallel_agents` at most. Once one
 * cannot finish, no other starts; those at work end first, so their reports are
 * there for the retry. None starts either once the developer gave feedback that
 * makes the reviews outdated.
 */
async function runAgentReviews(
	loaded: Loaded,
	step: Step,
	env: Env,
): Promise<string | null> {
	const queue = reviewRuns(loaded, step).filter(
		(r): r is AgentReviewRun =>
			r.kind === "agent" &&
			// An unreadable report, or one the repo has outgrown since, is written again.
			!(reportExists(r.report) && isComplete(r)),
	);
	const failures: Failure[] = [];
	const errors: unknown[] = [];
	const { home, task, process } = loaded;
	const outdated = () => {
		const now = readTask(home, task.project, task.branch);
		return now !== null && feedbackDue(process, now);
	};
	const worker = async () => {
		while (failures.length === 0 && errors.length === 0 && !outdated()) {
			const review = queue.shift();
			if (!review) return;
			try {
				const failed = await runAgentReview(loaded, step, review, env);
				if (failed) failures.push(failed);
			} catch (e) {
				errors.push(e);
			}
		}
	};
	const count = Math.min(loaded.config.run.max_parallel_agents, queue.length);
	await Promise.all(Array.from({ length: count }, worker));
	const report =
		failures.length > 0 ? recordFailures(loaded, step.id, failures) : null;
	if (errors.length > 0) throw errors[0];
	return report;
}

async function runAgentReview(
	loaded: Loaded,
	step: Step,
	review: AgentReviewRun,
	env: Env,
): Promise<Failure | null> {
	const { config, workflow } = loaded;
	const { report } = review;
	const { agent, model } = reviewAgent(config, review.review, workflow.dir);
	const failure = (reason: string): Failure => ({
		name: review.id,
		run: null,
		reason,
	});
	mkdirSync(join(report, ".."), { recursive: true });
	let left: string[] = [];
	for (let i = 0; i <= COMPLETIONS; i++) {
		rmSync(report, { force: true });
		const prompt = reviewPrompt(loaded, step, review, agent, left, env);
		const failed = await spawn(
			loaded,
			step.id,
			review.id,
			agent,
			model,
			prompt,
			env,
			report,
			review.cwd,
		);
		if (failed) return failed;
		if (!reportExists(report))
			return failure(
				`the review subagent ${review.id} ended without writing its report: ${report}`,
			);
		try {
			left = unreviewed(review);
		} catch (e) {
			return failure((e as Error).message);
		}
		if (left.length === 0) return null;
	}
	const reason = incompletePass(review, left);
	rmSync(report, { force: true });
	return failure(reason);
}

function reviewPrompt(
	loaded: Loaded,
	step: Step,
	review: AgentReviewRun,
	agent: CodingAgent,
	left: string[],
	env: Env,
): string {
	const { config, task, workflow } = loaded;
	const { report, files } = review;
	const skills = skillsSection(workflow.dir);
	const worktrees = task.worktrees
		.map((w) => `- Worktree ${w.path.split("/").at(-1)}: ${w.path}`)
		.join("\n");
	const where = files ? review.cwd : "the main worktree";
	const again =
		left.length > 0
			? `\n\nA first review passed but left out ${fileCount(left)}. Review them this time, along with the rest.`
			: "";
	const scope = files
		? `

## Files to review

Everything this repo changed since \`${review.base}\`, committed or not. Some are new files, which \`git diff\` does not show: read them whole. All of them are in scope, whatever the review's level. The task's other changed repos have their own review: read them to check what the repos expect from each other.

List under \`reviewed:\` in the report's header, as a YAML list with these exact paths, the files whose change you really read, and only those: factory refuses a pass that leaves one out. For a generated or lock file, checking that its change is expected is enough.

${files.map((f) => `- ${f}`).join("\n")}`
		: "";
	return `${headless(selfCommand(env), false, isChecked(agent, config))}

# Review: ${review.id} (step ${step.id}, round ${reviewRound(task.history, step.id)})

Run \`${review.command}\` in ${where}. Then write its report to ${report}, with a YAML header \`verdict: pass\` when there is nothing to fix, \`verdict: fail\` otherwise, followed by what must be fixed.${again}${scope}

## Context

- Request: ${task.request}
${worktrees}
${skills ? `\n${skills}\n` : ""}`;
}

/** Why a subagent did not finish its work. */
interface Failure {
	/** Workflow agent or review. */
	name: string;
	/** The run that failed; null when it ended well but left no usable report. */
	run: AgentRun | null;
	reason: string | null;
}

/**
 * Runs one subagent, its output streamed to a log file; returns its failure, or null.
 * The caller records the failure in the history: an entry added while other
 * reviewers work would look like the step moved.
 *
 * A run whose background work the coding agent stopped fails whatever its exit
 * code, even if the subagent went on afterwards: nothing says the work that was cut
 * got done, and running a finished step again costs less than closing one that is
 * not. Its `report`, if it wrote one, goes with it, or the retry would trust it.
 * Only a step the subagent closed itself (the pr step), which `factory done`
 * checked, stays closed.
 */
async function spawn(
	loaded: Loaded,
	stepId: string,
	name: string,
	agent: CodingAgent,
	model: string | null,
	prompt: string,
	env: Env,
	report?: string,
	folder?: string,
): Promise<Failure | null> {
	const { home, task, config, workflow } = loaded;
	const dir = runsDir(home, task);
	mkdirSync(dir, { recursive: true });
	const n = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).length + 1;
	const suffix = name === stepId ? stepId : `${stepId}-${name}`;
	const log = join(dir, `${String(n).padStart(2, "0")}-${suffix}.jsonl`);
	writeFileSync(log, "");
	const entry: AgentRun = {
		step: stepId,
		agent: name,
		coding_agent: agent.id,
		model,
		log,
		pid: process.pid,
		started_at: new Date().toISOString(),
	};
	updateTask(home, task.project, task.branch, (t) => ({
		agent_runs: [...(t.agent_runs ?? []), entry],
	}));

	const cwd = folder ?? (task.worktrees[0] ?? { path: task.task_dir }).path;
	let command = agent.command(prompt, model, env, {
		permissions: config.run.permissions,
		dirs: [
			...task.worktrees.map((w) => w.path),
			reportsDir(home, config, task),
		].filter((d) => existsSync(d)),
		read: skillsFolder(workflow.dir),
		internal: [...taskGitDirs(task), join(home, "tasks")],
	});
	// Under another factory run's sandbox, that one already applies.
	const sandboxed =
		config.run.sandbox && !agent.ownSandbox && !env.FACTORY_SANDBOX;
	if (sandboxed)
		command = confine(command, taskLimits(home, config, task), undefined, [
			task.task_dir,
		]);
	let code: number;
	try {
		const proc = Bun.spawn(command, {
			cwd,
			env: {
				...env,
				...taskEnv(task),
				FACTORY_STEP: stepId,
				FACTORY_AGENT: name,
				FACTORY_HEADLESS: "1",
				...(sandboxed ? { FACTORY_SANDBOX: "1" } : {}),
				...agent.env?.(env),
			},
			stdin: "ignore",
			stdout: Bun.file(log),
			stderr: Bun.file(`${log}.stderr`),
		});
		code = await proc.exited;
	} catch (e) {
		writeFileSync(`${log}.stderr`, `${(e as Error).message}\n`);
		code = 127;
	}
	const raw = readFileSync(log, "utf8");
	const { cost } = runResult(agent, raw);
	const now = readTask(home, task.project, task.branch);
	const closed = now !== null && moves(now) !== moves(task);
	const cut = closed
		? null
		: agent.cut?.(readFileSync(`${log}.stderr`, "utf8"));
	const reason = cut
		? `The subagent's background work was cut before it finished, so the step may be incomplete: ${agent.id} said "${cut}"`
		: null;
	if (cut && report) rmSync(report, { force: true });
	const failed = code !== 0 || reason !== null;
	const ended = {
		ended_at: new Date().toISOString(),
		exit_code: code,
		cost,
		...(reason ? { failure: reason } : {}),
	};
	updateTask(home, task.project, task.branch, (t) => ({
		agent_runs: (t.agent_runs ?? []).map((r) =>
			r.log === log ? { ...r, ...ended } : r,
		),
	}));
	if (!failed) return null;
	return { name, run: { ...entry, ...ended }, reason };
}

/** Adds the failed runs to the task's history, and says what failed. */
function recordFailures(
	{ home, task }: Loaded,
	stepId: string,
	failures: Failure[],
): string {
	const entries = failures.flatMap(({ run: r }): HistoryEntry[] =>
		r
			? [
					{
						at: r.ended_at ?? new Date().toISOString(),
						step: stepId,
						outcome: "run-failed",
						detail: r.log,
					},
				]
			: [],
	);
	if (entries.length > 0)
		updateTask(home, task.project, task.branch, (t) => ({
			history: [...t.history, ...entries],
		}));
	return failureReport(task, stepId, failures);
}

function failureReport(
	task: Task,
	stepId: string,
	failures: Failure[],
): string {
	const several = failures.length > 1;
	const parts = [
		`# ${several ? `${failures.length} subagents` : "Subagent"} failed at step ${stepId}`,
	];
	for (const { name, run: r, reason } of failures) {
		if (several) parts.push(`## ${name}`);
		if (reason) parts.push(reason);
		if (!r) continue;
		const agent = codingAgent(r.coding_agent);
		const lines = readableLog(agent, readFileSync(r.log, "utf8"));
		const err = existsSync(`${r.log}.stderr`)
			? readFileSync(`${r.log}.stderr`, "utf8").trim()
			: "";
		parts.push(
			`${r.coding_agent} exited with code ${r.exit_code}. Full log: ${r.log}`,
			`${several ? "###" : "##"} End of the log\n\n\`\`\`\n${[...lines.slice(-LOG_TAIL), ...(err ? ["", "stderr:", ...err.split("\n").slice(-LOG_TAIL)] : [])].join("\n")}\n\`\`\``,
		);
	}
	parts.push(
		"The step stays open. Tell the developer, then run `factory run` again to retry, or carry out the step yourself and run `factory done`.",
	);
	const first = failures.find((f) => f.run)?.run;
	return render(
		{
			type: "run",
			task: task.branch,
			step: stepId,
			outcome: "failed",
			...(first
				? {
						coding_agent: first.coding_agent,
						exit_code: first.exit_code ?? null,
					}
				: {}),
		},
		parts.join("\n\n"),
	);
}

/**
 * Coding agent and model of an agent review: run.agents.<review id> first, then the
 * review's own agent, then, for a review that names none, the project's run section,
 * else claude-code with its default model.
 */
export function reviewAgent(
	config: Config,
	review: Review & { kind: "agent" },
	workflowDir: string,
): { agent: CodingAgent; model: string | null } {
	const own = config.run.agents[review.id] ?? {};
	if (own.coding_agent)
		return {
			agent: codingAgent(own.coding_agent, config.file),
			model: own.model ?? null,
		};
	if (review.agent)
		return {
			agent: codingAgent(review.agent, workflowDir),
			model: own.model ?? null,
		};
	if (config.run.coding_agent)
		return {
			agent: codingAgent(config.run.coding_agent, config.file),
			model: own.model ?? config.run.model,
		};
	return {
		agent: codingAgent("claude-code"),
		model: own.model ?? config.run.model,
	};
}
