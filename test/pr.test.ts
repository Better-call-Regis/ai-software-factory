import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { readTask } from "../src/state";
import { commitIn, stack } from "./fixture-stack";
import { git, writeTree } from "./helpers";

const CONFIG =
	"workflow: ./p\nbase_branch: main\nrepos:\n  - path: .\n  - path: ../api\n  - path: ../infra\n";
const PROCESS =
	"steps:\n  - id: build\n    agent: builder\n  - id: pr\n    agent: pr\n";

function atPr() {
	const s = stack(CONFIG, { "p/process.yaml": PROCESS });
	start(s.ctx, "add a PDF export", "feat/x");
	commitIn(join(s.taskDir, "demo"), "front.ts");
	commitIn(join(s.taskDir, "api"), "export.ts");
	done(s.ctx);
	const task = () => readTask(s.home, "demo", "feat/x");
	return { ...s, task };
}

const A = "https://github.com/acme/demo/pull/1";
const B = "https://github.com/acme/api/pull/2";

describe("pr step", () => {
	test("lists the changed repos and the base branch", () => {
		const { ctx, taskDir } = atPr();
		const out = step(ctx);
		expect(out).toContain("step: pr\n");
		expect(out).toContain(
			`## Changed repos\n\nOne PR per repo, from feat/x to main:\n\n- demo: ${join(taskDir, "demo")}\n- api: ${join(taskDir, "api")}`,
		);
		expect(out).not.toContain(`- infra: ${join(taskDir, "infra")}\n`);
		expect(out).toContain("factory done --pr <url> --pr <url>");
	});

	test("done requires one PR URL per changed repo", () => {
		const { ctx } = atPr();
		expect(() => done(ctx)).toThrow(
			/the pr step expects one URL per PR: 2 changed repos \(demo, api\), 0 URL\(s\) received/,
		);
		expect(() => done(ctx, undefined, [A])).toThrow(
			/2 changed repos \(demo, api\), 1 URL\(s\) received/,
		);
		expect(() => done(ctx, undefined, [A, "not-a-url"])).toThrow(
			/invalid PR URL: not-a-url/,
		);
	});

	test("with the URLs, the task ends and keeps them", () => {
		const { ctx, task } = atPr();
		const out = done(ctx, undefined, [A, B]);
		expect(out).toContain("status: done\n");
		expect(out).toContain(
			`# Task done\n\nAll steps of feat/x are closed.\n\n## PRs\n\n- ${A}\n- ${B}`,
		);
		expect(task()?.prs).toEqual([A, B]);
		expect(task()?.history.at(-1)).toMatchObject({
			step: "pr",
			outcome: "ok",
			detail: `${A} ${B}`,
		});
	});

	test("--pr is refused outside the pr step", () => {
		const s = stack(CONFIG, { "p/process.yaml": PROCESS });
		start(s.ctx, "request", "feat/x");
		expect(() => done(s.ctx, undefined, [A])).toThrow(
			/--pr is only accepted at the pr step/,
		);
	});

	test("committed changes alone ask for no commit", () => {
		const { ctx } = atPr();
		const out = step(ctx);
		expect(out).not.toContain("(uncommitted changes)");
		expect(out).not.toContain("Commit the uncommitted changes");
		expect(() => done(ctx)).not.toThrow(/Not committed/);
	});

	test("with no changed repo, the pr step closes without a URL", () => {
		const s = stack(CONFIG, { "p/process.yaml": PROCESS });
		start(s.ctx, "request", "feat/x");
		done(s.ctx);
		expect(step(s.ctx)).toContain("No changed repo");
		expect(done(s.ctx)).toContain("status: done\n");
	});

	/** At the pr step: demo has an edited file, api a new one, infra an ignored one; nothing is committed. */
	function atPrUncommitted() {
		const s = stack(CONFIG, { "p/process.yaml": PROCESS });
		start(s.ctx, "request", "feat/x");
		const [demo, api, infra] = ["demo", "api", "infra"].map((r) =>
			join(s.taskDir, r),
		) as [string, string, string];
		writeTree(demo, { "README.md": "edited\n" });
		writeTree(api, { "new dir/export.ts": "new\n" });
		const exclude = git(
			infra,
			"rev-parse",
			"--path-format=absolute",
			"--git-path",
			"info/exclude",
		).trim();
		writeTree(dirname(exclude), { exclude: "*.log\n" });
		writeTree(infra, { "debug.log": "x\n" });
		done(s.ctx);
		return { ...s, demo, api, infra };
	}

	test("uncommitted and new files count as changes, to commit before the PR", () => {
		const { ctx, demo, api, infra } = atPrUncommitted();
		const out = step(ctx);
		expect(out).toContain(`- demo: ${demo} (uncommitted changes)\n`);
		expect(out).toContain(`- api: ${api} (uncommitted changes)\n`);
		expect(out).not.toContain(`- infra: ${infra}`);
		expect(out).toContain(
			"Commit the uncommitted changes on feat/x before you open the PRs",
		);
		expect(out).toContain("factory done --pr <url> --pr <url>`,");
	});

	test("done without a URL is refused when changes are not committed, and names the repos", () => {
		const { ctx } = atPrUncommitted();
		expect(() => done(ctx)).toThrow(
			/2 changed repos \(demo, api\), 0 URL\(s\) received.*Not committed yet in demo, api: commit/,
		);
	});
});
