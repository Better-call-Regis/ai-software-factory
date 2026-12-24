import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { readAgent } from "./agent";
import { chooseAgent } from "./coding-agents";
import type { Config } from "./config";
import { taskEnv } from "./env";
import { type HeaderValue, render } from "./output";
import { isPrStep, modifiedRepos } from "./pr";
import { findStep, type Process, type Step } from "./process";
import { pendingQuestions, questionSection } from "./questions";
import { cutScriptOutputs, pendingReviewFile } from "./reports";
import { reviewRuns } from "./review-runs";
import { reviewRound } from "./reviews";
import type { Task } from "./state";
import type { Loaded } from "./task";
import { skillsSection } from "./workflow-skills";

/** Lines of each script's output passed on with a report to fix. */
const OUTPUT_TAIL = 80;

/** Output of `factory step`: the step to do now, read as is by the agent. */
export function describeStep(
	loaded: Loaded,
	extra: Record<string, HeaderValue> = {},
	note?: string,
): string {
	const { task, config } = loaded;
	const { progress } = task;
	if (progress.status === "done") {
		return render(
			{ task: task.branch, step: progress.step, status: "done", ...extra },
			[
				`# Task done\n\nAll steps of ${task.branch} are closed.`,
				...(task.prs?.length
					? [`## PRs\n\n${task.prs.map((p) => `- ${p}`).join("\n")}`]
					: []),
			].join("\n\n"),
		);
	}

	const step = findStep(loaded.process, progress.step);
	const header: Record<string, HeaderValue> = {
		task: task.branch,
		step: step.id,
		type: step.type,
		[step.type]: step.target,
		status: progress.status,
		failed_reviews: `${progress.failed_reviews}/${config.max_failed_reviews}`,
	};
	if (step.type === "reviews")
		header.review_round = reviewRound(task.history, step.id);
	if (task.last_report) header.report = task.last_report;
	if (task.queued_feedback?.length)
		header.queued_feedback = [
			...new Set(task.queued_feedback.map((f) => f.goto)),
		].join(", ");
	if (pendingQuestions(task).length > 0) header.question = "pending";
	Object.assign(header, extra);

	if (progress.status === "blocked")
		return render(header, blockedSummary(loaded));

	const question = questionSection(task);
	const delegated = step.type === "agent" || step.type === "reviews";
	const parts = [
		`# Step: ${step.id}`,
		...(question ? [question] : []),
		// First, so that the orchestrator does not take the instructions for its own.
		...(delegated ? [runSection(loaded, step)] : []),
		...(step.type === "agent" ? [SUBAGENT_HEADING] : []),
		...instructions(loaded, step),
	];
	if (task.feedback) {
		parts.push(
			`## Developer feedback\n\nAt step ${task.feedback.step}:\n\n${task.feedback.text}`,
		);
	}
	if (destinationPending(task, step))
		parts.push(destinationSection(task, step));
	if (task.last_report) parts.push(reportSection(task.last_report));

	const context = [
		`- Request: ${task.request}`,
		...task.worktrees.map(
			(w) => `- Worktree ${w.path.split("/").at(-1)}: ${w.path}`,
		),
		`- Specs folder: ${config.specs_dir}`,
		...(config.plans_dir ? [`- Plans folder: ${config.plans_dir}`] : []),
	];
	parts.push(`## Context\n\n${context.join("\n")}`);
	if (note) parts.push(note);
	if (delegated) {
		const skills = skillsSection(loaded.workflow.dir);
		if (skills) parts.push(skills);
	}
	if ((step.type === "agent" && !isPrStep(step)) || step.type === "reviews") {
		parts.push("## When you are done\n\nRun `factory done`.");
	}
	return render(header, parts.join("\n\n"));
}

