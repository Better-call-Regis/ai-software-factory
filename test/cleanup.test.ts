import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	type Candidate,
	changesSummary,
	cleanupSection,
	describeChanges,
	findCandidates,
	ghPrState,
	keepIgnored,
	type PrState,
	renderCandidates,
} from "../src/cleanup";
import { start } from "../src/commands/start";
import { type Config, loadConfig } from "../src/config";
import {
	createTask,
	readTask,
	saveTask,
	type Task,
	taskFile,
} from "../src/state";
import { demoProject, git, tmp, writeTree } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

/** "demo" project with one started task per branch; PR lookups answer "open". */
function project(yaml = "base_branch: main\n") {
	const p = demoProject({ ".factory/config.yaml": yaml });
	const ctx = { cwd: p.root, home: p.home };
	const open: PrState = () => "open";
	const begin = (branch: string, title = `title of ${branch}`) => {
		start(ctx, `request ${branch}`, branch, title, undefined, {
			prState: open,
		});
		return branch;
	};
	const task = (branch: string): Task => {
		const t = readTask(p.home, "demo", branch);
		if (!t) throw new Error(`missing task ${branch}`);
		return t;
	};
	/** Saves the task as last updated `days` ago, with `patch` applied. */
	const age = (branch: string, days: number, patch: Partial<Task> = {}) =>
		saveTask(p.home, { ...task(branch), ...patch }, daysAgo(days));
	const config = () => loadConfig(p.root) as Config;
	const find = (options: { exclude?: string; prState?: PrState } = {}) =>
		findCandidates(p.home, config(), {
			now: NOW,
			prState: open,
			...options,
		});
	const branches = (r: { candidates: Candidate[] }) =>
		r.candidates.map((c) => c.task.branch).sort();
	return { ...p, ctx, begin, task, age, config, find, branches };
}

