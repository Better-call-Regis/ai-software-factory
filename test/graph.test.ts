import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { graph } from "../src/commands/graph";
import { processGraph } from "../src/graph";
import { parseProcess } from "../src/process";
import { demoProject, tmp, writeTree } from "./helpers";

const SMALL = `steps:
  - id: spec
    agent: spec
  - id: build
    agent: builder
  - id: control
    script: sh c.sh
    on_fail: build
  - id: review
    human: feedback
    goto: [build, spec]
`;

describe("processGraph", () => {
	test("draws one box per step, and the way back of on_fail and goto on the right", () => {
		const process = parseProcess(SMALL, "p.yaml");
		expect(processGraph(process)).toBe(
			[
				"┌─────────────────────────┐◄─────┐",
				"│ spec     agent spec     │      │",
				"└────────────┬────────────┘      │",
				"             ▼                   │",
				"┌─────────────────────────┐◄──┐  │",
				"│ build    agent builder  │   │  │",
				"└────────────┬────────────┘   │  │",
				"             ▼                │  │",
				"┌─────────────────────────┐   │  │",
				"│ control  script sh c.sh ├───┤  │  on fail → build",
				"└────────────┬────────────┘   │  │",
				"             ▼                │  │",
				"┌─────────────────────────┐   │  │",
				"│ review   human feedback ├───┴──┘  goto → build, spec",
				"└────────────┬────────────┘",
				"             ▼",
				"            done",
			].join("\n"),
		);
	});

	test("a straight process has no way back", () => {
		const process = parseProcess(
			"steps:\n  - id: a\n    agent: x\n  - id: b\n    human: approve\n",
			"p.yaml",
		);
		expect(processGraph(process)).toBe(
			[
				"┌──────────────────┐",
				"│ a  agent x       │",
				"└────────┬─────────┘",
				"         ▼",
				"┌──────────────────┐",
				"│ b  human approve │",
				"└────────┬─────────┘",
				"         ▼",
				"        done",
			].join("\n"),
		);
	});

	test("a goto forward points down to its step", () => {
		const process = parseProcess(
			"steps:\n  - id: a\n    human: feedback\n    goto: [c]\n  - id: b\n    agent: x\n  - id: c\n    agent: y\n",
			"p.yaml",
		);
		const lines = processGraph(process).split("\n");
		expect(lines[1]).toEndWith("├───┐  goto → c");
		expect(lines[8]).toEndWith("◄──┘");
	});
});

describe("factory graph", () => {
	test("draws a process file given as argument", () => {
		const dir = tmp();
		writeTree(dir, { "house/process.yaml": SMALL });
		const file = join(dir, "house/process.yaml");
		const out = graph({ cwd: dir, home: tmp() }, file);
		expect(out).toStartWith(`---\nprocess: ${file}\nsteps: 4\n---\n`);
		expect(out).toContain("# Process\n\n```\n┌──");
		expect(out).toContain("goto → build, spec");
		expect(out).toEndWith("```\n");
	});

	test("without a file, draws the process of the project's workflow", () => {
		const { root, home } = demoProject();
		const out = graph({ cwd: root, home });
		expect(out).toContain("workflow: default\n");
		expect(out).toContain("spec-validation");
		expect(out).toContain("on fail → build");
	});

	test("--default draws the default workflow's process, whatever the project's", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: ./house\n",
			"house/process.yaml": SMALL,
		});
		expect(graph({ cwd: root, home })).toContain("workflow: house\n");
		const out = graph({ cwd: root, home }, undefined, {
			defaultWorkflow: true,
		});
		expect(out).toContain("workflow: default\n");
		expect(out).toContain("spec-validation");
	});

	// Spec: AC-16 (factory graph resolves the machine default for a project without workflow:).
	test("draws the machine default of a project without workflow:", () => {
		const { root, home } = demoProject();
		writeTree(home, {
			"config.yaml": "workflow: web\n",
			"workflows/factory-workflow-web/process.yaml": SMALL,
		});
		const out = graph({ cwd: root, home });
		expect(out).toContain("workflow: factory-workflow-web\n");
		expect(out).toContain("steps: 4\n");
	});

	test("an invalid file is named in the error", () => {
		const dir = tmp();
		writeTree(dir, { "process.yaml": "steps:\n  - id: a\n" });
		const file = join(dir, "process.yaml");
		expect(() => graph({ cwd: dir, home: tmp() }, file)).toThrow(
			`${file}: step a: one type among`,
		);
	});

	test("a missing file is named in the error", () => {
		const dir = tmp();
		expect(() => graph({ cwd: dir, home: tmp() }, "nope.yaml")).toThrow(
			`process file not found: ${join(dir, "nope.yaml")}`,
		);
	});
});
