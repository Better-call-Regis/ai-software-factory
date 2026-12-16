import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	EMBEDDED_PRESET,
	materializePreset,
	SKILL_CONTENT,
} from "../src/embedded";
import { defaultPresetDir } from "../src/preset";
import { tmp } from "./helpers";

const ROOT = resolve(import.meta.dir, "..");

function files(dir: string, prefix = ""): string[] {
	return readdirSync(join(dir, prefix)).flatMap((name) => {
		const rel = prefix ? `${prefix}/${name}` : name;
		return statSync(join(dir, rel)).isDirectory() ? files(dir, rel) : [rel];
	});
}

describe("fichiers embarqués dans le binaire", () => {
	test("le preset par défaut embarqué contient tous ses fichiers, à l'identique", () => {
		const dir = join(ROOT, "presets/default");
		expect(Object.keys(EMBEDDED_PRESET).sort()).toEqual(files(dir).sort());
		for (const [rel, content] of Object.entries(EMBEDDED_PRESET)) {
			expect(content).toBe(readFileSync(join(dir, rel), "utf8"));
		}
	});

	test("le skill embarqué est celui du repo", () => {
		expect(SKILL_CONTENT).toBe(
			readFileSync(join(ROOT, "skill/factory/SKILL.md"), "utf8"),
		);
	});

	test("materializePreset écrit le preset sur disque et répare un fichier modifié", () => {
		const dir = join(tmp(), "default");
		expect(materializePreset(dir)).toBe(dir);
		expect(readFileSync(join(dir, "agents/builder.md"), "utf8")).toBe(
			EMBEDDED_PRESET["agents/builder.md"],
		);
		writeFileSync(join(dir, "process.yaml"), "abîmé");
		materializePreset(dir);
		expect(readFileSync(join(dir, "process.yaml"), "utf8")).toBe(
			EMBEDDED_PRESET["process.yaml"],
		);
	});
});

describe("defaultPresetDir", () => {
	test("utilise le dossier du repo quand il existe, sinon le preset embarqué en cache", () => {
		const source = join(ROOT, "presets/default");
		const cache = join(tmp(), "cache");
		expect(defaultPresetDir(source, cache)).toBe(source);
		expect(defaultPresetDir("/$bunfs/root/presets/default", cache)).toBe(cache);
		expect(readFileSync(join(cache, "process.yaml"), "utf8")).toBe(
			EMBEDDED_PRESET["process.yaml"],
		);
	});
});
