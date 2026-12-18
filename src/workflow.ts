import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import pkg from "../package.json";
import { materializeWorkflow } from "./embedded";
import { factoryHome } from "./state";

const SOURCE_WORKFLOW_DIR = resolve(import.meta.dir, "../workflows/default");

/**
 * Default workflow folder: the repo's own when factory runs from source,
 * otherwise the workflow embedded in the binary, written to a per-version cache.
 */
export function defaultWorkflowDir(source: string, cache: string): string {
	return existsSync(join(source, "process.yaml"))
		? source
		: materializeWorkflow(cache);
}

export const DEFAULT_WORKFLOW_DIR = defaultWorkflowDir(
	SOURCE_WORKFLOW_DIR,
	join(factoryHome(), "cache", `default-workflow-${pkg.version}`),
);

export interface Workflow {
	name: string;
	/** Folder of the chosen workflow (the default one if none). */
	dir: string;
	process: string;
	reviews: string;
	/** Agent name → path of its Markdown file. */
	agents: Record<string, string>;
}

export class WorkflowError extends Error {
	override name = "WorkflowError";
}

/**
 * Resolves the config's workflow (called a workflow in the code). `value` is a path
 * (relative to the main repo) or the name of a workflow added with add-workflow,
 * stored in `<home>/workflows/<name>`, or in `<home>/presets/<name>` when it was
 * cloned before the rename. Any file missing from it comes from the default workflow.
 */
export function resolveWorkflow(
	value: string | null,
	projectRoot: string,
	home: string,
): Workflow {
	if (value === null) return load("default", DEFAULT_WORKFLOW_DIR);

	const isPath =
		isAbsolute(value) || value.startsWith(".") || value.includes("/");
	const isDir = (d: string) => existsSync(d) && statSync(d).isDirectory();
	const named = join(home, "workflows", value);
	const old = join(home, "presets", value);
	const dir = isPath
		? resolve(projectRoot, value)
		: !isDir(named) && isDir(old)
			? old
			: named;
	if (!isDir(dir)) {
		throw new WorkflowError(
			isPath
				? `workflow not found: ${value} (looked in ${dir})`
				: `workflow not found: ${value}. Add it with factory add-workflow, or give a path.`,
		);
	}
	return load(basename(dir), dir);
}

function load(name: string, dir: string): Workflow {
	const pick = (rel: string): string => {
		const own = join(dir, rel);
		return existsSync(own) ? own : join(DEFAULT_WORKFLOW_DIR, rel);
	};
	const agents: Record<string, string> = {};
	for (const base of new Set([DEFAULT_WORKFLOW_DIR, dir])) {
		const agentsDir = join(base, "agents");
		if (!existsSync(agentsDir)) continue;
		for (const file of readdirSync(agentsDir)) {
			if (file.endsWith(".md"))
				agents[file.slice(0, -3)] = join(agentsDir, file);
		}
	}
	return {
		name,
		dir,
		process: pick("process.yaml"),
		reviews: pick("reviews.yaml"),
		agents,
	};
}

/** File `rel` of the workflow, or of the default workflow when the workflow lacks it. */
export function workflowFile(workflow: Workflow, rel: string): string {
	const own = join(workflow.dir, rel);
	return existsSync(own) ? own : join(DEFAULT_WORKFLOW_DIR, rel);
}
