import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function tmp(prefix = "factory-test-"): string {
	return mkdtempSync(join(tmpdir(), prefix));
}

/** A marketplace repo's search fields beyond its clone URL. */
export interface MarketRepo {
	clone_url: string;
	description?: string | null;
	stargazers_count?: number;
	pushed_at?: string;
	html_url?: string;
	archived?: boolean;
}

/** The marketplace's answer as a local file: no test calls GitHub. Repos are owner/name → clone URL, or its fields. */
export function marketplace(
	repos: Record<string, string | MarketRepo>,
): string {
	const file = join(tmp("factory-market-"), "search.json");
	const items = Object.entries(repos).map(([full_name, repo]) => {
		const fields = typeof repo === "string" ? { clone_url: repo } : repo;
		return {
			full_name,
			name: full_name.split("/")[1],
			html_url: `https://github.com/${full_name}`,
			description: null,
			stargazers_count: 0,
			pushed_at: "2026-12-01T00:00:00Z",
			archived: false,
			...fields,
		};
	});
	writeFileSync(file, JSON.stringify({ items }));
	return `file://${file}`;
}
process.env.FACTORY_MARKETPLACE_URL ??= marketplace({});

/** Puts an environment variable back: deleted when it was unset (assigning undefined would store "undefined"). */
export function restoreEnv(name: string, value: string | undefined): void {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

/** Writes a file tree: { "a/b.txt": "content" }. */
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
		throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
	}
	return proc.stdout.toString().trim();
}

/** Creates a git repo with a first commit on main holding the given files. */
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

/** Test factory project: git repo "demo" with its config, and an empty FACTORY_HOME. */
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
