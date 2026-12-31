// Which workflow a project uses (project default, machine default, built-in), and changing the defaults.

import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
	CONFIG_FILES,
	type Config,
	clearWorkflowInConfig,
	loadConfig,
	setWorkflowInConfig,
} from "./config";
import {
	type FindOptions,
	type FoundWorkflow,
	findWorkflow,
} from "./find-workflow";
import {
	machineConfigFile,
	readMachineConfig,
	setMachineWorkflow,
} from "./machine-config";
import { workflowTitle } from "./marketplace";
import { listTasks, updateTask } from "./state";
import { type Ctx, isInside, requireConfig } from "./task";
import { validateWorkflow } from "./validate-workflow";
import {
	isWorkflowPath,
	resolveWorkflow,
	type Workflow,
	WorkflowError,
} from "./workflow";

export type DefaultFrom = "project" | "machine" | "built-in";

/** The workflow a project resolves to: null ref means the built-in `default`. */
export interface Effective {
	ref: string | null;
	from: DefaultFrom;
	/** File that sets it, when it is the project's or the machine's. */
	file?: string;
}

export function effectiveWorkflow(config: Config, home: string): Effective {
	if (config.workflow !== null)
		return { ref: config.workflow, from: "project", file: config.file };
	const machine = readMachineConfig(home);
	if (machine.workflow !== null)
		return { ref: machine.workflow, from: "machine", file: machine.file };
	return { ref: null, from: "built-in" };
}

/** Resolves the effective workflow; a machine default not found names the machine config. */
export function resolveEffective(config: Config, home: string): Workflow {
	const effective = effectiveWorkflow(config, home);
	return resolveRef(effective, config.root, home);
}

/** Resolves a ref found by effectiveWorkflow, naming the machine config when it comes from there. */
export function resolveRef(
	effective: Effective,
	root: string,
	home: string,
): Workflow {
	try {
		// The machine's workflow is an installed one, never a project's own folder.
		return resolveWorkflow(
			effective.ref,
			effective.from === "machine" ? home : root,
			home,
		);
	} catch (e) {
		if (effective.from === "machine" && e instanceof WorkflowError)
			throw new WorkflowError(
				`${machineConfigFile(home)}: machine default: ${e.message}`,
			);
		throw e;
	}
}

/**
 * The ref a project resolves to from its own value and the machine's, ready to be
 * resolved from the project's root (and recorded in a task).
 */
export function effectiveRef(
	projectValue: string | null,
	machineValue: string | null,
	root: string,
	home: string,
): string | null {
	if (projectValue !== null) return projectValue;
	return machineValue === null ? null : machineRefIn(machineValue, root, home);
}

/**
 * The machine's workflow named so that the project's root resolves it to the installed
 * folder: its name, or that folder's path when the project has its own folder of the
 * same name. The name as it is when it is not installed.
 */
export function machineRefIn(
	value: string,
	root: string,
	home: string,
): string {
	if (isWorkflowPath(value)) return value;
	let installed: string;
	try {
		installed = resolveWorkflow(value, home, home).dir;
	} catch {
		return value;
	}
	try {
		if (resolveWorkflow(value, root, home).dir === installed) return value;
	} catch {
		// not found from the project: its path names it
	}
	return installed;
}

export interface DefaultChoice {
	scope: "project" | "machine";
	/**
	 * Root of the project whose default changes, or to look workflows up from; for the
	 * machine, FACTORY_HOME itself stands for no project.
	 */
	root: string;
	/** Workflow to make the default; null clears it. */
	value: string | null;
}

/**
 * Finds and checks a workflow to make a default, looked up from `root` (spec AC-7).
 * With `machine`, refuses a project's own workflow or a folder: every project uses the
 * machine default.
 */
export function checkDefault(
	ctx: Ctx,
	value: string,
	root: string,
	options: FindOptions & { machine?: boolean } = {},
): FoundWorkflow {
	const { machine = false, ...find } = options;
	if (machine && isWorkflowPath(value))
		throw new WorkflowError(machineRefusal(value));
	const found = findWorkflow(ctx, root, value, { update: "no", ...find });
	if (machine && !machineCanTake(ctx, value, found, root))
		throw new WorkflowError(machineRefusal(value));
	if (found.origin === "local") validateWorkflow(found.dir, root, ctx.home);
	return found;
}

/** False for a folder or a project's own workflow (looked up from `root`): every project uses the machine default. */
function machineCanTake(
	ctx: Ctx,
	value: string,
	found: FoundWorkflow,
	root: string,
): boolean {
	if (isWorkflowPath(value)) return false;
	const own = join(root, "workflows");
	return (
		resolve(own) === resolve(ctx.home, "workflows") || !isInside(found.dir, own)
	);
}

/**
 * Writes a checked workflow (null clears) as the default of the machine or of the
 * project at `root`, after pinning the tasks it would move (spec AC-14). The value
 * written is the short name when it resolves to the same folder from there.
 */
export function writeDefault(
	ctx: Ctx,
	target: { scope: "project" | "machine"; root: string },
	value: string | null,
	found: FoundWorkflow | null,
): { file: string; ref: string | null } {
	const { scope } = target;
	const config = scope === "project" ? requireConfig(target.root) : null;
	const file = config ? config.file : machineConfigFile(ctx.home);
	const root = config ? config.root : ctx.home;
	let ref: string | null = null;
	if (value !== null && found !== null)
		// A folder named as a path stays a path, as the developer wrote it.
		ref = isWorkflowPath(value) ? found.ref : shortRef(found, root, ctx.home);

	pinTasks(ctx.home, { scope, root, value: ref });
	if (config) {
		if (ref === null) clearWorkflowInConfig(file);
		else setWorkflowInConfig(file, ref);
	} else setMachineWorkflow(ctx.home, ref);
	return { file, ref };
}

