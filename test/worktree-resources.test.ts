import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { ConfigError, loadConfig } from "../src/config";
import { taskEnv, taskSlug } from "../src/env";
import { readTask } from "../src/state";
import { demoProject, tmp, writeTree } from "./helpers";

const PROCESS =
	"steps:\n  - id: build\n    agent: builder\n  - id: test\n    human: feedback\n    goto: [build]\n";
const SETUP =
	'#!/bin/sh\necho "slug=$FACTORY_SLUG branch=$FACTORY_BRANCH worktrees=$FACTORY_WORKTREES" > setup.out\necho created database "$FACTORY_SLUG"\n';

function project(config: string, files: Record<string, string> = {}) {
	return demoProject(
		{
			".factory/config.yaml": `base_branch: main\nworkflow: ./p\n${config}`,
			"p/process.yaml": PROCESS,
			...files,
		},
		Object.keys(files).filter((f) => f.endsWith(".sh")),
	);
}

describe("config: setup and stack", () => {
	test("both are optional and default to null", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "" });
		expect(loadConfig(root)).toMatchObject({ setup: null, stack: null });
	});

	test("both are read as script paths", () => {
		const root = tmp();
		writeTree(root, {
			"factory.yaml": "setup: .factory/setup.sh\nstack: .factory/stack.sh\n",
		});
		expect(loadConfig(root)).toMatchObject({
			setup: ".factory/setup.sh",
			stack: ".factory/stack.sh",
		});
	});

	test.each([
		["setup: 3\n", /factory\.yaml: setup must be a string/],
		["stack: [a]\n", /factory\.yaml: stack must be a string/],
	])("readable error for %p", (yaml, message) => {
		const root = tmp();
		writeTree(root, { "factory.yaml": yaml });
		expect(() => loadConfig(root)).toThrow(ConfigError);
		expect(() => loadConfig(root)).toThrow(message);
	});
});

describe("task environment", () => {
	test("the slug is the project and the branch, lowercase, [a-z0-9_]", () => {
		expect(taskSlug("Demo", "feat/PDF-export")).toBe("demo_feat_pdf_export");
		expect(taskSlug("my-app", "fix/a.b")).toBe("my_app_fix_a_b");
	});

	test("gives the variables every project script gets", () => {
		const env = taskEnv({
			project: "demo",
			branch: "feat/x",
			task_dir: "/t",
			worktrees: [
				{ repo: ".", path: "/t/demo" },
				{ repo: "../api", path: "/t/api" },
			],
		});
		expect(env).toEqual({
			FACTORY_PROJECT: "demo",
			FACTORY_BRANCH: "feat/x",
			FACTORY_TASK_DIR: "/t",
			FACTORY_WORKTREES: "/t/demo:/t/api",
			FACTORY_SLUG: "demo_feat_x",
		});
	});
});

describe("stack command", () => {
	test("quotes the values a shell would split", () => {
		const { root } = project("stack: .factory/stack.sh\n", {
			".factory/stack.sh": "#!/bin/sh\n",
		});
		const home = join(tmp(), "my home");
		const ctx = { cwd: root, home };
		start(ctx, "request", "feat/x");
		expect(done(ctx)).toContain(
			`FACTORY_TASK_DIR='${join(home, "worktrees/demo/feat/x")}'`,
		);
	});
});

describe("setup script at factory start", () => {
	test("runs once in the main worktree with the task's variables", () => {
		const { root, home } = project("setup: .factory/setup.sh\n", {
			".factory/setup.sh": SETUP,
		});
		const out = start({ cwd: root, home }, "request", "feat/x");
		const worktree = join(home, "worktrees/demo/feat/x/demo");
		expect(readFileSync(join(worktree, "setup.out"), "utf8")).toBe(
			`slug=demo_feat_x branch=feat/x worktrees=${worktree}\n`,
		);
		expect(out).toContain(
			"## Setup\n\n.factory/setup.sh\n\n```\ncreated database demo_feat_x\n```",
		);
	});

	test("a failing setup leaves no task and no worktree, and shows its output", () => {
		const { root, home } = project("setup: .factory/setup.sh\n", {
			".factory/setup.sh": "#!/bin/sh\necho database server is down\nexit 3\n",
		});
		expect(() => start({ cwd: root, home }, "request", "feat/x")).toThrow(
			/setup script failed: \.factory\/setup\.sh \(exit 3\) in .*\n\ndatabase server is down/,
		);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
		expect(existsSync(join(home, "worktrees/demo/feat/x"))).toBe(false);
	});

	test("without setup, start runs no script", () => {
		const { root, home } = project("");
		expect(start({ cwd: root, home }, "request", "feat/x")).not.toContain(
			"## Setup",
		);
	});
});

describe("local stack at the human test", () => {
	test("tells the agent to start the task's stack from its worktree, then to stop it", () => {
		const { root, home } = project("stack: .factory/stack.sh\n", {
			".factory/stack.sh": "#!/bin/sh\necho up\n",
		});
		const ctx = { cwd: root, home };
		start(ctx, "request", "feat/x");
		const worktree = join(home, "worktrees/demo/feat/x/demo");
		expect(step(ctx)).not.toContain("## Local stack");
		const out = done(ctx);
		expect(out).toContain("step: test\n");
		expect(out).toContain("## Local stack");
		expect(out).toContain(
			`cd ${worktree} && FACTORY_PROJECT=demo FACTORY_BRANCH=feat/x FACTORY_TASK_DIR=${join(home, "worktrees/demo/feat/x")} FACTORY_WORKTREES=${worktree} FACTORY_SLUG=demo_feat_x .factory/stack.sh`,
		);
		expect(out).toContain("in the background");
		expect(out).toContain("Stop it once the developer has answered");
	});

	test("without a stack script, still asks to run the worktree's code, not the main repo's", () => {
		const { root, home } = project("");
		const ctx = { cwd: root, home };
		start(ctx, "request", "feat/x");
		const out = done(ctx);
		expect(out).toContain("## Local stack");
		expect(out).toContain("never from the main repo");
	});
});
