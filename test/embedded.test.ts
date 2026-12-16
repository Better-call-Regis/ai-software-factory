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

describe("files embedded in the binary", () => {
	test("the embedded default preset holds all its files, unchanged", () => {
		const dir = join(ROOT, "presets/default");
		expect(Object.keys(EMBEDDED_PRESET).sort()).toEqual(files(dir).sort());
		for (const [rel, content] of Object.entries(EMBEDDED_PRESET)) {
			expect(content).toBe(readFileSync(join(dir, rel), "utf8"));
		}
	});

	test("skill and agents start with a standard YAML front matter", () => {
		const docs = {
			"skill/factory/SKILL.md": SKILL_CONTENT,
			...Object.fromEntries(
				Object.entries(EMBEDDED_PRESET).filter(([rel]) => rel.endsWith(".md")),
			),
		};
		for (const [rel, content] of Object.entries(docs)) {
			expect({ rel, start: content.slice(0, 10) }).toEqual({
				rel,
				start: "---\nname: ",
			});
		}
	});

	test("the skill description has no angle brackets, which Claude Code escapes", () => {
		const description = SKILL_CONTENT.match(/^description: (.*)$/m)?.[1];
		expect(description).toBeDefined();
		expect(description).not.toMatch(/[<>]/);
	});

	test("the embedded skill is the repo's", () => {
		expect(SKILL_CONTENT).toBe(
			readFileSync(join(ROOT, "skill/factory/SKILL.md"), "utf8"),
		);
	});

	test("materializePreset writes the preset to disk and repairs a changed file", () => {
		const dir = join(tmp(), "default");
		expect(materializePreset(dir)).toBe(dir);
		expect(readFileSync(join(dir, "agents/builder.md"), "utf8")).toBe(
			EMBEDDED_PRESET["agents/builder.md"],
		);
		writeFileSync(join(dir, "process.yaml"), "broken");
		materializePreset(dir);
		expect(readFileSync(join(dir, "process.yaml"), "utf8")).toBe(
			EMBEDDED_PRESET["process.yaml"],
		);
	});
});

describe("defaultPresetDir", () => {
	test("uses the repo folder when it exists, otherwise the embedded preset in a cache", () => {
		const source = join(ROOT, "presets/default");
		const cache = join(tmp(), "cache");
		expect(defaultPresetDir(source, cache)).toBe(source);
		expect(defaultPresetDir("/$bunfs/root/presets/default", cache)).toBe(cache);
		expect(readFileSync(join(cache, "process.yaml"), "utf8")).toBe(
			EMBEDDED_PRESET["process.yaml"],
		);
	});
});
