import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export class GitError extends Error {
	override name = "GitError";
}

function git(
	cwd: string,
	args: string[],
): { ok: boolean; out: string; err: string } {
	const proc = Bun.spawnSync(["git", ...args], { cwd });
	return {
		ok: proc.exitCode === 0,
		out: proc.stdout.toString().trim(),
		err: proc.stderr.toString().trim(),
	};
}

export function isRepo(dir: string): boolean {
	if (!existsSync(dir)) return false;
	return git(dir, ["rev-parse", "--is-inside-work-tree"]).ok;
}

export function branchExists(repo: string, branch: string): boolean {
	return git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])
		.ok;
}

export function assertValidBranch(branch: string): void {
	if (branch === "" || !git(".", ["check-ref-format", "--branch", branch]).ok) {
		throw new GitError(`invalid branch name: ${branch}`);
	}
}

/** Creates a worktree on a new branch started from `base`. */
export function addWorktree(
	repo: string,
	path: string,
	branch: string,
	base: string,
): void {
	if (!branchExists(repo, base)) {
		throw new GitError(`base branch not found: ${base} in ${repo}`);
	}
	mkdirSync(dirname(path), { recursive: true });
	const r = git(repo, ["worktree", "add", "-q", "-b", branch, path, base]);
	if (!r.ok) throw new GitError(`git worktree add failed in ${repo}: ${r.err}`);
}

/** Removes a worktree created by factory and its branch (rollback of start). */
export function removeWorktree(
	repo: string,
	path: string,
	branch: string,
): void {
	git(repo, ["worktree", "remove", "--force", path]);
	git(repo, ["branch", "-D", branch]);
}

/** Number of commits on the worktree's current branch that are not in `base`. */
export function commitsAhead(worktree: string, base: string): number {
	const r = git(worktree, ["rev-list", "--count", `${base}..HEAD`]);
	if (!r.ok)
		throw new GitError(`cannot compare with ${base} in ${worktree}: ${r.err}`);
	return Number(r.out);
}

/** Whether the worktree holds changes not committed yet, new files included (git-ignored ones left out). */
export function hasUncommitted(worktree: string): boolean {
	const r = git(worktree, [
		"status",
		"--porcelain",
		"--untracked-files=normal",
	]);
	if (!r.ok)
		throw new GitError(`cannot read the changes in ${worktree}: ${r.err}`);
	return r.out !== "";
}

/**
 * Files changed on the worktree since it left `base`: committed or not, deleted
 * and new ones included (git-ignored ones left out), relative to the worktree.
 */
export function changedFiles(worktree: string, base: string): string[] {
	const list = (args: string[]): string[] => {
		const r = git(worktree, args);
		if (!r.ok)
			throw new GitError(
				`cannot compare with ${base} in ${worktree}: ${r.err}`,
			);
		return r.out.split("\0").filter((f) => f !== "");
	};
	const [start = base] = list(["merge-base", base, "HEAD"]);
	return [
		...new Set([
			...list(["diff", "--name-only", "--no-renames", "-z", start]),
			...list(["ls-files", "--others", "--exclude-standard", "-z"]),
		]),
	].sort();
}

/** Git folders a commit in this worktree writes in: the one all the repo's worktrees share, and its own; none outside a repo. */
export function gitDirs(worktree: string): string[] {
	if (!isRepo(worktree)) return [];
	const r = git(worktree, [
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir",
		"--git-dir",
	]);
	return r.ok ? [...new Set(r.out.split("\n"))] : [];
}
