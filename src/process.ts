export type StepType = "agent" | "script" | "reviews" | "human";

export interface Step {
	id: string;
	type: StepType;
	/** Nom de l'agent, chemin du script, fichier de reviews, ou mode humain (approve, feedback). */
	target: string;
	on_fail?: string;
	goto?: string[];
}

export interface Process {
	steps: Step[];
}

/** Où en est une tâche dans son processus. */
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
		throw new ProcessError(`${file} : ${message}`);
	};

	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text);
	} catch (e) {
		return fail(`YAML invalide (${(e as Error).message})`);
	}
	const list = (raw as { steps?: unknown } | null)?.steps;
	if (!Array.isArray(list)) return fail("le processus doit contenir steps");
	if (list.length === 0)
		return fail("le processus doit avoir au moins une étape");

	const steps = list.map((item, i): Step => {
		const data = (item ?? {}) as Record<string, unknown>;
		if (typeof data.id !== "string" || data.id === "") {
			return fail(`steps[${i}].id est obligatoire`);
		}
		const id = data.id;
		const where = `étape ${id}`;
		for (const key of Object.keys(data)) {
			if (!STEP_KEYS.includes(key)) fail(`${where} : clé inconnue : ${key}`);
		}
		const types = TYPES.filter((t) => data[t] !== undefined);
		if (types.length === 0) {
			fail(`${where} : un type parmi ${TYPES.join(", ")} est obligatoire`);
		}
		if (types.length > 1)
			fail(`${where} : un seul type par étape (${types.join(", ")})`);
		const type = types[0] as StepType;
		const target = data[type];
		if (typeof target !== "string")
			fail(`${where} : ${type} doit être un texte`);
		if (type === "human" && target !== "approve" && target !== "feedback") {
			fail(`${where} : human vaut approve ou feedback`);
		}
		const step: Step = { id, type, target: target as string };
		if (data.on_fail !== undefined) {
			if (typeof data.on_fail !== "string")
				fail(`${where} : on_fail doit être un id d'étape`);
			step.on_fail = data.on_fail as string;
		}
		if (data.goto !== undefined) {
			const goto = data.goto;
			if (!Array.isArray(goto) || !goto.every((g) => typeof g === "string")) {
				fail(`${where} : goto doit être une liste d'ids d'étapes`);
			}
			step.goto = goto as string[];
		}
		return step;
	});

	const ids = new Set<string>();
	for (const step of steps) {
		if (ids.has(step.id)) fail(`id en double : ${step.id}`);
		ids.add(step.id);
	}
	for (const step of steps) {
		if (step.on_fail && !ids.has(step.on_fail)) {
			fail(
				`étape ${step.id} : on_fail vise une étape inconnue : ${step.on_fail}`,
			);
		}
		for (const g of step.goto ?? []) {
			if (!ids.has(g))
				fail(`étape ${step.id} : goto vise une étape inconnue : ${g}`);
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
	if (!step) throw new ProcessError(`étape inconnue dans le processus : ${id}`);
	return step;
}

function assertActive(progress: Progress): void {
	if (progress.status === "blocked") {
		throw new ProcessError(
			`la tâche est bloquée après ${progress.failed_reviews} reviews en échec : le développeur doit décider s'il continue`,
		);
	}
	if (progress.status === "done")
		throw new ProcessError("la tâche est terminée");
}

/** Clôt l'étape courante avec son résultat et calcule la suite. */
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
		throw new ProcessError(
			`l'étape ${step.id} ne peut pas échouer : elle n'a pas de on_fail`,
		);
	}
	const failed_reviews =
		progress.failed_reviews + (step.type === "reviews" ? 1 : 0);
	const status = failed_reviews >= maxFailedReviews ? "blocked" : "active";
	return { step: step.on_fail, status, failed_reviews };
}

/** Le développeur décide de continuer après le récap des reviews en échec. */
export function resume(progress: Progress): Progress {
	if (progress.status !== "blocked")
		throw new ProcessError("la tâche n'est pas bloquée");
	return { step: progress.step, status: "active", failed_reviews: 0 };
}

/** Renvoie vers une étape listée dans le goto de l'étape courante. */
export function goTo(
	process: Process,
	progress: Progress,
	target: string,
): Progress {
	assertActive(progress);
	const step = findStep(process, progress.step);
	if (!step.goto)
		throw new ProcessError(`l'étape ${step.id} n'accepte pas de goto`);
	if (!step.goto.includes(target)) {
		throw new ProcessError(
			`depuis ${step.id} : goto possible vers ${step.goto.join(", ")}, pas vers ${target}`,
		);
	}
	return {
		step: target,
		status: "active",
		failed_reviews: progress.failed_reviews,
	};
}

/** Renvoie à l'étape agent qui précède l'étape courante (retours à une validation). */
export function returnTo(process: Process, progress: Progress): Progress {
	assertActive(progress);
	const index = process.steps.findIndex((s) => s.id === progress.step);
	const previous = process.steps
		.slice(0, index)
		.reverse()
		.find((s) => s.type === "agent");
	if (!previous) {
		throw new ProcessError(
			`aucune étape agent avant ${progress.step} : rien à qui renvoyer les retours`,
		);
	}
	return {
		step: previous.id,
		status: "active",
		failed_reviews: progress.failed_reviews,
	};
}