function instructions(loaded: Loaded, step: Step): string[] {
	const { home, task, config, workflow, process } = loaded;
	switch (step.type) {
		case "agent": {
			const file = workflow.agents[step.target];
			if (!file)
				throw new Error(
					`agent not found in workflow ${workflow.name}: ${step.target}`,
				);
			const agent = readAgent(file);
			const lines = [`Role: ${agent.role}`, agent.prompt];
			if (isPrStep(step)) lines.push(prSection(task, config));
			return lines;
		}
		case "script":
			return [
				`Run \`factory done\`: the CLI runs the script itself (\`${step.target}\`) and returns what comes next.`,
			];
		case "human":
			// The developer answered; the destination section says what to do.
			if (destinationPending(task, step)) return [];
			if (step.target === "approve")
				return [
					'Waiting for the developer. Show them the previous step\'s deliverable, then pass on their answer: `factory approve` if they approve, `factory feedback "<text>"` otherwise.',
				];
			return [feedbackInstructions(process, step), stackSection(task, config)];
		case "reviews": {
			// The folder must exist for the agent to write its reports there.
			mkdirSync(dirname(pendingReviewFile(home, config, task, "x")), {
				recursive: true,
			});
			const lines = reviewRuns(loaded, step).map((r) => {
				if (r.kind === "script")
					return `- ${r.id}: \`${r.run}\`, run by the CLI.`;
				const cover = r.files
					? ` Review every file changed since ${r.base} (${r.files.length}), new files included, which \`git diff\` does not show, and list them in the header under \`reviewed:\`: factory refuses a pass that leaves one out.`
					: "";
				return `- ${r.id}: run \`${r.command}\` in ${r.cwd}, then write its report to ${r.report}, with a YAML header \`verdict: pass\` (nothing to fix) or \`verdict: fail\`.${cover}`;
			});
			return [`## Reviews\n\n${lines.join("\n")}`];
		}
	}
}

/** How the orchestrator hands the step to `factory run`. */
/** Heads an agent's prompt: the orchestrator must not follow it. factory run replaces it for the subagent. */
export const SUBAGENT_HEADING =
	"## The subagent's instructions\n\nFor the subagent only: it does this work and asks the developer its own questions.";

function runSection({ config, workflow }: Loaded, step: Step): string {
	let who = "the coding agent of each review";
	if (step.type === "agent") {
		const file = workflow.agents[step.target];
		if (file) {
			try {
				const { agent, model } = chooseAgent(
					config,
					step.target,
					readAgent(file).meta,
					file,
				);
				who = `${agent.id}${model ? ` (model ${model})` : ""}`;
			} catch (e) {
				who = `an unknown coding agent: ${(e as Error).message}`;
			}
		}
	}
	return `## How to run it\n\nStart \`factory run\` now, in the background, before you ask the developer anything, then \`factory wait\`, which returns when the subagent asks a question. \`factory run\` runs this step headless with ${who}, then the steps after it, until the developer is needed. Do not carry it out yourself, unless \`factory run\` cannot start the coding agent: then run \`factory done\` once it is done.`;
}

function shellQuote(value: string): string {
	return /^[\w/.:@%+,=-]*$/.test(value)
		? value
		: `'${value.replaceAll("'", "'\\''")}'`;
}

/** At the human test, the agent starts the task's own stack so the developer can test it. */
function stackSection(task: Task, config: Config): string {
	const main = task.worktrees[0]?.path ?? task.task_dir;
	const stop =
		"Stop it once the developer has answered, before running `factory approve` or `factory feedback`.";
	if (!config.stack) {
		return `## Local stack\n\nIf the task has changed code and the project runs locally, first start it from the task's worktrees (never from the main repo), with the task's own database and on ports no other task uses, in the background. Give the developer the URLs. ${stop}`;
	}
	const vars = Object.entries(taskEnv(task))
		.map(([k, v]) => `${k}=${shellQuote(v)}`)
		.join(" ");
	return `## Local stack\n\nIf the task has changed code, first start its local stack in the background (for example with the Bash tool's background mode):\n\n\`\`\`sh\ncd ${main} && ${vars} ${config.stack}\n\`\`\`\n\nWait until it is ready, then give the developer the URLs it prints. ${stop}`;
}

