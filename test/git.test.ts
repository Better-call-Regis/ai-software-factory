import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	addWorktree,
	assertValidBranch,
	branchExists,
	GitError,
	isRepo,
} from "../src/git";
import { git, initRepo, tmp } from "./helpers";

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
});
