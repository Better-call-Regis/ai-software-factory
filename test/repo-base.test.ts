import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { ConfigError, loadConfig, repoBaseBranch } from "../src/config";
import { taskDetail } from "../src/ui/data";
import { commitIn, stack } from "./fixture-stack";
import { git, tmp, writeTree } from "./helpers";

const CONFIG =
	"workflow: ./p\nbase_branch: main\nrepos:\n  - path: .\n  - path: ../api\n    base_branch: develop\n  - path: ../infra\n";
const PROCESS =
	"steps:\n  - id: build\n    agent: builder\n  - id: pr\n    agent: pr\n";

/** Stack where api targets develop, which has a commit main does not have. */
function mixed() {
	const s = stack(CONFIG, { "p/process.yaml": PROCESS });
	git(s.api, "checkout", "-q", "-b", "develop");
	commitIn(s.api, "develop-only.ts");
	git(s.api, "checkout", "-q", "main");
	return s;
}

describe("base branch per repo", () => {
	test("a repo may set its own base_branch, the others use the global one", () => {
		const root = tmp();
		writeTree(root, {
			"factory.yaml":
				"base_branch: main\nrepos:\n  - path: .\n  - path: ../api\n    base_branch: develop\n",
		});
		const config = loadConfig(root);
		if (!config) throw new Error("no config");
		expect(config.repos).toEqual([
			{ path: ".", copy: [] },
			{ path: "../api", copy: [], base_branch: "develop" },
		]);
		expect(repoBaseBranch(config, ".")).toBe("main");
		expect(repoBaseBranch(config, "../api")).toBe("develop");
		expect(repoBaseBranch(config, "../gone")).toBe("main");
	});

	test("repos[i].base_branch must be a string", () => {
		const root = tmp();
		writeTree(root, {
			"factory.yaml": "repos:\n  - path: .\n    base_branch: 3\n",
		});
		expect(() => loadConfig(root)).toThrow(ConfigError);
		expect(() => loadConfig(root)).toThrow(
			/factory\.yaml: repos\[0\]\.base_branch must be a string/,
		);
	});

	test("each worktree starts from its repo's base branch", () => {
		const s = mixed();
		start(s.ctx, "request", "feat/x");
		const api = join(s.taskDir, "api");
		expect(git(api, "log", "--format=%s")).toContain("change develop-only.ts");
		expect(git(join(s.taskDir, "demo"), "log", "--format=%s")).not.toContain(
			"develop-only",
		);
	});

	test("the pr step gives each repo's base branch", () => {
		const s = mixed();
		start(s.ctx, "request", "feat/x");
		commitIn(join(s.taskDir, "demo"), "front.ts");
		commitIn(join(s.taskDir, "api"), "export.ts");
		done(s.ctx);
		expect(step(s.ctx)).toContain(
			`## Changed repos\n\nOne PR per repo, from feat/x to the repo's base branch:\n\n- demo → main: ${join(s.taskDir, "demo")}\n- api → develop: ${join(s.taskDir, "api")}`,
		);
	});

	test("a repo with no new commit against its own base is not changed", () => {
		const s = mixed();
		start(s.ctx, "request", "feat/x");
		commitIn(join(s.taskDir, "demo"), "front.ts");
		done(s.ctx);
		const out = step(s.ctx);
		expect(out).toContain("One PR per repo, from feat/x to main:");
		expect(out).not.toContain("- api");
	});

	test("the dashboard compares each worktree with its own base", () => {
		const s = mixed();
		start(s.ctx, "request", "feat/x");
		const detail = taskDetail(s.home, "demo", "feat/x");
		expect(detail?.base_branch).toBe("main, develop");
		const api = detail?.worktrees.find((w) => w.repo === "../api");
		expect(api).toMatchObject({ base_branch: "develop", files: 0 });
	});
});
