import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	ConfigError,
	clearWorkflowInConfig,
	loadConfig,
	setWorkflowInConfig,
} from "../src/config";
import { tmp, writeTree } from "./helpers";

describe("loadConfig", () => {
	test("returns null when no config is found", () => {
		expect(loadConfig(tmp())).toBeNull();
	});

	test("reads .factory/config.yaml and applies the defaults", () => {
		const root = tmp();
		writeTree(root, { ".factory/config.yaml": "base_branch: develop\n" });
		const config = loadConfig(root);
		expect(config).toEqual({
			root,
			file: `${root}/.factory/config.yaml`,
			project: root.split("/").at(-1) as string,
			workflow: null,
			base_branch: "develop",
			repos: [{ path: ".", copy: [] }],
			specs_dir: "specs/",
			plans_dir: null,
			reports_dir: null,
			max_failed_reviews: 15,
			setup: null,
			stack: null,
			cleanup_after_days: 14,
			run: {
				coding_agent: null,
				model: null,
				permissions: "auto",
				sandbox: true,
				writable: [],
				max_parallel_agents: 4,
				agents: {},
			},
		});
	});

	test("reads the workflow line", () => {
		const a = tmp();
		writeTree(a, { ".factory/config.yaml": "workflow: ./w\n" });
		expect(loadConfig(a)?.workflow).toBe("./w");
	});

	test("refuses a preset line: its name is now workflow", () => {
		const root = tmp();
		writeTree(root, { ".factory/config.yaml": "preset: ./p\n" });
		expect(() => loadConfig(root)).toThrow(/unknown key: preset/);
	});

	test("reads the run section: coding agent and model, overall and per agent", () => {
		const root = tmp();
		writeTree(root, {
			"factory.yaml":
				"run:\n  coding_agent: opencode\n  model: opencode/free\n  permissions: bypass\n  sandbox: false\n  writable: [~/.wdm]\n  max_parallel_agents: 2\n  agents:\n    builder:\n      coding_agent: claude-code\n      model: opus\n",
		});
		expect(loadConfig(root)?.run).toEqual({
			coding_agent: "opencode",
			model: "opencode/free",
			permissions: "bypass",
			sandbox: false,
			writable: ["~/.wdm"],
			max_parallel_agents: 2,
			agents: { builder: { coding_agent: "claude-code", model: "opus" } },
		});
	});

	test.each([
		["run: yes\n", /factory\.yaml: run must be an object/],
		["run:\n  agent: x\n", /factory\.yaml: run: unknown key: agent/],
		["run:\n  model: 3\n", /factory\.yaml: run\.model must be a string/],
		["run:\n  sandbox: 1\n", /run\.sandbox must be true or false/],
		...["0", "1.5", "many"].map((v): [string, RegExp] => [
			`run:\n  max_parallel_agents: ${v}\n`,
			/factory\.yaml: run\.max_parallel_agents must be a positive integer/,
		]),
		["run:\n  writable: x\n", /run\.writable must be a list of paths/],
		[
			"run:\n  permissions: all\n",
			/factory\.yaml: run\.permissions must be auto or bypass/,
		],
		[
			"run:\n  agents:\n    spec:\n      tools: x\n",
			/factory\.yaml: run\.agents\.spec: unknown key: tools/,
		],
	])("refuses a wrong run section: %p", (text, error) => {
		const root = tmp();
		writeTree(root, { "factory.yaml": text });
		expect(() => loadConfig(root)).toThrow(error);
	});

	test("reads factory.yaml at the root", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "max_failed_reviews: 5\n" });
		expect(loadConfig(root)?.max_failed_reviews).toBe(5);
		expect(loadConfig(root)?.file).toBe(`${root}/factory.yaml`);
	});

	test("refuses both files at once", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "", ".factory/config.yaml": "" });
		expect(() => loadConfig(root)).toThrow(/two config files/);
	});

	test("looks for the config in parent folders", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "", "src/deep/x.ts": "" });
		expect(loadConfig(`${root}/src/deep`)?.root).toBe(root);
	});

	test("reads the stack's repos with their files to copy", () => {
		const root = tmp();
		writeTree(root, {
			"factory.yaml":
				"repos:\n  - path: .\n    copy: [.env]\n  - path: ../api\n",
		});
		expect(loadConfig(root)?.repos).toEqual([
			{ path: ".", copy: [".env"] },
			{ path: "../api", copy: [] },
		]);
	});

	test.each([
		["unknown: 1\n", /unknown key: unknown/],
		[
			"max_failed_reviews: 0\n",
			/max_failed_reviews must be a positive integer/,
		],
		[
			"max_failed_reviews: three\n",
			/max_failed_reviews must be a positive integer/,
		],
		["base_branch: 3\n", /base_branch must be a string/],
		["plans_dir: [a]\n", /plans_dir must be a string/],
		["repos: []\n", /repos must contain at least one repo/],
		["repos:\n  - copy: [.env]\n", /repos\[0\]\.path is required/],
		[
			"repos:\n  - path: .\n    copy: .env\n",
			/repos\[0\]\.copy must be a list/,
		],
		["- a\n- b\n", /the config must be a YAML object/],
		["a: [\n", /invalid YAML/],
	])("readable error for %p", (yaml, message) => {
		const root = tmp();
		writeTree(root, { "factory.yaml": yaml });
		expect(() => loadConfig(root)).toThrow(ConfigError);
		expect(() => loadConfig(root)).toThrow(message);
	});

	test("the error message names the file", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "unknown: 1\n" });
		expect(() => loadConfig(root)).toThrow(`${root}/factory.yaml`);
	});

	// Spec: Definitions (inactivity delay) and its open question: 14 days by default,
	// overridable in the project config.
	describe("cleanup_after_days", () => {
		test("defaults to 14 days and accepts 0", () => {
			const root = tmp();
			writeTree(root, { "factory.yaml": "cleanup_after_days: 0\n" });
			expect(loadConfig(root)?.cleanup_after_days).toBe(0);
			const other = tmp();
			writeTree(other, { "factory.yaml": "base_branch: main\n" });
			expect(loadConfig(other)?.cleanup_after_days).toBe(14);
		});

		test.each(["-1", "1.5", "soon"])(
			"refuses %p, naming the config file",
			(value) => {
				const root = tmp();
				writeTree(root, { "factory.yaml": `cleanup_after_days: ${value}\n` });
				expect(() => loadConfig(root)).toThrow(
					`${root}/factory.yaml: cleanup_after_days must be a non-negative integer`,
				);
			},
		);
	});
});

