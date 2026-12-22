import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { workflow } from "../src/commands/workflow";
import { setWorkflowInConfig } from "../src/config";
import { readTask } from "../src/state";
import {
	demoProject,
	git,
	initRepo,
	marketplace,
	tmp,
	writeTree,
} from "./helpers";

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

describe("factory workflow", () => {
	test("a local folder is checked, and the project's workflow stays as it is", () => {
		const { root, home } = demoProject({
			"workflows/house/agents/security.md": AGENT,
			"workflows/house/agents/builder.md":
				"---\nname: builder\nrole: Builds\n---\nx\n",
		});
		const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
		const out = workflow({ cwd: root, home }, "workflows/house");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
			before,
		);
		expect(out).toContain("workflow: house\n");
		expect(out).toContain("default: false\n");
		expect(out).toContain("# Workflow house ready");
		expect(out).toContain(
			'Run a task with it: `/factory workflow ./workflows/house "<request>"`',
		);
		expect(out).toContain(
			"The project's workflow is unchanged. To make this one the project's workflow: `factory workflow ./workflows/house --default`.",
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
		const out = workflow({ cwd: root, home }, "workflows/house", {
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
		const out1 = workflow({ cwd: root, home }, `file://${source}`);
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
		const out = workflow({ cwd: root, home }, `file://${source}`);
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
		workflow({ cwd: root, home }, `file://${source}`, { makeDefault: true });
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
			expect(() => workflow({ cwd: root, home }, "./p")).toThrow(message);
			expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
				before,
			);
		},
	);

	test("refuses to mix two repos of the same name", () => {
		const { root, home } = demoProject();
		const files = { "agents/security.md": AGENT };
		const a = initRepo(join(tmp(), "team-workflow"), files);
		const b = initRepo(join(tmp(), "team-workflow"), files);
		workflow({ cwd: root, home }, `file://${a}`);
		expect(() => workflow({ cwd: root, home }, `file://${b}`)).toThrow(
			`team-workflow is already installed from file://${a}`,
		);
	});

	test("refuses a missing folder", () => {
		const { root, home } = demoProject();
		expect(() => workflow({ cwd: root, home }, "./absent")).toThrow(
			/workflow not found: .\/absent/,
		);
	});
});

describe("finding a workflow by its name", () => {
	const before = process.env.FACTORY_MARKETPLACE_URL;
	afterEach(() => {
		process.env.FACTORY_MARKETPLACE_URL = before;
	});
	const STEPS = "steps:\n  - id: draw\n    agent: spec\n";
	const repo = (name = "factory-workflow-web", files = {}) =>
		`file://${initRepo(join(tmp(), name), { "process.yaml": STEPS, ...files })}`;
	const market = (repos: Record<string, string>) => {
		process.env.FACTORY_MARKETPLACE_URL = marketplace(repos);
	};

	test("the project's workflows folder comes first, without asking the marketplace", () => {
		const { root, home } = demoProject({ "workflows/web/process.yaml": STEPS });
		writeTree(home, { "workflows/web/process.yaml": STEPS });
		market({ "acme/factory-workflow-web": "file:///absent" });
		const out = workflow({ cwd: root, home }, "web");
		expect(out).toContain("origin: local\n");
		expect(out).toContain('`/factory workflow ./workflows/web "<request>"`');
	});

	test("then the installed ones, as they are", () => {
		const { root, home } = demoProject();
		writeTree(home, { "workflows/factory-workflow-web/process.yaml": STEPS });
		const out = workflow({ cwd: root, home }, "web");
		expect(out).toContain("origin: local\n");
		expect(out).toContain('`/factory workflow web "<request>"`');
	});

	test("then the marketplace: downloads factory-workflow-<name> and says from where", () => {
		const { root, home } = demoProject();
		const url = repo();
		market({
			"acme/factory-workflow-web": url,
			"acme/factory-workflow-web-audit": "file:///absent",
		});
		const out = workflow({ cwd: root, home }, "web");
		expect(out).toContain("origin: downloaded\n");
		expect(out).toContain(`source: ${url}\n`);
		expect(
			existsSync(join(home, "workflows/factory-workflow-web/process.yaml")),
		).toBe(true);
	});

	test("factory start downloads it too, and says from where", () => {
		const { root, home } = demoProject();
		const url = repo();
		market({ "acme/factory-workflow-web": url });
		const ctx = { cwd: root, home };
		const out = start(ctx, "request", "feat/x", undefined, "web");
		expect(out).toContain("step: draw\n");
		expect(out).toContain(`## Workflow\n\nDownloaded web from ${url}`);
		expect(readTask(home, "demo", "feat/x")?.workflow_ref).toBe("web");
	});

	test("the workflow named by the config is downloaded at the first task", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "workflow: web\n",
		});
		market({ "acme/factory-workflow-web": repo() });
		const out = start({ cwd: root, home }, "request", "feat/x");
		expect(out).toContain("step: draw\n");
	});

	test("a task started with a git URL keeps the installed workflow", () => {
		const { root, home } = demoProject();
		start({ cwd: root, home }, "request", "feat/x", undefined, repo());
		expect(readTask(home, "demo", "feat/x")?.workflow_ref).toBe("web");
	});

	test("not found anywhere: tells the agent to ask the developer for the git URL", () => {
		const { root, home } = demoProject();
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(
			/workflow not found: web .*marketplace[\s\S]*Ask the developer for its git URL/,
		);
	});

	test("not found, in a terminal: asks for the URL and installs it", () => {
		const { root, home } = demoProject();
		const url = repo("my-flow");
		const asked: string[] = [];
		const out = workflow({ cwd: root, home }, "web", {
			ask: (question) => {
				asked.push(question);
				return url;
			},
		});
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain("web");
		expect(out).toContain("workflow: my-flow\n");
	});

	test("no answer in the terminal stops there", () => {
		const { root, home } = demoProject();
		expect(() =>
			workflow({ cwd: root, home }, "web", { ask: () => null }),
		).toThrow(/workflow not found: web/);
	});

	test("several repos of that name: lists them and downloads none", () => {
		const { root, home } = demoProject();
		const [a, b] = [repo(), repo()];
		market({ "acme/factory-workflow-web": a, "other/factory-workflow-web": b });
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(
			`- acme/factory-workflow-web: ${a}\n- other/factory-workflow-web: ${b}`,
		);
		expect(existsSync(join(home, "workflows"))).toBe(false);
	});

	test("an unreachable marketplace is not reported as an unknown workflow", () => {
		const { root, home } = demoProject();
		process.env.FACTORY_MARKETPLACE_URL = "file:///absent.json";
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(
			/the marketplace could not be searched/,
		);
	});

	test("an invalid downloaded workflow is not kept", () => {
		const { root, home } = demoProject();
		market({
			"acme/factory-workflow-web": repo(undefined, {
				"process.yaml": "steps: []\n",
			}),
		});
		expect(() => workflow({ cwd: root, home }, "web")).toThrow(/at least one/);
		expect(existsSync(join(home, "workflows/factory-workflow-web"))).toBe(
			false,
		);
	});
});
