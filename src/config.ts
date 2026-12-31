import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface RepoConfig {
	path: string;
	copy: string[];
	/** Overrides the global base_branch for this repo. */
	base_branch?: string;
}

/** Coding agent and model for one workflow agent or review, from the run section. */
export interface RunChoice {
	coding_agent?: string;
	model?: string;
}

/** auto: Claude Code checks each action and blocks the risky ones; bypass: no check. */
export type Permissions = "auto" | "bypass";

/** How `factory run` picks the coding agent of each subagent. */
export interface RunConfig {
	/** Overrides the coding_agent of every workflow agent, and of the agent reviews that name none. */
	coding_agent: string | null;
	/** Overrides the model of every workflow agent. */
	model: string | null;
	/** Permission mode of the claude-code subagents. */
	permissions: Permissions;
	/** Subagents write only in the task's worktrees and what they need to run (macOS). */
	sandbox: boolean;
	/** More folders the sandboxed subagents may write in. */
	writable: string[];
	/** Most agent reviews of a reviews step that run at the same time. */
	max_parallel_agents: number;
	/** Per workflow agent or review id: wins over everything else. */
	agents: Record<string, RunChoice>;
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
	/** Days without activity after which a task's worktrees are proposed for cleanup. */
	cleanup_after_days: number;
	run: RunConfig;
}

export class ConfigError extends Error {
	override name = "ConfigError";
}

export const CONFIG_FILES = [".factory/config.yaml", "factory.yaml"] as const;

const KEYS = [
	"workflow",
	"base_branch",
	"repos",
	"specs_dir",
	"plans_dir",
	"reports_dir",
	"max_failed_reviews",
	"setup",
	"stack",
	"cleanup_after_days",
	"run",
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
	const cleanup = data.cleanup_after_days ?? 14;
	if (typeof cleanup !== "number" || !Number.isInteger(cleanup) || cleanup < 0)
		fail("cleanup_after_days must be a non-negative integer");

	return {
		root,
		file,
		project: basename(root),
		workflow: text_("workflow", null),
		base_branch: text_("base_branch", "main") as string,
		repos: parseRepos(data.repos, fail),
		specs_dir: text_("specs_dir", "specs/") as string,
		plans_dir: text_("plans_dir", null),
		reports_dir: text_("reports_dir", null),
		max_failed_reviews: max as number,
		setup: text_("setup", null),
		stack: text_("stack", null),
		cleanup_after_days: cleanup as number,
		run: parseRun(data.run, fail),
	};
}

function parseRun(value: unknown, fail: (message: string) => never): RunConfig {
	const out: RunConfig = {
		coding_agent: null,
		model: null,
		permissions: "auto",
		sandbox: true,
		writable: [],
		max_parallel_agents: 4,
		agents: {},
	};
	if (value === undefined || value === null) return out;
	if (typeof value !== "object" || Array.isArray(value))
		return fail("run must be an object");
	const choice = (
		data: Record<string, unknown>,
		where: string,
		extra: string[],
	) => {
		for (const key of Object.keys(data)) {
			if (![...extra, "coding_agent", "model"].includes(key))
				fail(`${where}: unknown key: ${key}`);
		}
		const picked: RunChoice = {};
		for (const key of ["coding_agent", "model"] as const) {
			const v = data[key];
			if (v === undefined || v === null) continue;
			if (typeof v !== "string" || v === "")
				fail(`${where}.${key} must be a string`);
			picked[key] = v as string;
		}
		return picked;
	};
	const data = value as Record<string, unknown>;
	const top = choice(data, "run", [
		"agents",
		"permissions",
		"sandbox",
		"writable",
		"max_parallel_agents",
	]);
	out.coding_agent = top.coding_agent ?? null;
	out.model = top.model ?? null;
	const permissions = data.permissions ?? "auto";
	if (permissions !== "auto" && permissions !== "bypass")
		return fail("run.permissions must be auto or bypass");
	out.permissions = permissions;
	const sandbox = data.sandbox ?? true;
	if (typeof sandbox !== "boolean")
		return fail("run.sandbox must be true or false");
	out.sandbox = sandbox;
	const writable = data.writable ?? [];
	if (
		!Array.isArray(writable) ||
		!writable.every((p): p is string => typeof p === "string" && p !== "")
	)
		return fail("run.writable must be a list of paths");
	out.writable = writable;
	const parallel = data.max_parallel_agents ?? 4;
	if (
		typeof parallel !== "number" ||
		!Number.isInteger(parallel) ||
		parallel < 1
	)
		return fail("run.max_parallel_agents must be a positive integer");
	out.max_parallel_agents = parallel;
	const agents = data.agents;
	if (agents === undefined || agents === null) return out;
	if (typeof agents !== "object" || Array.isArray(agents))
		return fail(
			"run.agents must be an object: agent or review id → coding_agent, model",
		);
	for (const [name, v] of Object.entries(agents)) {
		if (typeof v !== "object" || v === null || Array.isArray(v))
			fail(
				`run.agents.${name} must be an object with coding_agent and/or model`,
			);
		out.agents[name] = choice(
			v as Record<string, unknown>,
			`run.agents.${name}`,
			[],
		);
	}
	return out;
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
 * An invalid config is refused, naming the file, and left unchanged.
 */
export function setWorkflowInConfig(file: string, value: string): void {
	const text = readChecked(file);
	const line = `workflow: ${value}`;
	const current = /^workflow:.*$/m;
	const next = current.test(text)
		? text.replace(current, line)
		: `${line}\n${text}`;
	writeChecked(file, next);
}

/** Removes the workflow line from the config file and leaves the rest of the file untouched. */
export function clearWorkflowInConfig(file: string): void {
	const text = readChecked(file);
	const next = text.replace(/^workflow:.*(\r?\n|$)/m, "");
	if (next !== text) writeChecked(file, next);
}

/** The config file's text, once checked: an invalid config is not rewritten. */
function readChecked(file: string): string {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (e) {
		throw new ConfigError(`${file}: cannot read (${(e as Error).message})`);
	}
	parseConfig(dirname(file), file, text);
	return text;
}

function writeChecked(file: string, text: string): void {
	try {
		writeFileSync(file, text);
	} catch (e) {
		throw new ConfigError(`${file}: cannot write (${(e as Error).message})`);
	}
}
