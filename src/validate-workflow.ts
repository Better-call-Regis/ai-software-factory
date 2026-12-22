import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readAgent } from "./agent";
import { parseProcess } from "./process";
import { loadReviews, parseReviews } from "./reviews";
import { resolveWorkflow, WorkflowError, workflowFile } from "./workflow";

const MARKERS = ["process.yaml", "reviews.yaml", "agents"];

/** Checks a workflow's structure and each of its files. */
export function validateWorkflow(
	dir: string,
	projectRoot: string,
	home: string,
): void {
	if (!MARKERS.some((m) => existsSync(join(dir, m)))) {
		throw new WorkflowError(
			`${dir} is not a workflow: none of process.yaml, reviews.yaml, agents/`,
		);
	}
	const agentsDir = join(dir, "agents");
	if (existsSync(agentsDir)) {
		for (const file of readdirSync(agentsDir).filter((f) =>
			f.endsWith(".md"),
		)) {
			readAgent(join(agentsDir, file));
		}
	}
	const reviews = join(dir, "reviews.yaml");
	if (existsSync(reviews)) parseReviews(readFileSync(reviews, "utf8"), reviews);
	const processFile = join(dir, "process.yaml");
	if (existsSync(processFile)) {
		const process = parseProcess(
			readFileSync(processFile, "utf8"),
			processFile,
		);
		const workflow = resolveWorkflow(dir, projectRoot, home);
		for (const step of process.steps) {
			if (step.type === "agent" && !workflow.agents[step.target]) {
				throw new WorkflowError(
					`${processFile}: step ${step.id}: unknown agent: ${step.target}`,
				);
			}
			if (step.type !== "reviews") continue;
			if (!existsSync(workflowFile(workflow, step.target))) {
				throw new WorkflowError(
					`${processFile}: step ${step.id}: reviews file not found: ${step.target}`,
				);
			}
			loadReviews(workflow, step);
		}
	}
}
