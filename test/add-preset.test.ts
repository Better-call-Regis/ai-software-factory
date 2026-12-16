import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addPreset } from "../src/commands/add-preset";
import { setPresetInConfig } from "../src/config";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

const AGENT = "---\nname: security\nrole: Checks security\n---\nYou check.\n";

describe("setPresetInConfig", () => {
	test("replaces the preset line and keeps the rest of the file", () => {
		const dir = tmp();
		writeTree(dir, {
			"c.yaml": "# my config\nbase_branch: main\npreset: ./old   # comment\n",
		});
		setPresetInConfig(join(dir, "c.yaml"), "team");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"# my config\nbase_branch: main\npreset: team\n",
		);
	});

	test("adds the preset line when missing", () => {
		const dir = tmp();
		writeTree(dir, { "c.yaml": "base_branch: main\n" });
		setPresetInConfig(join(dir, "c.yaml"), "./p");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"preset: ./p\nbase_branch: main\n",
		);
	});
});

describe("factory add-preset", () => {
	test("a local folder is checked, then selected in the config as a relative path", () => {
		const { root, home } = demoProject({
			"presets/house/agents/security.md": AGENT,
			"presets/house/agents/builder.md":
				"---\nname: builder\nrole: Builds\n---\nx\n",
		});
		const out = addPreset({ cwd: root, home }, "presets/house");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"preset: ./presets/house\n",
		);
		expect(out).toContain("preset: house\n");
		expect(out).toContain(
			"- agents/builder.md (replaces the default preset's)",
		);
		expect(out).toContain("- agents/security.md");
		expect(out).toContain("Everything else comes from the default preset");
	});

	test("a git repo is cloned into ~/.factory/presets, then selected by its name", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "team-preset"), {
			"agents/security.md": AGENT,
		});
		addPreset({ cwd: root, home }, `file://${source}`);
		expect(
			existsSync(join(home, "presets/team-preset/agents/security.md")),
		).toBe(true);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"preset: team-preset\n",
		);

		writeTree(source, {
			"reviews.yaml": "reviews:\n  - id: t\n    script: echo ok\n",
		});
		git(source, "add", "-A");
		git(source, "commit", "-q", "-m", "reviews");
		const out = addPreset({ cwd: root, home }, `file://${source}`);
		expect(existsSync(join(home, "presets/team-preset/reviews.yaml"))).toBe(
			true,
		);
		expect(out).toContain("updated");
	});

	test.each([
		[
			{ "p/README.md": "x" },
			/is not a preset: none of process.yaml, reviews.yaml, agents\//,
		],
		[
			{ "p/process.yaml": "steps: []\n" },
			/p\/process.yaml: the process must have at least one step/,
		],
		[
			{ "p/process.yaml": "steps:\n  - id: a\n    agent: ghost\n" },
			/step a: unknown agent: ghost/,
		],
		[
			{ "p/reviews.yaml": "reviews:\n  - id: a\n" },
			/review a: script or agent is required/,
		],
		[{ "p/agents/x.md": "no header" }, /x.md: missing YAML header/],
	])(
		"refuses an invalid preset without touching the config (%#)",
		(files, message) => {
			const { root, home } = demoProject(files as Record<string, string>);
			const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
			expect(() => addPreset({ cwd: root, home }, "p")).toThrow(message);
			expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
				before,
			);
		},
	);

	test("refuses a missing folder", () => {
		const { root, home } = demoProject();
		expect(() => addPreset({ cwd: root, home }, "absent")).toThrow(
			/preset not found: absent/,
		);
	});
});
