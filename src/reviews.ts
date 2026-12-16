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
		throw new ReviewsError(`${file}: ${message}`);
	};
	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text);
	} catch (e) {
		return fail(`invalid YAML (${(e as Error).message})`);
	}
	const list = (raw as { reviews?: unknown } | null)?.reviews;
	if (!Array.isArray(list)) return fail("the file must contain reviews");

	const ids = new Set<string>();
	return list.map((item, i): Review => {
		const data = (item ?? {}) as Record<string, unknown>;
		if (typeof data.id !== "string" || data.id === "")
			return fail(`reviews[${i}].id is required`);
		const id = data.id;
		if (ids.has(id)) fail(`duplicate id: ${id}`);
		ids.add(id);
		for (const key of Object.keys(data)) {
			if (!KEYS.includes(key)) fail(`review ${id}: unknown key: ${key}`);
		}
		const { script, agent, command } = data;
		if (script === undefined && agent === undefined)
			fail(`review ${id}: script or agent is required`);
		if (script !== undefined && agent !== undefined)
			fail(`review ${id}: script or agent, not both`);
		if (script !== undefined) {
			if (typeof script !== "string")
				fail(`review ${id}: script must be a string`);
			return { id, kind: "script", run: script as string };
		}
		if (typeof agent !== "string")
			return fail(`review ${id}: agent must be a string`);
		if (typeof command !== "string")
			return fail(`review ${id}: command is required for an agent review`);
		return { id, kind: "agent", agent, run: command };
	});
}

/** Verdict of a review report written by the agent: YAML header `verdict: pass|fail`. */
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
			`${file}: the report header must give a verdict, and verdict must be pass or fail`,
		);
	}
	return verdict;
}

/** Reviews of a reviews step, read from the preset's file (or the default preset's). */
export function loadReviews(preset: Preset, step: Step): Review[] {
	const file = presetFile(preset, step.target);
	return parseReviews(readFileSync(file, "utf8"), file);
}
