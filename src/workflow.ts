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
 * Resolves a workflow: the config's, or the one chosen for a task. `value` is a path
 * (relative to the main repo), `default`, or the name of a workflow added with
 * add-workflow, stored in `<home>/workflows/<name>`; a git workflow also answers to its
 * name without the `factory-` or `factory-workflow-` prefix. Any file missing from it
 * comes from the default workflow.
 */
export function resolveWorkflow(
	value: string | null,
	projectRoot: string,
	home: string,
): Workflow {
	if (value === null) return load("default", DEFAULT_WORKFLOW_DIR);

	const isPath =
		isAbsolute(value) || value.startsWith(".") || value.includes("/");
	if (isPath) {
		const dir = resolve(projectRoot, value);
		if (!isDir(dir))
			throw new WorkflowError(
				`workflow not found: ${value} (looked in ${dir})`,
			);
		return load(basename(dir), dir);
	}

	const root = join(home, "workflows");
	const installed = installedWorkflows(home);
	const name = installed.includes(value)
		? value
		: installed.find((n) => shortName(n) === value);
	if (name) return load(name, join(root, name));
	if (value === "default") return load("default", DEFAULT_WORKFLOW_DIR);
	throw new WorkflowError(
		`workflow not found: ${value} (looked in ${root}). Installed: ${
			installed.length > 0 ? `${installed.join(", ")}.` : "none."
		} Add one with factory add-workflow <folder or git URL>, or give a path.`,
	);
}

/** Workflows added with add-workflow: the folders of `<home>/workflows`, sorted. */
export function installedWorkflows(home: string): string[] {
	const root = join(home, "workflows");
	if (!existsSync(root)) return [];
	return readdirSync(root)
		.filter((name) => isDir(join(root, name)))
		.sort();
}

/** A git workflow's name without the factory prefixes, as the marketplace shows it. */
function shortName(name: string): string {
	return name.replace(/^factory-(workflow-)?(?=.)/, "");
}

function isDir(path: string): boolean {
	return existsSync(path) && statSync(path).isDirectory();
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
