import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig } from "../src/config";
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
		});
	});

	test("reads the workflow line, and the preset line of older configs", () => {
		const a = tmp();
		writeTree(a, { ".factory/config.yaml": "workflow: ./w\n" });
		expect(loadConfig(a)?.workflow).toBe("./w");
		const b = tmp();
		writeTree(b, { ".factory/config.yaml": "preset: ./p\n" });
		expect(loadConfig(b)?.workflow).toBe("./p");
	});

	test("refuses a workflow line and a preset line together", () => {
		const root = tmp();
		writeTree(root, {
			".factory/config.yaml": "workflow: ./w\npreset: ./p\n",
		});
		expect(() => loadConfig(root)).toThrow(
			/workflow and preset are the same setting: keep only workflow/,
		);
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
});
