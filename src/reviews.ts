import { readFileSync } from "node:fs";
import { type Preset, presetFile } from "./preset";
import type { Step } from "./process";

export type Review =
	| { id: string; kind: "script"; run: string }
	| { id: string; kind: "agent"; agent: string; run: string };

export class ReviewsError extends Error {
	override name = "ReviewsError";
}

const KEYS = ["id", "script", "agent", "command"];

export function parseReviews(text: string, file: string): Review[] {
	const fail = (message: string): never => {
		throw new ReviewsError(`${file} : ${message}`);
	};
	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text);
	} catch (e) {
		return fail(`YAML invalide (${(e as Error).message})`);
	}
	const list = (raw as { reviews?: unknown } | null)?.reviews;
	if (!Array.isArray(list)) return fail("le fichier doit contenir reviews");

	const ids = new Set<string>();
	return list.map((item, i): Review => {
		const data = (item ?? {}) as Record<string, unknown>;
		if (typeof data.id !== "string" || data.id === "")
			return fail(`reviews[${i}].id est obligatoire`);
		const id = data.id;
		if (ids.has(id)) fail(`id en double : ${id}`);
		ids.add(id);
		for (const key of Object.keys(data)) {
			if (!KEYS.includes(key)) fail(`review ${id} : clé inconnue : ${key}`);
		}
		const { script, agent, command } = data;
		if (script === undefined && agent === undefined)
			fail(`review ${id} : script ou agent est obligatoire`);
		if (script !== undefined && agent !== undefined)
			fail(`review ${id} : script ou agent, pas les deux`);
		if (script !== undefined) {
			if (typeof script !== "string")
				fail(`review ${id} : script doit être un texte`);
			return { id, kind: "script", run: script as string };
		}
		if (typeof agent !== "string")
			return fail(`review ${id} : agent doit être un texte`);
		if (typeof command !== "string")
			return fail(
				`review ${id} : command est obligatoire pour une review agent`,
			);
		return { id, kind: "agent", agent, run: command };
	});
}

/** Verdict d'un rapport de review déposé par l'agent : en-tête YAML `verdict: pass|fail`. */
export function readVerdict(file: string): "pass" | "fail" {
	const text = readFileSync(file, "utf8");
	const header = text.match(/^---\n([\s\S]*?)\n---/)?.[1];
	let verdict: unknown;
	try {
		verdict = header
			? (Bun.YAML.parse(header) as { verdict?: unknown })?.verdict
			: undefined;
	} catch {
		verdict = undefined;
	}
	if (verdict !== "pass" && verdict !== "fail") {
		throw new ReviewsError(
			`${file} : l'en-tête du rapport doit dire verdict, et verdict vaut pass ou fail`,
		);
	}
	return verdict;
}

/** Reviews d'une étape reviews, lues dans le fichier du preset (ou du preset par défaut). */
export function loadReviews(preset: Preset, step: Step): Review[] {
	const file = presetFile(preset, step.target);
	return parseReviews(readFileSync(file, "utf8"), file);
}