// Spec: AC-5 (clearing the project default removes only the workflow line), edge case
// "the project config cannot be written": nothing changed, the error names the file.
describe("clearWorkflowInConfig", () => {
	test("removes the workflow line and leaves the rest of the file untouched", () => {
		const dir = tmp();
		const file = join(dir, "c.yaml");
		writeTree(dir, {
			"c.yaml": "# my config\nworkflow: web   # team\nbase_branch: main\n",
		});
		clearWorkflowInConfig(file);
		expect(readFileSync(file, "utf8")).toBe("# my config\nbase_branch: main\n");
	});

	test("a config without a workflow line is left as it is", () => {
		const dir = tmp();
		const file = join(dir, "c.yaml");
		writeTree(dir, { "c.yaml": "base_branch: main\n" });
		clearWorkflowInConfig(file);
		expect(readFileSync(file, "utf8")).toBe("base_branch: main\n");
	});

	test("an invalid config is refused, naming the file, and left unchanged", () => {
		const dir = tmp();
		const file = join(dir, "c.yaml");
		const broken = "workflow: web\nbase_branch: [main\n";
		writeTree(dir, { "c.yaml": broken });
		expect(() => clearWorkflowInConfig(file)).toThrow(
			new RegExp(`${file}: invalid YAML`),
		);
		expect(readFileSync(file, "utf8")).toBe(broken);
	});
});

describe("setWorkflowInConfig on an invalid config", () => {
	test("is refused, naming the file, and leaves it unchanged", () => {
		const dir = tmp();
		const file = join(dir, "c.yaml");
		const broken = "base_branch: [main\n";
		writeTree(dir, { "c.yaml": broken });
		expect(() => setWorkflowInConfig(file, "web")).toThrow(
			new RegExp(`${file}: invalid YAML`),
		);
		expect(readFileSync(file, "utf8")).toBe(broken);
	});
});