describe("findCandidates", () => {
	// Spec: Definitions (inactive: older than the delay, whatever its status); AC-2.
	test("a task inactive for longer than the delay is a candidate, whatever its status; a recent one is not", () => {
		const p = project();
		p.begin("feat/active");
		p.begin("feat/blocked");
		p.begin("feat/done");
		p.begin("feat/recent");
		p.age("feat/active", 20);
		p.age("feat/blocked", 15, {
			progress: { step: "build", status: "blocked", failed_reviews: 15 },
		});
		p.age("feat/done", 30, {
			progress: { step: "pr", status: "done", failed_reviews: 0 },
		});
		p.age("feat/recent", 13);

		const r = p.find();
		expect(p.branches(r)).toEqual(["feat/active", "feat/blocked", "feat/done"]);
		const reason = (b: string) =>
			r.candidates.find((c) => c.task.branch === b)?.reason;
		expect(reason("feat/active")).toBe("inactive for 20 days");
		expect(reason("feat/blocked")).toBe("inactive for 15 days");
		expect(reason("feat/done")).toBe("inactive for 30 days");
		expect(r.prUnchecked).toBe(false);
	});

	// Spec: Definitions (inactivity delay configurable, see the open question).
	test("the delay comes from cleanup_after_days", () => {
		const p = project("base_branch: main\ncleanup_after_days: 3\n");
		p.begin("feat/a");
		p.age("feat/a", 4);
		expect(p.branches(p.find())).toEqual(["feat/a"]);
	});

	// Spec: Definitions (PR closed), Edge cases (several PRs, gh unavailable).
	test("PR rule: all merged is `PR merged`, merged and closed is `PR closed`, one open is no candidate, an unknown state is skipped", () => {
		const p = project();
		const states: Record<string, ReturnType<PrState>> = {
			"https://github.com/o/r/pull/1": "merged",
			"https://github.com/o/r/pull/2": "merged",
			"https://github.com/o/r/pull/3": "closed",
			"https://github.com/o/r/pull/4": "open",
			"https://github.com/o/r/pull/5": null,
		};
		const prState: PrState = (url) => states[url] ?? null;
		const withPrs = (branch: string, ...ids: number[]) => {
			p.begin(branch);
			saveTask(p.home, {
				...p.task(branch),
				prs: ids.map((i) => `https://github.com/o/r/pull/${i}`),
			});
		};
		withPrs("feat/merged", 1, 2);
		withPrs("feat/closed", 1, 3);
		withPrs("feat/open", 1, 4);
		withPrs("feat/unknown", 5);

		const r = p.find({ prState });
		expect(p.branches(r)).toEqual(["feat/closed", "feat/merged"]);
		const reason = (b: string) =>
			r.candidates.find((c) => c.task.branch === b)?.reason;
		expect(reason("feat/merged")).toBe("PR merged");
		expect(reason("feat/closed")).toBe("PR closed");
		expect(r.prUnchecked).toBe(true);
	});

	// TEST-34. Spec: Edge cases (a PR URL gh cannot read: the PR rule is skipped for
	// that task only, the PRs of the next tasks are still asked).
	test("a PR gh cannot read skips the PR rule for that task only", () => {
		const p = project();
		const gh = join(tmp("factory-gh-"), "gh");
		writeFileSync(
			gh,
			'#!/bin/sh\ncase "$3" in *1) exit 1;; *) echo MERGED;; esac\n',
		);
		Bun.spawnSync(["chmod", "+x", gh]);
		p.begin("feat/unreadable");
		p.begin("feat/merged");
		// Tasks are looked at most recent first: the unreadable PR is asked first.
		p.age("feat/merged", 2, { prs: ["https://github.com/o/r/pull/2"] });
		p.age("feat/unreadable", 1, { prs: ["https://github.com/o/r/pull/1"] });

		const r = p.find({ prState: ghPrState({ FACTORY_GH_BIN: gh }) });
		expect(p.branches(r)).toEqual(["feat/merged"]);
		expect(r.candidates[0]?.reason).toBe("PR merged");
		expect(r.prUnchecked).toBe(true);
	});

	// TEST-34. Plan T15: once one PR of a task cannot be read, its other PRs are not asked.
	test("a task whose first PR cannot be read asks gh once", () => {
		const p = project();
		p.begin("feat/stack");
		saveTask(p.home, {
			...p.task("feat/stack"),
			prs: ["https://github.com/o/r/pull/1", "https://github.com/o/r/pull/2"],
		});
		const asked: string[] = [];
		const r = p.find({
			prState: (url) => {
				asked.push(url);
				return url.endsWith("/1") ? null : "merged";
			},
		});
		expect(p.branches(r)).toEqual([]);
		expect(r.prUnchecked).toBe(true);
		expect(asked).toEqual(["https://github.com/o/r/pull/1"]);
	});

	// Spec: Edge cases (gh unavailable: the inactive rule still applies).
	test("when PR states cannot be checked, the inactive rule still applies", () => {
		const p = project();
		p.begin("feat/old");
		p.age("feat/old", 20, { prs: ["https://github.com/o/r/pull/9"] });
		const r = p.find({ prState: () => null });
		expect(p.branches(r)).toEqual(["feat/old"]);
		expect(r.candidates[0]?.reason).toBe("inactive for 20 days");
	});

	// Spec: Definitions (other than the one being started, folders still there, no run
	// alive, current project), Edge cases (the new task is never listed, even with a
	// delay of 0), AC-12 (a task whose worktrees are gone is no candidate).
	test("never lists the excluded branch, another project, a task with a live run, or a task whose folders are gone", () => {
		const p = project("base_branch: main\ncleanup_after_days: 0\n");
		p.begin("feat/new");
		p.begin("feat/ok");
		p.begin("feat/running");
		p.begin("feat/dead-run");
		p.begin("feat/gone");
		saveTask(p.home, {
			...p.task("feat/running"),
			run: { pid: process.pid, started_at: new Date().toISOString() },
		});
		saveTask(p.home, {
			...p.task("feat/dead-run"),
			run: { pid: 2 ** 22 - 7, started_at: daysAgo(1).toISOString() },
		});
		rmSync(p.task("feat/gone").task_dir, { recursive: true, force: true });
		const elsewhere = tmp();
		createTask(
			p.home,
			{
				project: "other",
				project_root: tmp(),
				branch: "feat/ok",
				request: "other project",
				workflow: "default",
				progress: { step: "spec", status: "active", failed_reviews: 0 },
				task_dir: elsewhere,
				worktrees: [{ repo: ".", path: elsewhere }],
				last_report: null,
			},
			daysAgo(100),
		);

		const r = p.find({ exclude: "feat/new" });
		expect(p.branches(r)).toEqual(["feat/dead-run", "feat/ok"]);
		expect(r.candidates.every((c) => c.task.project === "demo")).toBe(true);
	});

	// Spec: Edge cases (old state files without updated_at or prs).
	test("an old state file without updated_at or prs uses created_at and no PR", () => {
		const p = project();
		p.begin("feat/legacy");
		const file = taskFile(p.home, "demo", "feat/legacy");
		const {
			updated_at: _u,
			prs: _p,
			...old
		} = {
			...p.task("feat/legacy"),
			created_at: daysAgo(20).toISOString(),
		};
		writeFileSync(file, JSON.stringify(old));
		let asked = 0;
		const r = p.find({
			prState: () => {
				asked++;
				return "merged";
			},
		});
		expect(p.branches(r)).toEqual(["feat/legacy"]);
		expect(r.candidates[0]?.reason).toBe("inactive for 20 days");
		expect(asked).toBe(0);
	});

	// Spec: AC-2 (changes summary of each worktree).
	test("each candidate carries the changes summary of its worktrees", () => {
		const p = project();
		p.begin("feat/old");
		p.age("feat/old", 20);
		const worktree = join(p.home, "worktrees/demo/feat/old/demo");
		writeFileSync(join(worktree, "a.txt"), "a\n");
		writeFileSync(join(worktree, "b.txt"), "b\n");
		const [candidate] = p.find().candidates;
		expect(candidate?.changes).toEqual([
			{
				name: "demo",
				path: worktree,
				missing: false,
				uncommitted: 2,
				unpushed: 0,
				ignored: [],
			},
		]);
	});

	// Review: one worktree whose changes cannot be read does not hide the candidates.
	test("a worktree whose changes cannot be read is listed with an unknown summary and a warning", () => {
		const p = project();
		p.begin("feat/old");
		p.begin("feat/other");
		p.age("feat/old", 20);
		p.age("feat/other", 20);
		writeFileSync(join(p.root, ".factory/config.yaml"), "base_branch: gone\n");

		const r = p.find();
		expect(p.branches(r)).toEqual(["feat/old", "feat/other"]);
		const change = r.candidates[0]?.changes[0];
		expect(change?.error).toMatch(/gone/);
		const out = renderCandidates(r.candidates, false);
		expect(out).toContain("demo: unknown (");
		expect(out).toContain("⚠ changes unknown: check before removing");
	});
});

