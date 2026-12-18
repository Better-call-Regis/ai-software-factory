import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface RepoConfig {
	path: string;
	copy: string[];
	/** Overrides the global base_branch for this repo. */
	base_branch?: string;
}

export interface Config {
	/** Main repo folder, which holds the config. */
	root: string;
	/** Config file that was read. */
	file: string;
	/** Project name: the main repo folder name. */
	project: string;
	workflow: string | null;
	base_branch: string;
	repos: RepoConfig[];
	specs_dir: string;
	/** Where the project keeps its implementation plans, when not with the specs. */
	plans_dir: string | null;
	reports_dir: string | null;
	max_failed_reviews: number;
	/** Script run once per task after its worktrees are created (own database…). */
	setup: string | null;
	/** Script that starts the task's local stack for the human test. */
	stack: string | null;
}

export class ConfigError extends Error {
	override name = "ConfigError";
}

export const CONFIG_FILES = [".factory/config.yaml", "factory.yaml"] as const;

const KEYS = [
	"workflow",
	"preset",
	"base_branch",
	"repos",
	"specs_dir",
	"plans_dir",
	"reports_dir",
	"max_failed_reviews",
	"setup",
	"stack",
];

/** Looks for the config in `dir`, then in its parents. Returns null when there is none. */
export function loadConfig(dir: string): Config | null {
	for (let current = dir; ; current = dirname(current)) {
		const found = CONFIG_FILES.map((f) => join(current, f)).filter((f) =>
			existsSync(f),
		);
		if (found.length > 1) {
			throw new ConfigError(
				`two config files in ${current}: ${found.join(" and ")}. Keep only one.`,
			);
		}
		const [file] = found;
		if (file) return parseConfig(current, file, readFileSync(file, "utf8"));
		if (dirname(current) === current) return null;
	}
}

export function parseConfig(root: string, file: string, text: string): Config {
	const fail = (message: string): never => {
		throw new ConfigError(`${file}: ${message}`);
	};

	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text) ?? {};
	} catch (e) {
		return fail(`invalid YAML (${(e as Error).message})`);
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return fail("the config must be a YAML object");
	}
	const data = raw as Record<string, unknown>;

	for (const key of Object.keys(data)) {
		if (!KEYS.includes(key)) {
			fail(`unknown key: ${key}. Allowed keys: ${KEYS.join(", ")}`);
		}
	}

	if (data.workflow !== undefined && data.preset !== undefined) {
		fail(
			"workflow and preset are the same setting: keep only workflow (preset is its old name)",
		);
	}

	const text_ = (key: string, fallback: string | null): string | null => {
		const value = data[key];
		if (value === undefined || value === null) return fallback;
		if (typeof value !== "string") return fail(`${key} must be a string`);
		return value;
	};

	const max = data.max_failed_reviews ?? 15;
	if (typeof max !== "number" || !Number.isInteger(max) || max < 1) {
		fail("max_failed_reviews must be a positive integer");
	}

	return {
		root,
		file,
		project: basename(root),
		workflow: text_("workflow", null) ?? text_("preset", null),
		base_branch: text_("base_branch", "main") as string,
		repos: parseRepos(data.repos, fail),
		specs_dir: text_("specs_dir", "specs/") as string,
		plans_dir: text_("plans_dir", null),
		reports_dir: text_("reports_dir", null),
		max_failed_reviews: max as number,
		setup: text_("setup", null),
		stack: text_("stack", null),
	};
}

function parseRepos(
	value: unknown,
	fail: (message: string) => never,
): RepoConfig[] {
	if (value === undefined || value === null) return [{ path: ".", copy: [] }];
	if (!Array.isArray(value)) return fail("repos must be a list");
	if (value.length === 0) return fail("repos must contain at least one repo");
	return value.map((repo, i) => {
		if (typeof repo !== "object" || repo === null) {
			return fail(`repos[${i}] must be an object with a path`);
		}
		const {
			path,
			copy = [],
			base_branch,
			...rest
		} = repo as Record<string, unknown>;
		const extra = Object.keys(rest);
		if (extra.length > 0) fail(`repos[${i}]: unknown key: ${extra[0]}`);
		if (typeof path !== "string" || path === "") {
			fail(`repos[${i}].path is required`);
		}
		if (
			!Array.isArray(copy) ||
			!copy.every((c): c is string => typeof c === "string")
		) {
			fail(`repos[${i}].copy must be a list of paths`);
		}
		if (base_branch !== undefined && typeof base_branch !== "string") {
			fail(`repos[${i}].base_branch must be a string`);
		}
		return {
			path: path as string,
			copy: copy as string[],
			...(base_branch ? { base_branch: base_branch as string } : {}),
		};
	});
}

/** Branch a repo of the stack starts from and its PR targets: its own, or the global one. */
export function repoBaseBranch(config: Config, repo: string): string {
	return (
		config.repos.find((r) => r.path === repo)?.base_branch ?? config.base_branch
	);
}

/**
 * Sets the workflow in the config file and leaves the rest of the file untouched.
 * An old `preset:` line becomes a `workflow:` line.
 */
export function setWorkflowInConfig(file: string, value: string): void {
	const text = readFileSync(file, "utf8");
	const line = `workflow: ${value}`;
	const current = /^(workflow|preset):.*$/m;
	const next = current.test(text)
		? text.replace(current, line)
		: `${line}\n${text}`;
	writeFileSync(file, next);
}
