import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DEFAULT_PRESET_DIR, PresetError, resolvePreset } from "../src/preset";
import { parseProcess } from "../src/process";
import { tmp, writeTree } from "./helpers";

const home = tmp();

describe("resolvePreset", () => {
	test("sans preset, tout vient du preset par défaut", () => {
		const preset = resolvePreset(null, "/projet", home);
		expect(preset.name).toBe("default");
		expect(preset.process).toBe(join(DEFAULT_PRESET_DIR, "process.yaml"));
		expect(preset.reviews).toBe(join(DEFAULT_PRESET_DIR, "reviews.yaml"));
		expect(Object.keys(preset.agents).sort()).toEqual([
			"builder",
			"planner",
			"pr",
			"spec",
			"test-planner",
		]);
	});

	test("repli fichier par fichier sur le preset par défaut", () => {
		const root = tmp();
		writeTree(root, {
			"presets/maison/agents/builder.md": "---\nname: builder\n---\n",
			"presets/maison/agents/securite.md": "---\nname: securite\n---\n",
		});
		const preset = resolvePreset("./presets/maison", root, home);
		expect(preset.name).toBe("maison");
		expect(preset.agents.builder).toBe(
			join(root, "presets/maison/agents/builder.md"),
		);
		expect(preset.agents.securite).toBe(
			join(root, "presets/maison/agents/securite.md"),
		);
		expect(preset.agents.spec).toBe(join(DEFAULT_PRESET_DIR, "agents/spec.md"));
		expect(preset.process).toBe(join(DEFAULT_PRESET_DIR, "process.yaml"));
	});

	test("un nom simple désigne un preset ajouté par add-preset", () => {
		writeTree(home, { "presets/equipe/process.yaml": "steps: []\n" });
		const preset = resolvePreset("equipe", "/projet", home);
		expect(preset.process).toBe(join(home, "presets/equipe/process.yaml"));
	});

	test("un preset introuvable donne une erreur lisible", () => {
		expect(() => resolvePreset("./absent", "/projet", home)).toThrow(
			PresetError,
		);
		expect(() => resolvePreset("inconnu", "/projet", home)).toThrow(
			/preset introuvable : inconnu/,
		);
	});
});

describe("preset par défaut", () => {
	test("son processus suit la spec", async () => {
		const preset = resolvePreset(null, "/projet", home);
		const text = await Bun.file(preset.process).text();
		const process = parseProcess(text, preset.process);
		expect(process.steps.map((s) => s.id)).toEqual([
			"spec",
			"spec-validation",
			"plan",
			"plan-validation",
			"build",
			"control",
			"reviews",
			"test-plan",
			"human-test",
			"pr",
		]);
		for (const step of process.steps.filter((s) => s.type === "agent")) {
			expect(preset.agents[step.target]).toBeDefined();
		}
	});

	test("chaque agent a un en-tête avec name et role", async () => {
		const preset = resolvePreset(null, "/projet", home);
		for (const [name, path] of Object.entries(preset.agents)) {
			const text = await Bun.file(path).text();
			const header = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
			expect(header).toBeDefined();
			const meta = Bun.YAML.parse(header as string) as Record<string, string>;
			expect(meta.name).toBe(name);
			expect(meta.role).toBeString();
		}
	});
});
