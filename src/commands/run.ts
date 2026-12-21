import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { readAgent } from "../agent";
import {
	type CodingAgent,
	chooseAgent,
	codingAgent,
	readableLog,
	runResult,
} from "../coding-agents";
import type { Config } from "../config";
import { describeStep } from "../describe";
import { taskEnv } from "../env";
import { render } from "../output";
import { isPrStep } from "../pr";
import { findStep, type Step } from "../process";
import { pendingReviewFile, reportExists } from "../reports";
import {
	loadReviews,
	type Review,
	reviewCommand,
	reviewRound,
} from "../reviews";
import { type AgentRun, readTask, type Task, updateTask } from "../state";
import { type Ctx, type Loaded, load, resolveTask, TaskError } from "../task";
import { done } from "./done";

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
 * exec, opencode run), the scripts through `factory done`. Stops at a human
 * step, at a blocked or done task, or when a subagent fails, and returns what
 * comes next, like `factory step`.
 */
export function run(
	ctx: Ctx,
	branch?: string,
	options: RunOptions = {},
): string {
	const env: Env = { ...process.env, ...options.env };
	let loaded = resolveTask(ctx, branch);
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
		const { task, process } = loaded;
		// What the last `factory done` returned says how the task got here.
		const stop = i === 0 ? describeStep(loaded) : out;
		if (task.progress.status !== "active") return stop;
		const step = findStep(process, task.progress.step);
		if (step.type === "human") return stop;

		const mark = moves(task);
		if (step.type === "agent") {
			const failed = runAgentStep(loaded, step, env);
			if (failed) return failed;
		} else if (step.type === "reviews") {
			const failed = runAgentReviews(loaded, step, env);
			if (failed) return failed;
		}
		const now = reload();
		if (moves(now.task) !== mark) {
			// The subagent closed the step itself (the pr step).
			out = describeStep(now);
		} else {
			try {
				out = done({ cwd: ctx.cwd, home }, name);
			} catch (e) {
				return failure(now.task, step.id, null, (e as Error).message);
			}
		}
		loaded = reload();
		if (options.once) return out;
	}
	throw new TaskError(
		`more than ${MAX_STEPS} steps in one factory run: check the process's on_fail entries`,
	);
}

/** Changes when a step closes. */
function moves(t: Task): string {
	return JSON.stringify([t.progress, t.history.length]);
}

function headless(self: string, pr: boolean): string {
	const closing = pr
		? `- Once the PRs are open, close the step yourself as it says, with \`${self} done --pr <url> …\`.`
		: "- Do not run `factory done`, `factory approve` or `factory feedback`: factory closes the step once you finish.";
	return `# You are a factory subagent

\`factory run\` started you headless to carry out one step of a task. Nobody reads your messages while you work.

- Work in the task's worktrees, listed under "Context", never in the original repos.
${closing}
- If you need the developer, for a choice the request, the spec and the code do not settle, run \`${self} ask "<question>"\` in the shell. It waits for their answer and prints it; if it prints \`outcome: timeout\`, run it again. Ask only what you cannot decide yourself.
- End with a short summary of what you did.`;
}