/** What to show at a feedback step, and where the developer can send the task back. */
function feedbackInstructions(process: Process, step: Step): string {
	const last = process.steps
		.slice(0, process.steps.indexOf(step))
		.findLast((s) => s.type === "agent");
	const show = last
		? `Show them what step \`${last.id}\` produced, then pass on`
		: "Pass on";
	const options = (step.goto ?? []).map((g, i) => {
		const command = `${i === 0 ? 'factory feedback "<text>" ' : ""}--goto ${g}`;
		return `\`${command}\` ${GOTO_HINT[g] ?? `to send it back to step ${g}`}`;
	});
	const feedback =
		options.length > 0
			? options.join(", ")
			: '`factory feedback "<text>"` otherwise';
	return `Waiting for the developer. ${show} their answer: \`factory approve\` if they approve, ${feedback}.`;
}

/** Feedback given at a step with a goto, with no destination yet: the agent picks it. */
export function destinationPending(task: Task, step: Step): boolean {
	return (
		step.type === "human" &&
		step.goto !== undefined &&
		task.feedback?.step === step.id
	);
}

const GOTO_HINT: Record<string, string> = {
	build: "for a bug",
	spec: "for a change to the spec",
};

function destinationSection(task: Task, step: Step): string {
	const text = (task.feedback?.text ?? "").replaceAll('"', '\\"');
	const options = (step.goto ?? [])
		.map(
			(g) =>
				`\`factory feedback "${text}" --goto ${g}\`${GOTO_HINT[g] ? ` ${GOTO_HINT[g]}` : ""}`,
		)
		.join("; ");
	return `## Destination to choose\n\nThe developer sent this feedback from factory ui without choosing where it goes: pick the destination yourself, from the feedback. Run ${options}.`;
}

function blockedSummary({ task, config }: Loaded): string {
	const failed = task.history
		.filter(
			(h) =>
				h.step !== undefined &&
				h.outcome === "fail" &&
				h.detail?.endsWith("-reviews.md"),
		)
		.slice(-task.progress.failed_reviews)
		.map((h) => `- ${h.detail}`);
	return [
		"# Task blocked",
		`${task.progress.failed_reviews} failed reviews in a row (maximum: ${config.max_failed_reviews}). Show this summary to the developer and ask whether to continue.`,
		`- They continue: \`factory approve\`. The counter goes back to zero and the task resumes at step ${task.progress.step}.\n- They stop: run nothing more, the task stays as it is.`,
		`## Review reports\n\n${failed.join("\n")}`,
	].join("\n\n");
}

function reportSection(path: string): string {
	const text = existsSync(path)
		? readFileSync(path, "utf8").trimEnd()
		: "(report not found)";
	return `## Report to fix\n\nFull report: ${path}\n\n${cutScriptOutputs(text, OUTPUT_TAIL)}`;
}

function prSection(task: Task, config: Config): string {
	const modified = modifiedRepos(task, config);
	if (modified.length === 0) {
		return "## Changed repos\n\nNo changed repo: no PR to open. Run `factory done`.";
	}
	const bases = [...new Set(modified.map((m) => m.base))];
	const one = bases.length === 1;
	const list = modified
		.map(
			(m) =>
				`- ${m.name}${one ? "" : ` → ${m.base}`}: ${m.path}${m.uncommitted ? " (uncommitted changes)" : ""}`,
		)
		.join("\n");
	const commit = modified.some((m) => m.uncommitted)
		? `\n\nCommit the uncommitted changes on ${task.branch} before you open the PRs, new files included: a PR only holds what is committed and pushed.`
		: "";
	const args = modified.map(() => "--pr <url>").join(" ");
	const target = one ? bases[0] : "the repo's base branch";
	return `## Changed repos\n\nOne PR per repo, from ${task.branch} to ${target}:\n\n${list}${commit}\n\nOnce they are open: \`factory done ${args}\`, in the order of the list.`;
}