/** `withProject`: the project is chosen too, so --default is not the advice. */
function machineRefusal(value: string, withProject = false): string {
	const base = `${value} is a project's own workflow or a folder: it cannot be the machine default, which every project uses. Choose the built-in default or an installed workflow`;
	return withProject
		? base
		: `${base}, or make it the project's default with --default`;
}

/** The workflow's short name, or its folder name, when it resolves to the same folder; else how it was found. */
function shortRef(found: FoundWorkflow, root: string, home: string): string {
	const name = basename(found.dir);
	for (const candidate of [workflowTitle(name), name]) {
		if (candidate === found.ref) return candidate;
		try {
			if (resolveWorkflow(candidate, root, home).dir === found.dir)
				return candidate;
		} catch {
			// not this one
		}
	}
	return found.ref;
}

/**
 * Records the current workflow of each task without `workflow_ref` that would resolve
 * to another workflow once the default changes (spec AC-14). Done tasks too: their
 * detail page loads their workflow to show their steps.
 */
export function pinTasks(home: string, change: DefaultChoice): void {
	// A project change writes only the project file: an unreadable machine config does
	// not block it, and the tasks whose workflow depends on it are left as they are.
	let machine: string | null | undefined;
	try {
		machine = readMachineConfig(home).workflow;
	} catch (e) {
		if (change.scope !== "project") throw e;
		machine = undefined;
	}
	const tasks = listTasks(home).filter((t) => t.workflow_ref === undefined);
	for (const task of tasks) {
		let config: Config | null;
		try {
			config = loadConfig(task.project_root);
		} catch {
			continue;
		}
		if (!config) continue;
		const own =
			change.scope === "project" &&
			resolve(config.root) === resolve(change.root);
		if (change.scope === "project" && !own) continue;
		if (machine === undefined && config.workflow === null) continue;
		const known: string | null = machine ?? null;
		const ref = (p: string | null, m: string | null) =>
			effectiveRef(p, m, config.root, home);
		const before = ref(config.workflow, known);
		const after =
			change.scope === "project"
				? ref(change.value, known)
				: ref(config.workflow, change.value);
		const now = dirOf(before, config.root, home);
		if (now === null) continue;
		if (dirOf(after, config.root, home) === now) continue;
		updateTask(home, task.project, task.branch, () => ({
			workflow_ref: before ?? "default",
		}));
	}
}

function dirOf(ref: string | null, root: string, home: string): string | null {
	try {
		return resolveWorkflow(ref, root, home).dir;
	} catch {
		return null;
	}
}

/** What happened to one target of chooseDefaults. */
export interface DefaultResult {
	/** The machine's, or a project's: a project may be named "machine" too. */
	scope: "machine" | "project";
	/** "machine" for the machine, else the project's name. */
	target: string;
	/** File written, or that could not be. */
	file: string | null;
	/** Value written, null when cleared or not written. */
	ref: string | null;
	written: boolean;
	error?: string;
}

/**
 * Checks the workflow once, then writes it as the default of the machine and of each
 * project root, each in its own try: one that fails does not stop the others (spec AC-4c).
 * The workflow is looked up from `from`: by default the only project when there is
 * one, else FACTORY_HOME (the built-in and installed workflows).
 */
export function chooseDefaults(
	ctx: Ctx,
	choice: {
		value: string | null;
		machine: boolean;
		/** Project roots, or a project's name and root to answer with that name. */
		roots: (string | { name: string; root: string })[];
		from?: string;
	},
	options: FindOptions = {},
): DefaultResult[] {
	const { value, machine, roots } = choice;
	const projects = roots.map((r) =>
		typeof r === "string" ? { name: projectName(r), root: r } : r,
	);
	const only = projects.length === 1 ? projects[0]?.root : undefined;
	const from = choice.from ?? only ?? ctx.home;
	// Checked without the machine restriction: it fails the machine target only.
	const found = value === null ? null : checkDefault(ctx, value, from, options);
	const machineError =
		machine &&
		value !== null &&
		found !== null &&
		!machineCanTake(ctx, value, found, from)
			? machineRefusal(value, projects.length > 0)
			: null;

	const targets: {
		name: string;
		scope: "project" | "machine";
		root: string;
	}[] = [
		...(machine
			? [{ name: "machine", scope: "machine" as const, root: ctx.home }]
			: []),
		...projects.map(({ name, root }) => ({
			name,
			scope: "project" as const,
			root,
		})),
	];
	return targets.map(({ name, scope, root }): DefaultResult => {
		try {
			if (scope === "machine" && machineError !== null)
				throw new WorkflowError(machineError);
			const { file, ref } = writeDefault(ctx, { scope, root }, value, found);
			return { scope, target: name, file, ref, written: true };
		} catch (e) {
			return {
				scope,
				target: name,
				file:
					scope === "machine"
						? machineConfigFile(ctx.home)
						: configFileOf(root),
				ref: null,
				written: false,
				error: (e as Error).message,
			};
		}
	});
}

/** The project's name from its config, else its folder's name. */
function projectName(root: string): string {
	try {
		return loadConfig(root)?.project ?? basename(root);
	} catch {
		return basename(root);
	}
}

/** The project's config file, even when it cannot be read; null when there is none. */
function configFileOf(root: string): string | null {
	for (const rel of CONFIG_FILES) {
		const file = join(root, rel);
		if (existsSync(file)) return file;
	}
	return null;
}
