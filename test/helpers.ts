import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function tmp(prefix = "factory-test-"): string {
	return mkdtempSync(join(tmpdir(), prefix));
}

/** Écrit un arbre de fichiers : { "a/b.txt": "contenu" }. */
export function writeTree(root: string, files: Record<string, string>): void {
	for (const [rel, content] of Object.entries(files)) {
		const path = join(root, rel);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content);
	}
}

export function git(cwd: string, ...args: string[]): string {
	const proc = Bun.spawnSync(["git", ...args], { cwd });
	if (proc.exitCode !== 0) {
		throw new Error(`git ${args.join(" ")} : ${proc.stderr.toString()}`);
	}
	return proc.stdout.toString().trim();
}

/** Crée un repo git avec un premier commit sur main et les fichiers donnés. */
export function initRepo(
	dir: string,
	files: Record<string, string> = {},
): string {
	mkdirSync(dir, { recursive: true });
	writeTree(dir, { "README.md": "# demo\n", ...files });
	git(dir, "init", "-q", "-b", "main");
	git(dir, "config", "user.email", "test@example.com");
	git(dir, "config", "user.name", "Test");
	git(dir, "config", "commit.gpgsign", "false");
	git(dir, "add", "-A");
	git(dir, "commit", "-q", "-m", "init");
	return dir;
}

/** Projet factory de test : repo git "demo" avec sa config, et un FACTORY_HOME vide. */
export function demoProject(
	files: Record<string, string> = {},
	executables: string[] = [],
) {
	const root = join(tmp(), "demo");
	mkdirSync(root, { recursive: true });
	writeTree(root, { ".factory/config.yaml": "base_branch: main\n", ...files });
	for (const file of executables) chmodSync(join(root, file), 0o755);
	initRepo(root);
	return { root, home: tmp("factory-home-") };
}
