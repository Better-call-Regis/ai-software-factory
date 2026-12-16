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
		throw new GitError(`nom de branche invalide : ${branch}`);
	}
}

/** Crée un worktree sur une nouvelle branche partie de `base`. */
export function addWorktree(
	repo: string,
	path: string,
	branch: string,
	base: string,
): void {
	if (!branchExists(repo, base)) {
		throw new GitError(`branche d'origine introuvable : ${base} dans ${repo}`);
	}
	mkdirSync(dirname(path), { recursive: true });
	const r = git(repo, ["worktree", "add", "-q", "-b", branch, path, base]);
	if (!r.ok)
		throw new GitError(`git worktree add a échoué dans ${repo} : ${r.err}`);
}

/** Défait un worktree créé par factory et sa branche (retour en arrière de start). */
export function removeWorktree(
	repo: string,
	path: string,
	branch: string,
): void {
	git(repo, ["worktree", "remove", "--force", path]);
	git(repo, ["branch", "-D", branch]);
}

/** Nombre de commits de la branche courante du worktree qui ne sont pas dans `base`. */
export function commitsAhead(worktree: string, base: string): number {
	const r = git(worktree, ["rev-list", "--count", `${base}..HEAD`]);
	if (!r.ok)
		throw new GitError(
			`impossible de comparer à ${base} dans ${worktree} : ${r.err}`,
		);
	return Number(r.out);
}
