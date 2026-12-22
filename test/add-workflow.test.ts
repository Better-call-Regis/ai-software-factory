import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addWorkflow } from "../src/commands/add-workflow";
import { setWorkflowInConfig } from "../src/config";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

const AGENT = "---\nname: security\nrole: Checks security\n---\nYou check.\n";

describe("setWorkflowInConfig", () => {
	test("replaces the workflow line and keeps the rest of the file", () => {
		const dir = tmp();
		writeTree(dir, {
			"c.yaml": "# my config\nbase_branch: main\nworkflow: ./old   # comment\n",
		});
		setWorkflowInConfig(join(dir, "c.yaml"), "team");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"# my config\nbase_branch: main\nworkflow: team\n",
		);
	});

	test("adds the workflow line when missing", () => {
		const dir = tmp();
		writeTree(dir, { "c.yaml": "base_branch: main\n" });
		setWorkflowInConfig(join(dir, "c.yaml"), "./p");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"workflow: ./p\nbase_branch: main\n",
		);
	});
});

describe("factory add-workflow", () => {
	test("a local folder is checked, and the project's workflow stays as it is", () => {
		const { root, home } = demoProject({
			"workflows/house/agents/security.md": AGENT,
			"workflows/house/agents/builder.md":
				"---\nname: builder\nrole: Builds\n---\nx\n",
		});
		const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const out = addWorkflow({ cwd: root, home }, "workflows/house");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			before,
		);
		expect(out).toContain("workflow: house\n");
		expect(out).toContain("default: false\n");
		expect(out).toContain("# Workflow house added");
		expect(out).toContain(
			'Run a task with it: `/factory workflow ./workflows/house "<request>"`',
		);
		expect(out).toContain(
			"The project's workflow is unchanged. To make this one the project's workflow: `factory add-workflow workflows/house --default`.",
		);
		expect(out).toContain(
			"- agents/builder.md (replaces the default workflow's)",
		);
		expect(out).toContain("- agents/security.md");
		expect(out).toContain("Everything else comes from the default workflow");
	});

	test("--default selects a local folder in the config as a relative path", () => {
		const { root, home } = demoProject({
			"workflows/house/agents/security.md": AGENT,
		});
		const out = addWorkflow({ cwd: root, home }, "workflows/house", {
			makeDefault: true,
		});
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: ./workflows/house\n",
		);
		expect(out).toContain("default: true\n");
		expect(out).toContain(
			"Selected in .factory/config.yaml: `workflow: ./workflows/house`.",
		);
	});

	test("a git repo is cloned into ~/.factory/workflows, without changing the project's workflow", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "team-workflow"), {
			"agents/security.md": AGENT,
		});
		const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const out1 = addWorkflow({ cwd: root, home }, `file://${source}`);
		expect(
			existsSync(join(home, "workflows/team-workflow/agents/security.md")),
		).toBe(true);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			before,
		);
		expect(out1).toContain(
			'Run a task with it: `/factory workflow team-workflow "<request>"`',
		);

		writeTree(source, {
			"reviews.yaml": "reviews:\n  - id: t\n    script: echo ok\n",
		});
		git(source, "add", "-A");
		git(source, "commit", "-q", "-m", "reviews");
		const out = addWorkflow({ cwd: root, home }, `file://${source}`);
		expect(existsSync(join(home, "workflows/team-workflow/reviews.yaml"))).toBe(
			true,
		);
		expect(out).toContain("updated");
	});

	test("--default selects a git workflow by its name", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "team-workflow"), {
			"agents/security.md": AGENT,
		});
		addWorkflow({ cwd: root, home }, `file://${source}`, { makeDefault: true });
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"workflow: team-workflow\n",
		);
	});

	test.each([
		[
			{ "p/README.md": "x" },
			/is not a workflow: none of process.yaml, reviews.yaml, agents\//,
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
			/review a: script or command is required/,
		],
		[
			{
				"p/process.yaml": "steps:\n  - id: a\n    reviews: ux.yaml\n",
				"p/ux.yaml": "reviews:\n  - id: r\n",
			},
			/p\/ux.yaml: review r: script or command is required/,
		],
		[
			{ "p/process.yaml": "steps:\n  - id: a\n    reviews: absent.yaml\n" },
			/step a: reviews file not found: absent.yaml/,
		],
		[{ "p/agents/x.md": "no header" }, /x.md: missing YAML header/],
	])(
		"refuses an invalid workflow without touching the config (%#)",
		(files, message) => {
			const { root, home } = demoProject(files as Record<string, string>);
			const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
			expect(() => addWorkflow({ cwd: root, home }, "p")).toThrow(message);
			expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
				before,
			);
		},
	);

	test("refuses a missing folder", () => {
		const { root, home } = demoProject();
		expect(() => addWorkflow({ cwd: root, home }, "absent")).toThrow(
			/workflow not found: absent/,
		);
	});
});
