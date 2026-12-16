export type StepType = "agent" | "script" | "reviews" | "human";

export interface Step {
	id: string;
	type: StepType;
	/** Agent name, script command, reviews file, or human mode (approve, feedback). */
	target: string;
	on_fail?: string;
	goto?: string[];
}

export interface Process {
	steps: Step[];
}

/** Where a task stands in its process. */
export interface Progress {
	step: string;
	status: "active" | "blocked" | "done";
	failed_reviews: number;
}

export class ProcessError extends Error {
	override name = "ProcessError";
}

const TYPES: StepType[] = ["agent", "script", "reviews", "human"];
const STEP_KEYS = ["id", ...TYPES, "on_fail", "goto"];

export function parseProcess(text: string, file: string): Process {
	const fail = (message: string): never => {
		throw new ProcessError(`${file}: ${message}`);
	};

	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text);
	} catch (e) {
		return fail(`invalid YAML (${(e as Error).message})`);
	}
	const list = (raw as { steps?: unknown } | null)?.steps;
	if (!Array.isArray(list)) return fail("the process must contain steps");
	if (list.length === 0) return fail("the process must have at least one step");

	const steps = list.map((item, i): Step => {
		const data = (item ?? {}) as Record<string, unknown>;
		if (typeof data.id !== "string" || data.id === "") {
			return fail(`steps[${i}].id is required`);
		}
		const id = data.id;
		const where = `step ${id}`;
		for (const key of Object.keys(data)) {
			if (!STEP_KEYS.includes(key)) fail(`${where}: unknown key: ${key}`);
		}
		const types = TYPES.filter((t) => data[t] !== undefined);
		if (types.length === 0) {
			fail(`${where}: one type among ${TYPES.join(", ")} is required`);
		}
		if (types.length > 1)
			fail(`${where}: only one type per step (${types.join(", ")})`);
		const type = types[0] as StepType;
		const target = data[type];
		if (typeof target !== "string") fail(`${where}: ${type} must be a string`);
		if (type === "human" && target !== "approve" && target !== "feedback") {
			fail(`${where}: human must be approve or feedback`);
		}
		const step: Step = { id, type, target: target as string };
		if (data.on_fail !== undefined) {
			if (typeof data.on_fail !== "string")
				fail(`${where}: on_fail must be a step id`);
			step.on_fail = data.on_fail as string;
		}
		if (data.goto !== undefined) {
			const goto = data.goto;
			if (!Array.isArray(goto) || !goto.every((g) => typeof g === "string")) {
				fail(`${where}: goto must be a list of step ids`);
			}
			step.goto = goto as string[];
		}
		return step;
	});

	const ids = new Set<string>();
	for (const step of steps) {
		if (ids.has(step.id)) fail(`duplicate id: ${step.id}`);
		ids.add(step.id);
	}
	for (const step of steps) {
		if (step.on_fail && !ids.has(step.on_fail)) {
			fail(
				`step ${step.id}: on_fail points to an unknown step: ${step.on_fail}`,
			);
		}
		for (const g of step.goto ?? []) {
			if (!ids.has(g))
				fail(`step ${step.id}: goto points to an unknown step: ${g}`);
		}
	}
	return { steps };
}

export function firstStep(process: Process): Progress {
	return {
		step: (process.steps[0] as Step).id,
		status: "active",
		failed_reviews: 0,
	};
}

export function findStep(process: Process, id: string): Step {
	const step = process.steps.find((s) => s.id === id);
	if (!step) throw new ProcessError(`unknown step in the process: ${id}`);
	return step;
}

function assertActive(progress: Progress): void {
	if (progress.status === "blocked") {
		throw new ProcessError(
			`the task is blocked after ${progress.failed_reviews} failed reviews: the developer must decide whether to continue`,
		);
	}
	if (progress.status === "done") throw new ProcessError("the task is done");
}

/** Closes the current step with its outcome and works out what comes next. */
export function advance(
	process: Process,
	progress: Progress,
	outcome: "ok" | "fail",
	maxFailedReviews: number,
): Progress {
	assertActive(progress);
	const step = findStep(process, progress.step);

	if (outcome === "ok") {
		const failed_reviews =
			step.type === "reviews" ? 0 : progress.failed_reviews;
		const index = process.steps.indexOf(step);
		const next = process.steps[index + 1];
		if (!next) return { step: step.id, status: "done", failed_reviews };
		return { step: next.id, status: "active", failed_reviews };
	}

	if (!step.on_fail) {
		throw new ProcessError(`step ${step.id} cannot fail: it has no on_fail`);
	}
	const failed_reviews =
		progress.failed_reviews + (step.type === "reviews" ? 1 : 0);
	const status = failed_reviews >= maxFailedReviews ? "blocked" : "active";
	return { step: step.on_fail, status, failed_reviews };
}

/** The developer decides to continue after the failed reviews summary. */
export function resume(progress: Progress): Progress {
	if (progress.status !== "blocked")
		throw new ProcessError("the task is not blocked");
	return { step: progress.step, status: "active", failed_reviews: 0 };
}

/** Sends the task to a step listed in the current step's goto. */
export function goTo(
	process: Process,
	progress: Progress,
	target: string,
): Progress {
	assertActive(progress);
	const step = findStep(process, progress.step);
	if (!step.goto)
		throw new ProcessError(`step ${step.id} does not accept goto`);
	if (!step.goto.includes(target)) {
		throw new ProcessError(
			`from ${step.id}: goto can target ${step.goto.join(", ")}, not ${target}`,
		);
	}
	return {
		step: target,
		status: "active",
		failed_reviews: progress.failed_reviews,
	};
}

/** Sends the task back to the agent step before the current one (feedback at a validation). */
export function returnTo(process: Process, progress: Progress): Progress {
	assertActive(progress);
	const index = process.steps.findIndex((s) => s.id === progress.step);
	const previous = process.steps
		.slice(0, index)
		.reverse()
		.find((s) => s.type === "agent");
	if (!previous) {
		throw new ProcessError(
			`no agent step before ${progress.step}: nowhere to send the feedback`,
		);
	}
	return {
		step: previous.id,
		status: "active",
		failed_reviews: progress.failed_reviews,
	};
}
