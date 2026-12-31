// Who can take a workflow as its default: the machine and each known project (spec AC-4b).
// Pure, with type-only imports: served to the browser as /targets.js and used by the server too.

import type { WorkflowsData } from "../workflows-list";

/** The workflow to make a default: a row's name (and its project for a project's own), or the folder a marketplace clone will take. */
export interface TargetWorkflow {
	name: string;
	project?: string;
}

export interface DefaultTarget {
	/** The machine's, or a project's: a project may be named "machine" too. */
	scope: "machine" | "project";
	/** "machine" for the machine, else the known project's name. */
	target: string;
	/** The file written; null when the project's config cannot be found. */
	file: string | null;
	/** Its current default, null when not set. */
	current: string | null;
	state: "available" | "already" | "disabled";
	/** Why it is disabled. */
	reason?: string;
}

/**
 * A target's key, as the popup's checkboxes carry it: "machine" for the machine,
 * "project:<name>" for a project, so a project named "machine" stays apart.
 */
export function targetKey(t: Pick<DefaultTarget, "scope" | "target">): string {
	return t.scope === "machine" ? "machine" : `project:${t.target}`;
}

/** The name without the factory prefixes, as `workflowTitle` gives it (kept here: this module has no runtime imports). */
function title(name: string): string {
	if (name === "factory-workflow") return name;
	return name.replace(/^factory-(workflow-)?(?=.)/, "");
}

/**
 * The machine, then each known project (in the data's order), for the workflow: can
 * take it, already has it as its default, or cannot take it and why.
 */
export function defaultTargets(
	data: WorkflowsData,
	workflow: TargetWorkflow,
): DefaultTarget[] {
	const { name, project: owner } = workflow;
	const short = title(name);
	// A row of the list; none for a marketplace workflow not installed yet.
	const row = data.rows.find((r) =>
		owner === undefined
			? r.kind !== "project" && r.name === name
			: r.kind === "project" && r.project === owner && r.name === name,
	);
	// Without a row, a value names this workflow only when it resolves to no folder yet:
	// `default` is the built-in, and a short name may already run another installed folder.
	const resolves = (value: string, project?: string) =>
		data.rows.some(
			(r) =>
				(r.kind !== "project" || r.project === project) &&
				(r.name === value || r.short === value),
		);
	const names = (value: string | null, project?: string) =>
		value !== null &&
		(value === name || value === short) &&
		!resolves(value, project);
	const ownOf = (project: string) =>
		`a workflow of the project ${owner}: only ${owner} can take it, not ${project}`;

	const machine: DefaultTarget = {
		scope: "machine",
		target: "machine",
		file: data.machine.file,
		current: data.machine.value,
		state: "available",
	};
	if (owner !== undefined) {
		machine.state = "disabled";
		machine.reason = `a workflow of the project ${owner}: only ${owner} can take it, not the machine`;
	} else if (data.machine.error !== null) {
		machine.state = "disabled";
		machine.reason = data.machine.error;
	} else if (row ? row.machine_default : names(data.machine.value))
		machine.state = "already";

	const projects = data.projects.map((p): DefaultTarget => {
		const target: DefaultTarget = {
			scope: "project",
			target: p.name,
			file: p.file,
			current: p.value,
			state: "available",
		};
		const disable = (reason: string) => {
			target.state = "disabled";
			target.reason = reason;
			return target;
		};
		if (p.error !== null) return disable(p.error);
		if (owner !== undefined && owner !== p.name) return disable(ownOf(p.name));
		if (owner === undefined) {
			// The project's own folder of that name wins over the installed one.
			const shadow = data.rows.find(
				(r) =>
					r.kind === "project" &&
					r.project === p.name &&
					(r.name === name || r.name === short),
			);
			if (shadow)
				return disable(
					`shadowed in ${p.name} by its own folder ${shadow.dir}: ${name} would run that folder`,
				);
		}
		if (row ? row.default_of.includes(p.name) : names(p.value, p.name))
			target.state = "already";
		return target;
	});
	return [machine, ...projects];
}