describe("renderCandidates", () => {
	const task = (patch: Partial<Task>): Task => ({
		version: 1,
		project: "factory",
		project_root: "/src/factory",
		branch: "feat/a",
		request: "a request",
		workflow: "default",
		progress: { step: "build", status: "active", failed_reviews: 0 },
		task_dir: "/w/factory/feat/a",
		worktrees: [],
		last_report: null,
		history: [],
		created_at: "2026-11-01T10:00:00.000Z",
		updated_at: "2026-12-01T10:00:00.000Z",
		...patch,
	});
	const changes = (
		name: string,
		uncommitted: number,
		unpushed: number,
		ignored: string[] = [],
	) => ({
		name,
		path: `/w/factory/feat/a/${name}`,
		missing: false,
		uncommitted,
		unpushed,
		ignored,
	});
	const rowOf = (out: string, branch: string) =>
		out.split("\n").find((l) => l.includes(branch)) ?? "";

	// Spec: AC-2 (one row per candidate: branch, title, status, reason, date, changes),
	// AC-3 (warning when work would be lost).
	test("one row per candidate with its details, and a warning when work would be lost", () => {
		const out = renderCandidates(
			[
				{
					task: task({ branch: "feat/a", title: "PDF export" }),
					reason: "PR merged",
					changes: [changes("factory", 3, 2), changes("api", 0, 0)],
				},
				{
					task: task({
						branch: "feat/b",
						title: "Login page",
						progress: { step: "build", status: "blocked", failed_reviews: 15 },
						updated_at: "2026-11-15T10:00:00.000Z",
					}),
					reason: "inactive for 20 days",
					changes: [changes("factory", 0, 0)],
				},
				{
					task: task({
						branch: "feat/c",
						title: "Dark mode",
						progress: { step: "pr", status: "done", failed_reviews: 0 },
					}),
					reason: "PR closed",
					changes: [changes("factory", 0, 4)],
				},
			],
			false,
		);

		const a = rowOf(out, "feat/a");
		expect(a).toContain("PDF export");
		expect(a).toContain("in progress");
		expect(a).toContain("PR merged");
		expect(a).toContain("2026-12-01");
		expect(a).toContain("factory: 3 uncommitted files, 2 commits not pushed");
		expect(a).toContain("api: clean");
		expect(a).toContain("⚠ will lose 3 uncommitted files");

		const b = rowOf(out, "feat/b");
		expect(b).toContain("Login page");
		expect(b).toContain("| blocked |");
		expect(b).toContain("inactive for 20 days");
		expect(b).toContain("2026-11-15");
		expect(b).toContain("factory: clean");
		expect(b).not.toContain("⚠");

		const c = rowOf(out, "feat/c");
		expect(c).toContain("| done |");
		expect(c).toContain("PR closed");
		expect(c).toContain("⚠ will lose 4 commits not pushed");

		expect(out).not.toMatch(/PR states could not be checked/);
	});

	// Spec: Edge cases (gh unavailable: one line says PR states could not be checked).
	test("says in one line when PR states could not be checked", () => {
		const out = renderCandidates(
			[
				{
					task: task({}),
					reason: "inactive for 20 days",
					changes: [changes("factory", 0, 0)],
				},
			],
			true,
		);
		expect(out).toContain("feat/a");
		expect(
			out.split("\n").filter((l) => /PR states could not be checked/.test(l)),
		).toHaveLength(1);
	});
});

