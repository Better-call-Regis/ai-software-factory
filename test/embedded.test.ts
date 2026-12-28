import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	EMBEDDED_SKILLS,
	EMBEDDED_WORKFLOW,
	materializeWorkflow,
} from "../src/embedded";
import { defaultWorkflowDir } from "../src/workflow";
import { tmp } from "./helpers";

const ROOT = resolve(import.meta.dir, "..");

function files(dir: string, prefix = ""): string[] {
	return readdirSync(join(dir, prefix)).flatMap((name) => {
		const rel = prefix ? `${prefix}/${name}` : name;
		return statSync(join(dir, rel)).isDirectory() ? files(dir, rel) : [rel];
	});
}

describe("files embedded in the binary", () => {
	test("the embedded default workflow holds all its files, unchanged", () => {
		const dir = join(ROOT, "workflows/default");
		expect(Object.keys(EMBEDDED_WORKFLOW).sort()).toEqual(files(dir).sort());
		for (const [rel, content] of Object.entries(EMBEDDED_WORKFLOW)) {
			expect(content).toBe(readFileSync(join(dir, rel), "utf8"));
		}
	});

	test("skill and agents start with a standard YAML front matter", () => {
		const docs = {
			...EMBEDDED_SKILLS,
			...Object.fromEntries(
				Object.entries(EMBEDDED_WORKFLOW).filter(([rel]) =>
					rel.endsWith(".md"),
				),
			),
		};
		for (const [rel, content] of Object.entries(docs)) {
			expect({ rel, start: content.slice(0, 10) }).toEqual({
				rel,
				start: "---\nname: ",
			});
		}
	});

	test("skill descriptions have no angle brackets, which Claude Code escapes", () => {
		for (const [rel, content] of Object.entries(EMBEDDED_SKILLS)) {
			const description = content.match(/^description: (.*)$/m)?.[1];
			expect({ rel, description }).toEqual({
				rel,
				description: expect.not.stringMatching(/[<>]/),
			});
		}
	});

	test("the embedded skills are all the repo's skills, unchanged", () => {
		const dir = join(ROOT, "skill");
		expect(Object.keys(EMBEDDED_SKILLS).sort()).toEqual(files(dir).sort());
		for (const [rel, content] of Object.entries(EMBEDDED_SKILLS)) {
			expect(content).toBe(readFileSync(join(dir, rel), "utf8"));
		}
	});

	test("at a human step, the skill waits in the background for an answer given in factory ui", () => {
		const skill = EMBEDDED_SKILLS["factory/SKILL.md"] as string;
		expect(skill).toContain("factory wait");
		expect(skill).toMatch(/in the background/);
		expect(skill).toMatch(/factory ui/);
	});

	// Spec: AC-6 (the skill puts the list to the developer, runs factory clean with
	// their choice, never chooses for them).
	test("at the start of a task, the skill proposes the worktrees to clean up", () => {
		const skill = EMBEDDED_SKILLS["factory/SKILL.md"] as string;
		const from = skill.indexOf("## Start a task:");
		const section = skill.slice(from, skill.indexOf("\n## ", from + 1));
		expect(section).toContain("Worktrees to clean up");
		expect(section).toContain("factory clean <branch>");
		expect(section).toMatch(/never choose for them/i);
	});

	// TEST-26 (update). Spec: Goals and AC-3 (ignored files are lost too), AC-9b
	// (factory clean takes the branches as arguments, no option).
	test("the skill warns that ignored files are lost and that factory clean takes the branches as arguments", () => {
		const skill = EMBEDDED_SKILLS["factory/SKILL.md"] as string;
		const from = skill.indexOf("## Start a task:");
		const section = skill.slice(from, skill.indexOf("\n## ", from + 1));
		expect(section).toMatch(/ignored files/i);
		expect(section).toContain(".env");
		expect(section).toMatch(/branches as arguments/i);
		expect(section).toMatch(/never `?--branch`?/i);
	});

	test("the spec agent uses the spec format skill only for a project without specs", () => {
		const spec = EMBEDDED_WORKFLOW["agents/spec.md"];
		expect(spec).toContain("factory-spec-format");
		expect(spec).toMatch(/no spec yet/);
		for (const agent of [
			"agents/planner.md",
			"agents/test-planner.md",
		] as const) {
			expect(EMBEDDED_WORKFLOW[agent]).toContain("factory-spec-format");
		}
	});

	test("materializeWorkflow writes the workflow to disk and repairs a changed file", () => {
		const dir = join(tmp(), "default");
		expect(materializeWorkflow(dir)).toBe(dir);
		expect(readFileSync(join(dir, "agents/builder.md"), "utf8")).toBe(
			EMBEDDED_WORKFLOW["agents/builder.md"],
		);
		writeFileSync(join(dir, "process.yaml"), "broken");
		materializeWorkflow(dir);
		expect(readFileSync(join(dir, "process.yaml"), "utf8")).toBe(
			EMBEDDED_WORKFLOW["process.yaml"],
		);
	});
});

describe("defaultWorkflowDir", () => {
	test("uses the repo folder when it exists, otherwise the embedded workflow in a cache", () => {
		const source = join(ROOT, "workflows/default");
		const cache = join(tmp(), "cache");
		expect(defaultWorkflowDir(source, cache)).toBe(source);
		expect(defaultWorkflowDir("/$bunfs/root/workflows/default", cache)).toBe(
			cache,
		);
		expect(readFileSync(join(cache, "process.yaml"), "utf8")).toBe(
			EMBEDDED_WORKFLOW["process.yaml"],
		);
	});
});
