import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	addWorktree,
	assertValidBranch,
	branchExists,
	GitError,
	ignoredEntries,
	isRepo,
	removeWorktreeOnly,
	uncommittedCount,
	unpushedCount,
} from "../src/git";
import { commitIn } from "./fixture-stack";
import { git, initRepo, tmp, writeTree } from "./helpers";

describe("git", () => {
	test("isRepo recognises a git repo", () => {
		expect(isRepo(initRepo(join(tmp(), "r")))).toBe(true);
		expect(isRepo(tmp())).toBe(false);
	});

	test("branchExists looks at local branches", () => {
		const repo = initRepo(join(tmp(), "r"));
		expect(branchExists(repo, "main")).toBe(true);
		expect(branchExists(repo, "feat/x")).toBe(false);
	});

	test("assertValidBranch refuses an invalid branch name", () => {
		expect(() => assertValidBranch("feat/export-pdf")).not.toThrow();
		expect(() => assertValidBranch("feat export")).toThrow(
			/invalid branch name: feat export/,
		);
		expect(() => assertValidBranch("")).toThrow(GitError);
	});

	test("addWorktree creates the branch from the base branch", () => {
		const repo = initRepo(join(tmp(), "r"));
		const path = join(tmp(), "wt", "r");
		addWorktree(repo, path, "feat/x", "main");
		expect(existsSync(join(path, "README.md"))).toBe(true);
		expect(git(path, "branch", "--show-current")).toBe("feat/x");
		expect(branchExists(repo, "feat/x")).toBe(true);
	});

	test("addWorktree fails clearly when the base branch does not exist", () => {
		const repo = initRepo(join(tmp(), "r"));
		expect(() =>
			addWorktree(repo, join(tmp(), "wt"), "feat/x", "develop"),
		).toThrow(/base branch not found: develop/);
	});

	// Spec: Definitions, changes summary; AC-2.
	test("uncommittedCount counts modified and new files, not git-ignored ones", () => {
		const repo = initRepo(join(tmp(), "r"), { ".gitignore": "*.log\n" });
		expect(uncommittedCount(repo)).toBe(0);
		writeTree(repo, {
			"README.md": "# changed\n",
			"new.txt": "new\n",
			"debug.log": "ignored\n",
		});
		expect(uncommittedCount(repo)).toBe(2);
	});

	describe("unpushedCount", () => {
		/** Repo with a bare origin, main pushed. */
		function withOrigin() {
			const repo = initRepo(join(tmp(), "r"));
			const origin = join(tmp(), "origin.git");
			git(tmp(), "init", "-q", "--bare", origin);
			git(repo, "remote", "add", "origin", origin);
			git(repo, "push", "-q", "-u", "origin", "main");
			return repo;
		}

		// Spec: Definitions, changes summary (commits ahead of the upstream).
		test("counts the commits ahead of the branch's upstream", () => {
			const repo = withOrigin();
			git(repo, "checkout", "-q", "-b", "feat/x");
			commitIn(repo, "a.txt");
			git(repo, "push", "-q", "-u", "origin", "feat/x");
			commitIn(repo, "b.txt");
			commitIn(repo, "c.txt");
			expect(unpushedCount(repo, "main")).toBe(2);
		});

		// Spec: Definitions, changes summary (no upstream: ahead of the base branch).
		test("without an upstream, counts the commits ahead of the base branch", () => {
			const repo = withOrigin();
			git(repo, "checkout", "-q", "-b", "feat/y");
			for (const f of ["a.txt", "b.txt", "c.txt"]) commitIn(repo, f);
			expect(unpushedCount(repo, "main")).toBe(3);
		});

		// Spec: Edge cases, upstream deleted on the remote after merge.
		test("with an upstream deleted on the remote, counts against the base branch", () => {
			const repo = withOrigin();
			git(repo, "checkout", "-q", "-b", "feat/z");
			commitIn(repo, "a.txt");
			git(repo, "push", "-q", "-u", "origin", "feat/z");
			commitIn(repo, "b.txt");
			git(repo, "push", "-q", "origin", "--delete", "feat/z");
			expect(unpushedCount(repo, "main")).toBe(2);
		});

		// Review: a merged branch whose commits a remote ref holds loses nothing, even
		// when the local base branch is stale.
		test("without an upstream, commits a remote branch already holds are not counted", () => {
			const repo = withOrigin();
			git(repo, "checkout", "-q", "-b", "feat/m");
			commitIn(repo, "a.txt");
			commitIn(repo, "b.txt");
			git(repo, "push", "-q", "-u", "origin", "feat/m");
			git(repo, "push", "-q", "origin", "feat/m:main");
			git(repo, "push", "-q", "origin", "--delete", "feat/m");
			expect(unpushedCount(repo, "main")).toBe(0);
		});

		// Review: a base branch only on the remote does not make the count fail.
		test("without an upstream and with a base branch missing locally, counts the commits no remote holds", () => {
			const repo = withOrigin();
			git(repo, "checkout", "-q", "-b", "feat/n");
			commitIn(repo, "a.txt");
			commitIn(repo, "b.txt");
			expect(unpushedCount(repo, "develop")).toBe(2);
		});

		test("without an upstream, a remote or the base branch, it fails naming the worktree", () => {
			const repo = initRepo(join(tmp(), "r"));
			git(repo, "checkout", "-q", "-b", "feat/o");
			expect(() => unpushedCount(repo, "develop")).toThrow(GitError);
			expect(() => unpushedCount(repo, "develop")).toThrow(repo);
		});
	});

	// TEST-27. Spec: Definitions (ignored files: a wholly ignored folder is one entry
	// with a trailing `/`, its content not listed).
	test("ignoredEntries lists ignored files, and a wholly ignored folder as one entry", () => {
		const repo = initRepo(join(tmp(), "r"), { ".gitignore": ".env\ndata/\n" });
		expect(ignoredEntries(repo)).toEqual([]);
		writeTree(repo, {
			".env": "TOKEN=x\n",
			"data/dev.sqlite": "db",
			"data/cache/x.bin": "x",
			"new.txt": "not ignored\n",
		});
		expect(ignoredEntries(repo).sort()).toEqual([".env", "data/"]);
	});

	// Beyond the plan: paths with spaces or accents come back as is, not quoted by git.
	test("ignoredEntries gives paths with spaces or accents unquoted", () => {
		const repo = initRepo(join(tmp(), "r"), { ".gitignore": "*.local\n" });
		writeTree(repo, { "my notes.local": "x", "données.local": "x" });
		expect(ignoredEntries(repo).sort()).toEqual([
			"données.local",
			"my notes.local",
		]);
	});

	// Spec: AC-8 (git worktree remove --force; the branch stays).
	test("removeWorktreeOnly removes the folder, even with changes, and keeps the branch", () => {
		const repo = initRepo(join(tmp(), "r"));
		const path = join(tmp(), "wt", "r");
		addWorktree(repo, path, "feat/x", "main");
		writeFileSync(join(path, "draft.txt"), "not committed\n");
		expect(removeWorktreeOnly(repo, path)).toEqual({ ok: true, err: "" });
		expect(existsSync(path)).toBe(false);
		expect(branchExists(repo, "feat/x")).toBe(true);
		expect(git(repo, "worktree", "list")).not.toContain(path);
	});
});
