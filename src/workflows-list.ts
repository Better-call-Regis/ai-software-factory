// What the dashboard's Workflows view shows: the workflows of the machine and of every known project, and the defaults.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config";
import type { DefaultFrom } from "./defaults";
import { isGitUrl } from "./find-workflow";
import { processGraph } from "./graph";
import { readMachineConfig } from "./machine-config";
import { workflowTitle } from "./marketplace";
import { parseProcess, type StepType } from "./process";
import { listTasks } from "./state";
import { defaultDir, installedWorkflows, resolveWorkflow } from "./workflow";

export type WorkflowKind = "built-in" | "project" | "installed";

export interface WorkflowRow {
	/** Folder name (`default` for the built-in one). */
	name: string;
	/** Name without the factory prefixes. */
	short: string;
	kind: WorkflowKind;
	/** The project a project workflow belongs to. */
	project?: string;
	/** Git remote URL, else the folder. */
	source: string;
	dir: string;
	/** Null when its process cannot be read. */
	steps: number | null;
	graph: string | null;
	types: StepType[];
	error: string | null;
	/** Projects whose own folder of the same name wins over this installed one. */
	shadowed_in: string[];
	/** Projects whose default it is. */
	default_of: string[];
	machine_default: boolean;
}

export interface KnownProject {
	name: string;
	root: string;
}

/** A known project's default and the workflow its new tasks start with. */
export interface ProjectDefault {
	name: string;
	root: string;
	/** Its config file, null when it cannot be found. */
	file: string | null;
	value: string | null;
	error: string | null;
	/**
	 * The workflow the project uses; null when it cannot be told. `missing` when it
	 * cannot be found: new tasks would fail.
	 */
	effective: { name: string; from: DefaultFrom; missing?: true } | null;
}

export interface DefaultsInfo {
	machine: {
		file: string;
		value: string | null;
		error: string | null;
		/** It names a workflow no longer on the machine. */
		missing: boolean;
	};
	/** One per known project, sorted by name. */
	projects: ProjectDefault[];
}

/** What GET /api/workflows answers. */
export type WorkflowsData = DefaultsInfo & { rows: WorkflowRow[] };

