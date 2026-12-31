import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import pkg from "../package.json";
import { materializeWorkflow } from "./embedded";
import { workflowTitle } from "./marketplace";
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

let found: string | null = null;

/** The default workflow's folder, looked up at its first use: a command that does not need it writes nothing. */
export function defaultDir(): string {
	found ??= defaultWorkflowDir(
		SOURCE_WORKFLOW_DIR,
		join(factoryHome(), "cache", `default-workflow-${pkg.version}`),
	);
	return found;
}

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
 * Resolves a workflow: the config's, or the one chosen for a task. `value` is a path
 * (relative to the main repo) or a name (see localWorkflow). Any file missing from it
 * comes from the default workflow.
 */
export function resolveWorkflow(
	value: string | null,
	projectRoot: string,
	home: string,
): Workflow {
	if (value === null) return load("default", defaultDir());

	if (isWorkflowPath(value)) {
		const dir = resolve(projectRoot, value);
		if (!isDir(dir))
			throw new WorkflowError(
				`workflow not found: ${value} (looked in ${dir})`,
			);
		return load(basename(dir), dir);
	}

	const dir = localWorkflow(value, projectRoot, home);
	if (dir === defaultDir()) return load("default", dir);
	if (dir) return load(basename(dir), dir);
	const root = join(home, "workflows");
	const installed = installedWorkflows(home);
	throw new WorkflowError(
		`workflow not found: ${value} (looked in ${root}). Installed: ${
			installed.length > 0 ? `${installed.join(", ")}.` : "none."
		} Run factory workflow ${value} to find it on the marketplace, or give a path.`,
	);
}

/** Whether `value` is a folder rather than a workflow's name. */
export function isWorkflowPath(value: string): boolean {
	return isAbsolute(value) || value.startsWith(".") || value.includes("/");
}

/**
 * Folder of the workflow with this name on this machine: the project's own
 * `workflows/<name>`, then `<home>/workflows/<name>`, with or without the factory
 * prefix. `default` is always the built-in workflow. Null when there is none.
 */
export function localWorkflow(
	name: string,
	projectRoot: string,
	home: string,
): string | null {
	// `default` always names the built-in workflow, whatever is installed.
	if (name === "default") return defaultDir();
	const own = join(projectRoot, "workflows", name);
	if (isDir(own)) return own;
	const installed = installedWorkflows(home);
	const found = installed.includes(name)
		? name
		: installed.find((n) => workflowTitle(n) === name);
	return found ? join(home, "workflows", found) : null;
}

/** Installed workflows: the folders of `<home>/workflows`, sorted. */
export function installedWorkflows(home: string): string[] {
	const root = join(home, "workflows");
	if (!existsSync(root)) return [];
	return readdirSync(root)
		.filter((name) => isDir(join(root, name)))
		.sort();
}

function isDir(path: string): boolean {
	return existsSync(path) && statSync(path).isDirectory();
}

function load(name: string, dir: string): Workflow {
	const pick = (rel: string): string => {
		const own = join(dir, rel);
		return existsSync(own) ? own : join(defaultDir(), rel);
	};
	const agents: Record<string, string> = {};
	for (const base of new Set([defaultDir(), dir])) {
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
	return existsSync(own) ? own : join(defaultDir(), rel);
}