describe("ignored files in the changes summary", () => {
	const changes = (
		name: string,
		uncommitted: number,
		unpushed: number,
		ignored: string[] = [],
	) => ({
		name,
		path: `/w/factory/feat/a/${name}`,
		missing: false,
		uncommitted,
		unpushed,
		ignored,
	});
	const task: Task = {
		version: 1,
		project: "factory",
		project_root: "/src/factory",
		branch: "feat/a",
		request: "a request",
		workflow: "default",
		progress: { step: "build", status: "active", failed_reviews: 0 },
		task_dir: "/w/factory/feat/a",
		worktrees: [],
		last_report: null,
		history: [],
		created_at: "2026-11-01T10:00:00.000Z",
		updated_at: "2026-12-01T10:00:00.000Z",
	};
	const row = (...c: ReturnType<typeof changes>[]) =>
		renderCandidates(
			[{ task, reason: "inactive for 20 days", changes: c }],
			false,
		)
			.split("\n")
			.find((l) => l.includes("feat/a")) ?? "";

	// TEST-28. Spec: Definitions (regenerable folders at any depth are left out; a
	// wholly ignored folder outside the list is one entry), Edge cases.
	test("keepIgnored drops the entries inside or equal to a regenerable folder, and keeps the others", () => {
		expect(
			keepIgnored([
				"node_modules/",
				"packages/a/node_modules/",
				"dist/",
				".venv/",
				"src/__pycache__/",
				"build/",
				"node_modules/x/.env",
				".env",
				"data/",
				"build",
				"dist.config.local",
			]),
		).toEqual([".env", "data/", "build", "dist.config.local"]);
	});

	// TEST-30. Spec: AC-2 (`1 ignored file (.env)`, the first three paths then `…`,
	// order uncommitted, ignored, unpushed).
	test("describeChanges counts the ignored files with their first three paths, between uncommitted files and unpushed commits", () => {
		expect(describeChanges(changes("demo", 0, 0, [".env"]))).toBe(
			"demo: 1 ignored file (.env)",
		);
		expect(describeChanges(changes("demo", 0, 0, [".env", "data/"]))).toBe(
			"demo: 2 ignored files (.env, data/)",
		);
		expect(
			describeChanges(changes("demo", 0, 0, ["a", "b", "c", "d", "e"])),
		).toBe("demo: 5 ignored files (a, b, c, …)");
		expect(describeChanges(changes("factory", 3, 2, [".env"]))).toBe(
			"factory: 3 uncommitted files, 1 ignored file (.env), 2 commits not pushed",
		);
	});

	// TEST-30. Spec: AC-3 (a candidate with ignored files outside regenerable folders
	// gets the warning).
	test("a worktree holding only an ignored file gets the warning, summed over the worktrees", () => {
		expect(row(changes("demo", 0, 0, [".env"]))).toContain(
			"⚠ will lose 1 ignored file (.env)",
		);
		expect(
			row(changes("factory", 1, 0, [".env"]), changes("api", 2, 1, ["data/"])),
		).toContain(
			"⚠ will lose 3 uncommitted files, 2 ignored files (.env, data/), 1 commit not pushed",
		);
	});

	// TEST-29. Spec: AC-2, AC-3, Edge cases (regenerable folders alone leave it
	// `clean`, no warning; a wholly ignored folder is one entry).
	test("changesSummary fills the ignored files; regenerable folders alone leave the worktree clean", () => {
		const p = project();
		writeFileSync(
			join(p.root, ".gitignore"),
			".env\ndata/\nnode_modules/\ndist/\nbuild\n",
		);
		git(p.root, "add", ".gitignore");
		git(p.root, "commit", "-q", "-m", "ignore");
		p.begin("feat/secrets");
		p.begin("feat/deps");
		const wt = (b: string) =>
			join(p.home, "worktrees/demo", ...b.split("/"), "demo");
		writeTree(wt("feat/secrets"), {
			".env": "TOKEN=x\n",
			"data/dev.sqlite": "db",
			"data/more/x.bin": "x",
		});
		writeTree(wt("feat/deps"), {
			"node_modules/pkg/index.js": "x",
			"node_modules/pkg/.env": "x",
			"dist/app.js": "x",
		});

		const [secrets] = changesSummary(p.task("feat/secrets"), p.config());
		expect(secrets?.ignored.sort()).toEqual([".env", "data/"]);
		expect(secrets?.uncommitted).toBe(0);

		const deps = changesSummary(p.task("feat/deps"), p.config());
		expect(deps[0]?.ignored).toEqual([]);
		const out = renderCandidates(
			[{ task: p.task("feat/deps"), reason: "PR merged", changes: deps }],
			false,
		);
		expect(out).toContain("demo: clean");
		expect(out).not.toContain("⚠");
	});
});