/** The project's own workflow folders, sorted. */
export function projectWorkflows(root: string): string[] {
	const dir = join(root, "workflows");
	if (!isDir(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name !== "default" && isDir(join(dir, name)))
		.sort();
}

/** The projects the factory has a task for, with the root of their most recent task, sorted by name. */
export function knownProjects(home: string): KnownProject[] {
	const roots = new Map<string, string>();
	// listTasks gives the most recent first: the first root seen for a project wins.
	for (const task of listTasks(home))
		if (!roots.has(task.project)) roots.set(task.project, task.project_root);
	return [...roots]
		.map(([name, root]) => ({ name, root }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The built-in workflow, each project's own (grouped by project, in the order given),
 * then the installed ones. `info` saves reading the defaults again.
 */
export function listWorkflows(
	home: string,
	projects: KnownProject[],
	info: DefaultsInfo = defaultsInfo(home, projects),
): WorkflowRow[] {
	const resolved = (value: string | null, from: string): string | null => {
		if (!value) return null;
		try {
			return resolveWorkflow(value, from, home).dir;
		} catch {
			return null;
		}
	};
	// The machine's workflow is an installed one, never a project's own folder.
	const machineDir = resolved(info.machine.value, home);
	const readable = info.projects.filter((p) => p.error === null);
	const defaults = readable.map((p) => ({
		name: p.name,
		dir: resolved(p.value, p.root),
	}));
	const own = readable.map((p) => ({
		name: p.name,
		root: p.root,
		folders: projectWorkflows(p.root),
	}));

	const make = (
		kind: WorkflowKind,
		name: string,
		dir: string,
		project?: string,
	): WorkflowRow => ({
		name,
		short: workflowTitle(name),
		kind,
		...(project === undefined ? {} : { project }),
		source: kind === "installed" ? (remote(dir) ?? dir) : dir,
		dir,
		...readProcess(dir),
		shadowed_in:
			kind === "installed"
				? own
						.filter(
							(p) =>
								p.folders.includes(name) ||
								p.folders.includes(workflowTitle(name)),
						)
						.map((p) => p.name)
				: [],
		default_of: defaults.filter((d) => d.dir === dir).map((d) => d.name),
		machine_default: machineDir === dir,
	});
	return [
		make("built-in", "default", defaultDir()),
		...own.flatMap((p) =>
			p.folders.map((n) =>
				make("project", n, join(p.root, "workflows", n), p.name),
			),
		),
		...installedWorkflows(home).map((n) =>
			make("installed", n, join(home, "workflows", n)),
		),
	];
}

function readProcess(
	dir: string,
): Pick<WorkflowRow, "steps" | "graph" | "types" | "error"> {
	const file = join(dir, "process.yaml");
	try {
		if (!existsSync(file))
			return {
				steps: null,
				graph: null,
				types: [],
				error: `${file}: not found`,
			};
		const process = parseProcess(readFileSync(file, "utf8"), file);
		return {
			steps: process.steps.length,
			graph: processGraph(process),
			types: [...new Set(process.steps.map((s) => s.type))],
			error: null,
		};
	} catch (e) {
		const message = (e as Error).message;
		return {
			steps: null,
			graph: null,
			types: [],
			error: message.includes(file) ? message : `${file}: ${message}`,
		};
	}
}

/** The folder's git remote URL, null when it is not a clone. */
function remote(dir: string): string | null {
	if (!existsSync(join(dir, ".git"))) return null;
	const proc = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
		cwd: dir,
	});
	return proc.exitCode === 0 ? proc.stdout.toString().trim() || null : null;
}

export function defaultsInfo(
	home: string,
	projects: KnownProject[] = knownProjects(home),
): DefaultsInfo {
	const machine: DefaultsInfo["machine"] = {
		file: join(home, "config.yaml"),
		value: null,
		error: null,
		missing: false,
	};
	try {
		const config = readMachineConfig(home);
		machine.file = config.file;
		machine.value = config.workflow;
	} catch (e) {
		machine.error = (e as Error).message;
	}
	if (machine.value !== null) {
		try {
			resolveWorkflow(machine.value, home, home);
		} catch {
			machine.missing = true;
		}
	}
	return {
		machine,
		projects: projects.map((p) => projectDefault(home, p, machine)),
	};
}

function projectDefault(
	home: string,
	{ name, root }: KnownProject,
	machine: DefaultsInfo["machine"],
): ProjectDefault {
	const project: ProjectDefault = {
		name,
		root,
		file: null,
		value: null,
		error: null,
		effective: null,
	};
	if (!isDir(root)) {
		project.error = `project folder not found: ${root}`;
		return project;
	}
	try {
		const config = loadConfig(root);
		if (!config) project.error = `no factory config found in ${root}`;
		else {
			project.file = config.file;
			project.value = config.workflow;
		}
	} catch (e) {
		project.error = (e as Error).message;
	}
	if (project.error !== null) return project;

	let effective: ProjectDefault["effective"] = null;
	if (project.value !== null)
		effective = { name: project.value, from: "project" };
	else if (machine.error === null)
		effective =
			machine.value !== null
				? { name: machine.value, from: "machine" }
				: { name: "default", from: "built-in" };
	if (effective?.from === "machine" && machine.missing)
		effective.missing = true;
	// A git URL is cloned by `factory start`: shown as written, not checked here.
	else if (effective?.from === "project" && !isGitUrl(effective.name)) {
		try {
			resolveWorkflow(effective.name, root, home);
		} catch {
			effective.missing = true;
		}
	}
	project.effective = effective;
	return project;
}

function isDir(path: string): boolean {
	return existsSync(path) && statSync(path).isDirectory();
}