function runAgentStep(loaded: Loaded, step: Step, env: Env): string | null {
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
		.replace(/\n*## How to run it\n\n[^\n]*\n?/, "\n");
	if (!pr)
		stepText = stepText.replace(
			/\n*## When you are done\n\nRun `factory done`\.\n?/,
			"\n",
		);
	else stepText = stepText.replaceAll("`factory done", `\`${self} done`);
	const prompt = `${headless(self, pr)}\n\n${stepText.trim()}\n`;
	return spawn(loaded, step.id, step.target, agent, model, prompt, env);
}

function runAgentReviews(loaded: Loaded, step: Step, env: Env): string | null {
	const { home, config, task, workflow } = loaded;
	const round = reviewRound(task.history, step.id);
	const self = selfCommand(env);
	for (const review of loadReviews(workflow, step)) {
		if (review.kind !== "agent") continue;
		const report = pendingReviewFile(home, config, task, review.id);
		if (reportExists(report)) continue;
		const { agent, model } = reviewAgent(config, review, workflow.dir);
		mkdirSync(join(report, ".."), { recursive: true });
		const worktrees = task.worktrees
			.map((w) => `- Worktree ${w.path.split("/").at(-1)}: ${w.path}`)
			.join("\n");
		const prompt = `${headless(self, false)}

# Review: ${review.id} (step ${step.id}, round ${round})

Run \`${reviewCommand(review, round)}\` in the main worktree. Then write its report to ${report}, with a YAML header \`verdict: pass\` when there is nothing to fix, \`verdict: fail\` otherwise, followed by what must be fixed.

## Context

- Request: ${task.request}
${worktrees}
`;
		const failed = spawn(loaded, step.id, review.id, agent, model, prompt, env);
		if (failed) return failed;
		if (!reportExists(report))
			return failure(
				loaded.task,
				step.id,
				null,
				`the review subagent ${review.id} ended without writing its report: ${report}`,
			);
	}
	return null;
}

/** Runs one subagent, its output streamed to a log file; returns the failure document, or null. */
function spawn(
	loaded: Loaded,
	stepId: string,
	name: string,
	agent: CodingAgent,
	model: string | null,
	prompt: string,
	env: Env,
): string | null {
	const { home, task } = loaded;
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

	const cwd = (task.worktrees[0] ?? { path: task.task_dir }).path;
	const command = agent.command(prompt, model, env);
	let code: number;
	try {
		const proc = Bun.spawnSync(command, {
			cwd,
			env: {
				...env,
				...taskEnv(task),
				FACTORY_STEP: stepId,
				FACTORY_HEADLESS: "1",
			},
			stdin: "ignore",
			stdout: Bun.file(log),
			stderr: Bun.file(`${log}.stderr`),
		});
		code = proc.exitCode ?? 1;
	} catch (e) {
		writeFileSync(`${log}.stderr`, `${(e as Error).message}\n`);
		code = 127;
	}
	const raw = readFileSync(log, "utf8");
	const { cost } = runResult(agent, raw);
	const ended = { ended_at: new Date().toISOString(), exit_code: code, cost };
	const saved = updateTask(home, task.project, task.branch, (t) => ({
		agent_runs: (t.agent_runs ?? []).map((r) =>
			r.log === log ? { ...r, ...ended } : r,
		),
		...(code === 0
			? {}
			: {
					history: [
						...t.history,
						{
							at: ended.ended_at,
							step: stepId,
							outcome: "run-failed",
							detail: log,
						},
					],
				}),
	}));
	if (code === 0) return null;
	return failure(saved, stepId, { ...entry, ...ended }, null);
}

function failure(
	task: Task,
	stepId: string,
	r: AgentRun | null,
	reason: string | null,
): string {
	const parts = [`# Subagent failed at step ${stepId}`];
	if (reason) parts.push(reason);
	if (r) {
		const agent = codingAgent(r.coding_agent);
		const lines = readableLog(agent, readFileSync(r.log, "utf8"));
		const err = existsSync(`${r.log}.stderr`)
			? readFileSync(`${r.log}.stderr`, "utf8").trim()
			: "";
		parts.push(
			`${r.coding_agent} exited with code ${r.exit_code}. Full log: ${r.log}`,
			`## End of the log\n\n\`\`\`\n${[...lines.slice(-LOG_TAIL), ...(err ? ["", "stderr:", ...err.split("\n").slice(-LOG_TAIL)] : [])].join("\n")}\n\`\`\``,
		);
	}
	parts.push(
		"The step stays open. Tell the developer, then run `factory run` again to retry, or carry out the step yourself and run `factory done`.",
	);
	return render(
		{
			type: "run",
			task: task.branch,
			step: stepId,
			outcome: "failed",
			...(r
				? { coding_agent: r.coding_agent, exit_code: r.exit_code ?? null }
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
function reviewAgent(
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
