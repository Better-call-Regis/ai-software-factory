import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { branchExists } from "../src/git";
import { readTask } from "../src/state";
import { stack } from "./fixture-stack";
import { git, initRepo } from "./helpers";

describe("factory start on a stack", () => {
	test("creates one worktree per repo, all on the same branch", () => {
		const { ctx, home, root, api, infra, taskDir } = stack();
		start(ctx, "request", "feat/x");
		for (const name of ["demo", "api", "infra"]) {
			expect(git(join(taskDir, name), "branch", "--show-current")).toBe(
				"feat/x",
			);
		}
		expect(readTask(home, "demo", "feat/x")?.worktrees).toEqual([
			{ repo: ".", path: join(taskDir, "demo") },
			{ repo: "../api", path: join(taskDir, "api") },
			{ repo: "../infra", path: join(taskDir, "infra") },
		]);
		for (const repo of [root, api, infra])
			expect(branchExists(repo, "feat/x")).toBe(true);
	});

	test("the bootstrap copies the listed files and says so", () => {
		const { ctx, taskDir } = stack();
		const out = start(ctx, "request", "feat/x");
		expect(readFileSync(join(taskDir, "demo/.env"), "utf8")).toBe(
			"SECRET=demo\n",
		);
		expect(readFileSync(join(taskDir, "demo/config/local.yaml"), "utf8")).toBe(
			"port: 3000\n",
		);
		expect(readFileSync(join(taskDir, "api/.env"), "utf8")).toBe(
			"SECRET=api\n",
		);
		expect(out).toContain(
			"## Bootstrap\n\n- demo: .env, config/local.yaml\n- api: .env",
		);
	});

	test("a missing file to copy is reported without blocking", () => {
		const config = "repos:\n  - path: .\n    copy: [.env, absent.txt]\n";
		const { ctx, taskDir } = stack(config);
		const out = start(ctx, "request", "feat/x");
		expect(existsSync(join(taskDir, "demo/.env"))).toBe(true);
		expect(out).toContain("- demo: .env; missing, not copied: absent.txt");
	});

	test("refuses a branch that already exists in one of the repos, creating nothing", () => {
		const { ctx, root, api, home } = stack();
		git(api, "branch", "feat/x");
		expect(() => start(ctx, "request", "feat/x")).toThrow(
			/branch feat\/x already exists in api/,
		);
		expect(branchExists(root, "feat/x")).toBe(false);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
	});

	test("refuses a stack repo that is not a git repo", () => {
		const { ctx, parent } = stack("repos:\n  - path: .\n  - path: ../absent\n");
		expect(() => start(ctx, "request", "feat/x")).toThrow(
			`${join(parent, "absent")} (../absent) is not a git repo`,
		);
	});

	test("refuses two repos with the same folder name", () => {
		const { ctx, parent } = stack(
			"repos:\n  - path: .\n  - path: ../autre/demo\n",
		);
		initRepo(join(parent, "autre/demo"));
		expect(() => start(ctx, "request", "feat/x")).toThrow(
			/two repos of the stack are named demo/,
		);
	});

	test("when a worktree fails, removes the ones already created", () => {
		const { ctx, root, api, infra, home, taskDir } = stack();
		git(infra, "branch", "-m", "main", "trunk");
		expect(() => start(ctx, "request", "feat/x")).toThrow(
			/base branch not found: main/,
		);
		for (const repo of [root, api]) {
			expect(branchExists(repo, "feat/x")).toBe(false);
			expect(git(repo, "worktree", "list")).not.toContain("feat/x");
		}
		expect(existsSync(taskDir)).toBe(false);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
	});

	test("scripts get the list of worktrees", () => {
		const { ctx, taskDir } = stack(
			"workflow: ./p\nrepos:\n  - path: .\n  - path: ../api\n",
			{
				"p/process.yaml":
					"steps:\n  - id: build\n    agent: builder\n  - id: control\n    script: echo $FACTORY_WORKTREES && false\n    on_fail: build\n",
			},
		);
		start(ctx, "request", "feat/x");
		expect(done(ctx)).toContain(
			`${join(taskDir, "demo")}:${join(taskDir, "api")}`,
		);
	});
});
