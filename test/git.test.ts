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
	test("isRepo reconnaît un repo git", () => {
		expect(isRepo(initRepo(join(tmp(), "r")))).toBe(true);
		expect(isRepo(tmp())).toBe(false);
	});

	test("branchExists regarde les branches locales", () => {
		const repo = initRepo(join(tmp(), "r"));
		expect(branchExists(repo, "main")).toBe(true);
		expect(branchExists(repo, "feat/x")).toBe(false);
	});

	test("assertValidBranch refuse un nom de branche invalide", () => {
		expect(() => assertValidBranch("feat/export-pdf")).not.toThrow();
		expect(() => assertValidBranch("feat export")).toThrow(
			/nom de branche invalide : feat export/,
		);
		expect(() => assertValidBranch("")).toThrow(GitError);
	});

	test("addWorktree crée la branche depuis la branche d'origine", () => {
		const repo = initRepo(join(tmp(), "r"));
		const path = join(tmp(), "wt", "r");
		addWorktree(repo, path, "feat/x", "main");
		expect(existsSync(join(path, "README.md"))).toBe(true);
		expect(git(path, "branch", "--show-current")).toBe("feat/x");
		expect(branchExists(repo, "feat/x")).toBe(true);
	});

	test("addWorktree échoue clairement si la branche d'origine n'existe pas", () => {
		const repo = initRepo(join(tmp(), "r"));
		expect(() =>
			addWorktree(repo, join(tmp(), "wt"), "feat/x", "develop"),
		).toThrow(/branche d'origine introuvable : develop/);
	});
});
