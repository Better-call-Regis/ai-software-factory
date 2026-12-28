import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { findCandidates, type PrState } from "../src/cleanup";
import { clean } from "../src/commands/clean";
import { done } from "../src/commands/done";
import { log } from "../src/commands/log";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { type Config, loadConfig } from "../src/config";
import { branchExists } from "../src/git";
import { readTask, saveTask, type Task, taskFile } from "../src/state";
import { resolveTask } from "../src/task";
import { commitIn, stack } from "./fixture-stack";
import { demoProject, git, tmp } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const open: PrState = () => "open";

/** "demo" project: start tasks, age them, clean them. */
function project(config = "base_branch: main\n") {
	const p = demoProject({ ".factory/config.yaml": config });
	const ctx = { cwd: p.root, home: p.home };
	const begin = (branch: string) => {
		start(ctx, `request ${branch}`, branch, `title of ${branch}`, undefined, {
			prState: open,
		});
		return join(p.home, "worktrees/demo", ...branch.split("/"), "demo");
	};
	const task = (branch: string): Task => {
		const t = readTask(p.home, "demo", branch);
		if (!t) throw new Error(`missing task ${branch}`);
		return t;
	};
	const age = (branch: string, days: number, patch: Partial<Task> = {}) =>
		saveTask(
			p.home,
			{ ...task(branch), ...patch },
			new Date(Date.now() - days * DAY),
		);
	const run = (branches: string[], cwd = p.root) =>
		clean({ cwd, home: p.home }, branches, { prState: open });
	const candidates = () =>
		findCandidates(p.home, loadConfig(p.root) as Config, { prState: open })
			.candidates.map((c) => c.task.branch)
			.sort();
	return { ...p, ctx, begin, task, age, run, candidates };
}

const header = (text: string) => text.split("\n---\n")[0] as string;

describe("factory clean without branch", () => {
	// Spec: AC-7 (lists the candidates like AC-2/AC-3, removes nothing).
	test("lists the candidates and removes nothing", () => {
		const p = project();
		const old = p.begin("feat/old");
		p.begin("feat/recent");
		p.age("feat/old", 20);
		writeFileSync(join(old, "draft.txt"), "draft\n");

		const r = p.run([]);
		expect(r.code).toBe(0);
		expect(header(r.text)).toContain("type: cleanup");
		expect(header(r.text)).toContain("candidates: 1");
		expect(r.text).toContain("feat/old");
		expect(r.text).toContain("inactive for 20 days");
		expect(r.text).toContain("⚠ will lose 1 uncommitted file");
		expect(r.text).not.toContain("feat/recent");
		expect(existsSync(old)).toBe(true);
		expect(p.task("feat/old").worktrees_removed_at).toBeUndefined();
	});

	// Spec: AC-7 (with no candidate it says so).
	test("says so when there is nothing to clean up", () => {
		const p = project();
		p.begin("feat/recent");
		const r = p.run([]);
		expect(r.code).toBe(0);
		expect(header(r.text)).toContain("candidates: 0");
		expect(r.text).toContain("No worktree to clean up.");
	});
});

