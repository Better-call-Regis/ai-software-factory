import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DEFAULT_PRESET_DIR, PresetError, resolvePreset } from "../src/preset";
import { parseProcess } from "../src/process";
import { tmp, writeTree } from "./helpers";

const home = tmp();

describe("resolvePreset", () => {
	test("without a preset, everything comes from the default preset", () => {
		const preset = resolvePreset(null, "/project", home);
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

	test("falls back file by file to the default preset", () => {
		const root = tmp();
		writeTree(root, {
			"presets/house/agents/builder.md": "---\nname: builder\n---\n",
			"presets/house/agents/security.md": "---\nname: security\n---\n",
		});
		const preset = resolvePreset("./presets/house", root, home);
		expect(preset.name).toBe("house");
		expect(preset.agents.builder).toBe(
			join(root, "presets/house/agents/builder.md"),
		);
		expect(preset.agents.security).toBe(
			join(root, "presets/house/agents/security.md"),
		);
		expect(preset.agents.spec).toBe(join(DEFAULT_PRESET_DIR, "agents/spec.md"));
		expect(preset.process).toBe(join(DEFAULT_PRESET_DIR, "process.yaml"));
	});

	test("a plain name means a preset added with add-preset", () => {
		writeTree(home, { "presets/team/process.yaml": "steps: []\n" });
		const preset = resolvePreset("team", "/project", home);
		expect(preset.process).toBe(join(home, "presets/team/process.yaml"));
	});

	test("a missing preset gives a readable error", () => {
		expect(() => resolvePreset("./absent", "/project", home)).toThrow(
			PresetError,
		);
		expect(() => resolvePreset("unknown", "/project", home)).toThrow(
			/preset not found: unknown/,
		);
	});
});

describe("default preset", () => {
	test("its process follows the spec", async () => {
		const preset = resolvePreset(null, "/project", home);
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

	test("each agent has a header with name and role", async () => {
		const preset = resolvePreset(null, "/project", home);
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
