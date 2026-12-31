// Removing an installed workflow, unless a default or an open task still uses it.

import { existsSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Config, loadConfig } from "./config";
import { effectiveRef } from "./defaults";
import { gitRepoName, isGitUrl } from "./find-workflow";
import { readMachineConfig } from "./machine-config";
import { workflowTitle } from "./marketplace";
import { listTasks } from "./state";
import { isInside } from "./task";
import { installedWorkflows, resolveWorkflow, WorkflowError } from "./workflow";

export interface Uninstalled {
	/** Folder deleted. */
	dir: string;
	/** What could not be checked, such as a project config that cannot be read. */
	warnings: string[];
}

/** The installed folder a name gives: the folder itself, or its short name (`web` for factory-workflow-web). */
function installedFolder(home: string, given: string): string {
	const installed = installedWorkflows(home);
	if (installed.includes(given)) return given;
	const matches = installed.filter((f) => workflowTitle(f) === given);
	if (matches.length === 1) return matches[0] as string;
	if (matches.length > 1)
		throw new WorkflowError(
			`${given} names several installed workflows: ${matches.join(", ")}. Give the folder name: factory workflow <folder> --uninstall`,
		);
	const list = installed.length > 0 ? installed.join(", ") : "none";
	throw new WorkflowError(
		`${given} is not an installed workflow (${join(home, "workflows")}): only installed workflows can be uninstalled. Installed workflows: ${list}`,
	);
}

/**
 * Deletes an installed workflow. Refused for the machine default, the default of a
 * project the factory knows (one with a task) or of the project `cwd` is in (from the
 * terminal), and a workflow an open task uses.
 */
export function uninstallWorkflow(
	home: string,
	given: string,
	options: { cwd?: string } = {},
): Uninstalled {
	const name = installedFolder(home, given);
	const root = join(home, "workflows");
	const dir = join(root, name);
	const warnings: string[] = [];
	const names = (ref: string | null) =>
		ref !== null && (ref === name || ref === workflowTitle(name));

	let machine: string | null = null;
	let machineKnown = false;
	try {
		const config = readMachineConfig(home);
		machine = config.workflow;
		machineKnown = true;
		if (machine !== null && resolvesTo(machine, home, home, dir))
			throw new WorkflowError(
				`${name} is the machine default (${config.file}): clear or change the machine default first`,
			);
	} catch (e) {
		if (e instanceof WorkflowError) throw e;
		warnings.push(
			`the machine default could not be checked: ${(e as Error).message}`,
		);
	}

	const tasks = listTasks(home);
	const configs = new Map<string, Config | null>();
	const roots = new Set(tasks.map((t) => t.project_root));
	// From the terminal, the project at hand counts too; FACTORY_HOME stands for no project.
	const { cwd } = options;
	if (
		cwd !== undefined &&
		!isInside(cwd, home) &&
		![...roots].some((r) => isInside(cwd, r))
	)
		roots.add(cwd);
	for (const projectRoot of roots) {
		let config: Config | null = null;
		try {
			config = loadConfig(projectRoot);
		} catch (e) {
			warnings.push(
				`the default of the project in ${projectRoot} could not be checked: ${(e as Error).message}`,
			);
		}
		configs.set(projectRoot, config);
		if (config?.workflow && resolvesTo(config.workflow, config.root, home, dir))
			throw new WorkflowError(
				`${name} is the default of ${config.project} (${config.file}): change the default of ${config.project} in ${config.file} first`,
			);
	}

	for (const task of tasks.filter((t) => t.progress.status !== "done")) {
		const config = configs.get(task.project_root) ?? null;
		const projectRoot = config?.root ?? task.project_root;
		const ref =
			task.workflow_ref ??
			effectiveRef(config?.workflow ?? null, machine, projectRoot, home);
		let uses: boolean;
		if (ref !== null && isGitUrl(ref))
			uses = resolvesTo(ref, projectRoot, home, dir);
		else
			try {
				uses = resolveWorkflow(ref, projectRoot, home).dir === dir;
			} catch {
				uses = names(ref) || task.workflow === name;
			}
		// An older task follows the effective workflow; with the machine default unknown
		// that guess may be wrong, so the workflow it started with counts too.
		if (!uses && task.workflow_ref === undefined && !machineKnown)
			uses = names(task.workflow);
		if (uses)
			throw new WorkflowError(
				`${name} is used by the open task ${task.project} ${task.branch}: finish or remove the task first`,
			);
	}

	if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
	return { dir, warnings };
}

function resolvesTo(
	ref: string,
	projectRoot: string,
	home: string,
	dir: string,
): boolean {
	// A git URL is cloned into <home>/workflows/<repo name>.
	if (isGitUrl(ref))
		return (
			dirname(dir) === join(home, "workflows") &&
			gitRepoName(ref) === basename(dir)
		);
	try {
		return resolveWorkflow(ref, projectRoot, home).dir === dir;
	} catch {
		return false;
	}
}