describe("ghPrState", () => {
	/** Fake `gh` running `script`, logging its arguments to `<gh>.calls`. */
	function fakeGh(script: string) {
		const gh = join(tmp("factory-gh-"), "gh");
		writeFileSync(gh, `#!/bin/sh\necho "$*" >> "${gh}.calls"\n${script}\n`);
		Bun.spawnSync(["chmod", "+x", gh]);
		const calls = () =>
			existsSync(`${gh}.calls`)
				? readFileSync(`${gh}.calls`, "utf8").trim().split("\n")
				: [];
		return { env: { FACTORY_GH_BIN: gh }, calls };
	}

	// Spec: Definitions (PR state as gh reports it).
	test("maps gh's answer to open, merged or closed, and anything else to null", () => {
		const gh = fakeGh(
			'case "$3" in *1) echo OPEN;; *2) echo MERGED;; *3) echo CLOSED;; *4) echo DRAFT;; *) exit 1;; esac',
		);
		const state = ghPrState(gh.env);
		expect(state("https://github.com/o/r/pull/1")).toBe("open");
		expect(state("https://github.com/o/r/pull/2")).toBe("merged");
		expect(state("https://github.com/o/r/pull/3")).toBe("closed");
		expect(state("https://github.com/o/r/pull/4")).toBeNull();
		expect(state("https://gitlab.com/o/r/-/merge_requests/5")).toBeNull();
		expect(gh.calls()[0]).toBe(
			"pr view https://github.com/o/r/pull/1 --json state --jq .state",
		);
	});

	// Spec: Edge cases (gh not installed).
	test("a missing gh gives null", () => {
		const state = ghPrState({ FACTORY_GH_BIN: join(tmp(), "no-gh") });
		expect(state("https://github.com/o/r/pull/1")).toBeNull();
		expect(state("https://github.com/o/r/pull/2")).toBeNull();
	});

	// TEST-32. Spec: Edge cases (a PR URL gh cannot read: skipped for that task only,
	// the PRs of the next tasks are still asked).
	test("a call that fails gives null for that URL only, and the next URL is still asked", () => {
		const gh = fakeGh('case "$3" in *1) exit 1;; *) echo MERGED;; esac');
		const state = ghPrState(gh.env);
		expect(state("https://github.com/o/r/pull/1")).toBeNull();
		expect(state("https://github.com/o/r/pull/2")).toBe("merged");
		expect(gh.calls()).toHaveLength(2);
	});

	// TEST-33. Spec: Edge cases (the gh calls share a time budget): only the time spent
	// in gh counts, not the work done between the calls.
	test("the time budget counts only the time spent in gh", () => {
		const gh = fakeGh("echo OPEN");
		const state = ghPrState(gh.env, 300);
		expect(state("https://github.com/o/r/pull/1")).toBe("open");
		Bun.sleepSync(400);
		expect(state("https://github.com/o/r/pull/2")).toBe("open");
		expect(gh.calls()).toHaveLength(2);
	});

	// Review: the timeout is a budget for every call together, not per call.
	test("the time limit is shared by all the calls", () => {
		const gh = fakeGh("sleep 0.15\necho OPEN");
		const state = ghPrState(gh.env, 400);
		const answers = [1, 2, 3, 4, 5].map((n) =>
			state(`https://github.com/o/r/pull/${n}`),
		);
		expect(answers[0]).toBe("open");
		expect(answers.filter((a) => a === null).length).toBeGreaterThan(0);
		expect(gh.calls().length).toBeLessThan(5);
	});

	// Spec: Edge cases (slow gh: a call that runs out of time counts as not checked);
	// plan, Risks: no more gh calls after the first timeout.
	test("a call that runs out of time gives null, and gh is not asked again", () => {
		// The budget leaves time for the shell to start and log the call under load.
		const gh = fakeGh("sleep 5\necho MERGED");
		const state = ghPrState(gh.env, 1500);
		expect(state("https://github.com/o/r/pull/1")).toBeNull();
		expect(state("https://github.com/o/r/pull/2")).toBeNull();
		expect(gh.calls()).toHaveLength(1);
	});
});

describe("cleanupSection", () => {
	// Spec: AC-4 (ends with the instruction for the agent).
	test("titles the section and ends with the instruction for the agent", () => {
		const p = project();
		p.begin("feat/old");
		p.age("feat/old", 20);
		const { candidates } = p.find();
		const out = cleanupSection(candidates, false);
		expect(out.startsWith("## Worktrees to clean up\n")).toBe(true);
		const last = out.split("\n\n").at(-1) as string;
		expect(last).toContain("factory clean <branch> [<branch>…]");
		expect(last).toMatch(/all, some, or none/);
		expect(last).toMatch(/never choose for them/i);
	});
});