describe("factory clean <branch>", () => {
	// Spec: AC-8 (every worktree of the stack removed, branch and task file kept, task
	// folder removed when empty).
	test("removes every worktree of a stack task, keeps the branches and the task file", () => {
		const s = stack();
		start(s.ctx, "request", "feat/x", undefined, undefined, { prState: open });
		const paths = ["demo", "api", "infra"].map((n) => join(s.taskDir, n));
		for (const path of paths) expect(existsSync(path)).toBe(true);

		const r = clean(s.ctx, ["feat/x"], { prState: open });
		expect(r.code).toBe(0);
		expect(header(r.text)).toContain("removed: 1");
		expect(header(r.text)).toContain("failed: 0");
		for (const path of paths) expect(existsSync(path)).toBe(false);
		for (const repo of [s.root, s.api, s.infra]) {
			expect(branchExists(repo, "feat/x")).toBe(true);
			expect(git(repo, "worktree", "list")).not.toContain(s.taskDir);
		}
		expect(readTask(s.home, "demo", "feat/x")).not.toBeNull();
		expect(existsSync(s.taskDir)).toBe(false);
		expect(existsSync(join(s.home, "worktrees/demo/feat"))).toBe(false);
	});

	// Spec: AC-10 (worktrees_removed_at and a history entry at the current step).
	test("records the removal in the task", () => {
		const p = project();
		p.begin("feat/a");
		p.age("feat/a", 1, {
			progress: { step: "build", status: "active", failed_reviews: 0 },
		});
		const before = Date.now();
		p.run(["feat/a"]);
		const task = p.task("feat/a");
		expect(task.worktrees_removed_at).toBeDefined();
		const at = Date.parse(task.worktrees_removed_at as string);
		expect(at).toBeGreaterThanOrEqual(before - 1000);
		expect(task.worktrees_removed_at).toBe(new Date(at).toISOString());
		expect(task.history.at(-1)).toMatchObject({
			step: "build",
			outcome: "worktrees removed",
		});
	});

	// Spec: AC-9 (refusals, other branches still handled), AC-11 (failed count, exit code).
	test("refuses an unknown branch, a task with a live run and the task holding the current directory, and handles the others", () => {
		const p = project();
		const ok = p.begin("feat/ok");
		const running = p.begin("feat/running");
		const here = p.begin("feat/here");
		saveTask(p.home, {
			...p.task("feat/running"),
			run: { pid: process.pid, started_at: new Date().toISOString() },
		});

		const r = p.run(["nope", "feat/running", "feat/here", "feat/ok"], here);
		expect(r.code).toBe(1);
		expect(header(r.text)).toContain("removed: 1");
		expect(header(r.text)).toContain("failed: 3");
		expect(r.text).toContain("no task on branch nope in demo");
		expect(r.text).toContain(
			"a factory run is working on feat/running: wait for it or stop it",
		);
		expect(r.text).toMatch(/feat\/here[\s\S]*current directory/);
		expect(existsSync(ok)).toBe(false);
		expect(existsSync(running)).toBe(true);
		expect(existsSync(here)).toBe(true);
		expect(p.task("feat/running").worktrees_removed_at).toBeUndefined();
		expect(p.task("feat/here").worktrees_removed_at).toBeUndefined();
	});

	// Spec: AC-11 (per removed branch, the changes summary taken just before removal).
	test("lists, per removed branch, the changes summary taken before removal", () => {
		const p = project();
		const wt = p.begin("feat/a");
		commitIn(wt, "one.txt");
		commitIn(wt, "two.txt");
		writeFileSync(join(wt, "x.txt"), "x\n");
		writeFileSync(join(wt, "y.txt"), "y\n");
		p.begin("feat/b");

		const r = p.run(["feat/a", "feat/b"]);
		expect(r.code).toBe(0);
		expect(header(r.text)).toContain("removed: 2");
		const a = r.text.slice(r.text.indexOf("feat/a"), r.text.indexOf("feat/b"));
		expect(a).toContain("demo: 2 uncommitted files, 2 commits not pushed");
		expect(r.text.slice(r.text.indexOf("feat/b"))).toContain("demo: clean");
	});

	// Spec: AC-9 (a named task need not be a candidate: recent, open PR, or done).
	test("removes the worktrees of a task that is no candidate, and of a done task", () => {
		const p = project();
		const recent = p.begin("feat/recent");
		const finished = p.begin("feat/finished");
		p.age("feat/recent", 0, { prs: ["https://github.com/o/r/pull/1"] });
		p.age("feat/finished", 1, {
			progress: { step: "pr", status: "done", failed_reviews: 0 },
		});

		const r = p.run(["feat/recent", "feat/finished"]);
		expect(r.code).toBe(0);
		expect(header(r.text)).toContain("removed: 2");
		expect(existsSync(recent)).toBe(false);
		expect(existsSync(finished)).toBe(false);
		expect(p.task("feat/finished").worktrees_removed_at).toBeDefined();
	});

	// Spec: Edge cases (worktree folder deleted by hand: git worktree prune), AC-8.
	test("a worktree folder deleted by hand is pruned in git and the removal recorded", () => {
		const p = project();
		const wt = p.begin("feat/a");
		rmSync(wt, { recursive: true, force: true });
		expect(git(p.root, "worktree", "list")).toContain(wt);

		const r = p.run(["feat/a"]);
		expect(r.code).toBe(0);
		expect(git(p.root, "worktree", "list")).not.toContain(wt);
		expect(p.task("feat/a").worktrees_removed_at).toBeDefined();
		expect(branchExists(p.root, "feat/a")).toBe(true);
	});

	// Spec: Edge cases (a removal that fails in one repo of a stack), AC-11.
	test("a removal that fails in one repo reports git's error and the folder, and the task stays a candidate", () => {
		const s = stack(
			"base_branch: main\ncleanup_after_days: 0\nrepos:\n  - path: .\n  - path: ../api\n  - path: ../infra\n",
		);
		start(s.ctx, "request", "feat/x", undefined, undefined, { prState: open });
		const infra = join(s.taskDir, "infra");
		// A locked worktree resists a single --force.
		git(s.infra, "worktree", "lock", infra);

		const r = clean(s.ctx, ["feat/x"], { prState: open });
		expect(r.code).toBe(1);
		expect(header(r.text)).toContain("removed: 0");
		expect(header(r.text)).toContain("failed: 1");
		expect(r.text).toContain(infra);
		expect(r.text).toMatch(/locked/);
		expect(existsSync(infra)).toBe(true);
		const task = readTask(s.home, "demo", "feat/x");
		expect(task?.worktrees_removed_at).toBeUndefined();
		const config = loadConfig(s.root) as Config;
		expect(
			findCandidates(s.home, config, { prState: open }).candidates.map(
				(c) => c.task.branch,
			),
		).toEqual(["feat/x"]);
	});

	// Review: a worktree whose changes cannot be read is still removed, its summary unknown.
	test("removes a task whose changes cannot be read, showing them as unknown", () => {
		const p = project();
		const wt = p.begin("feat/a");
		writeFileSync(join(p.root, ".factory/config.yaml"), "base_branch: gone\n");
		const r = p.run(["feat/a"]);
		expect(r.code).toBe(0);
		expect(r.text).toContain(`- demo: unknown (`);
		expect(existsSync(wt)).toBe(false);
	});

	// Review, AC-9: an error on one branch does not stop the others nor lose the report.
	test("an error on one branch becomes a Not removed section, and the other branches are handled", () => {
		const p = project();
		const a = p.begin("feat/a");
		const b = p.begin("feat/b");
		const c = p.begin("feat/c");
		// A project folder without a factory config makes the lookup for feat/b throw.
		p.age("feat/b", 0, { project_root: join(tmp(), "no-such-project") });
		const r = p.run(["feat/a", "feat/b", "feat/c"]);
		expect(r.code).toBe(1);
		expect(header(r.text)).toContain("removed: 2");
		expect(header(r.text)).toContain("failed: 1");
		expect(r.text).toMatch(/## feat\/b\n\nNot removed: .*no-such-project/);
		expect(existsSync(a)).toBe(false);
		expect(existsSync(b)).toBe(true);
		expect(existsSync(c)).toBe(false);
	});

	// Spec: AC-12 (a task whose worktrees were removed is no longer a candidate).
	test("after clean, the task is no longer a candidate", () => {
		const p = project();
		p.begin("feat/old");
		p.age("feat/old", 20);
		expect(p.candidates()).toEqual(["feat/old"]);
		p.run(["feat/old"]);
		expect(p.candidates()).toEqual([]);
	});

	// TEST-36. Spec: AC-12 (the command works when the folder was deleted by hand and
	// git still lists it as a worktree).
	test("after a worktree folder is deleted by hand, the command factory step gives brings it back", () => {
		const p = project();
		const wt = p.begin("feat/x");
		rmSync(wt, { recursive: true, force: true });
		expect(git(p.root, "worktree", "list")).toContain(wt);

		let message = "";
		try {
			step(p.ctx, "feat/x");
		} catch (e) {
			message = (e as Error).message;
		}
		expect(message).toContain(`${wt} is missing`);
		const command = message.match(/Bring it back with (.+)$/m)?.[1] ?? "";
		expect(command).toBe(
			`git -C ${p.root} worktree prune && git -C ${p.root} worktree add ${wt} feat/x`,
		);
		const proc = Bun.spawnSync(["sh", "-c", command], { cwd: p.root });
		// git reports progress ("Preparing worktree…") on stderr: only errors count.
		expect(proc.stderr.toString()).not.toMatch(/fatal|error/i);
		expect(proc.exitCode).toBe(0);
		expect(existsSync(wt)).toBe(true);
		expect(git(p.root, "worktree", "list")).toContain(wt);
		expect(() => step(p.ctx, "feat/x")).not.toThrow();
	});

	// TEST-31. Spec: AC-3 (the same warning appears in the factory clean <branch>
	// output for what was removed), AC-11.
	test("the section of a removed branch carries the warning of what was lost, ignored files included", () => {
		const p = project();
		writeFileSync(join(p.root, ".gitignore"), ".env\nnode_modules/\n");
		git(p.root, "add", ".gitignore");
		git(p.root, "commit", "-q", "-m", "ignore");
		const wt = p.begin("feat/a");
		p.begin("feat/b");
		writeFileSync(join(wt, ".env"), "TOKEN=x\n");
		writeFileSync(join(wt, "draft.txt"), "draft\n");

		const r = p.run(["feat/a", "feat/b"]);
		expect(r.code).toBe(0);
		const a = r.text.slice(
			r.text.indexOf("## feat/a"),
			r.text.indexOf("## feat/b"),
		);
		expect(a).toContain(
			"⚠ will lose 1 uncommitted file, 1 ignored file (.env)",
		);
		expect(r.text.slice(r.text.indexOf("## feat/b"))).not.toContain("⚠");
	});

	// TEST-37. Plan T18 (AC-10, AC-11): when the worktrees are removed but the task
	// cannot record it, the output says so instead of claiming they are still there.
	test("worktrees removed but not recorded are reported as such, and count as failed", () => {
		const p = project();
		const wt = p.begin("feat/a");
		const tasks = dirname(taskFile(p.home, "demo", "feat/a"));
		chmodSync(tasks, 0o555);
		let r: ReturnType<typeof p.run>;
		try {
			r = p.run(["feat/a"]);
		} finally {
			chmodSync(tasks, 0o755);
		}
		expect(r.code).toBe(1);
		expect(header(r.text)).toContain("removed: 0");
		expect(header(r.text)).toContain("failed: 1");
		expect(r.text).toMatch(
			/## feat\/a\n\nRemoved, but not recorded in the task: /,
		);
		expect(r.text).toContain(wt);
		expect(r.text).not.toContain("Not removed");
		expect(existsSync(wt)).toBe(false);
		expect(p.task("feat/a").worktrees_removed_at).toBeUndefined();
	});

	// Spec: AC-12 (step, done… fail on a cleaned open task, naming the folder and the
	// command that brings it back).
	test("factory step and done on a cleaned open task name the missing folder and how to bring it back", () => {
		const p = project();
		const wt = p.begin("feat/x");
		expect(p.run(["feat/x"]).code).toBe(0);
		const message = `git -C ${p.root} worktree prune && git -C ${p.root} worktree add ${wt} feat/x`;
		expect(() => step(p.ctx, "feat/x")).toThrow(`${wt} is missing`);
		expect(() => step(p.ctx, "feat/x")).toThrow(message);
		expect(() => done(p.ctx, "feat/x", [])).toThrow(message);
	});

	// Review, AC-13: commands that do not need the worktree still work on a cleaned task.
	test("factory log, ask, answer and wait do not need the worktree", () => {
		const p = project();
		p.begin("feat/x");
		expect(p.run(["feat/x"]).code).toBe(0);
		expect(() =>
			resolveTask(p.ctx, "feat/x", { worktrees: false }),
		).not.toThrow();
		expect(() => log(p.ctx, "feat/x")).not.toThrow();
	});
});
