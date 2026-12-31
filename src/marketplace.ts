import { type Process, parseProcess } from "./process";

/** The GitHub topic that lists a repo on the marketplace. */
export const TOPIC = "software-factory-workflow";

/** The repo name without the factory prefixes: factory-workflow-x and factory-x give x. */
export function workflowTitle(name: string): string {
	if (name === "factory-workflow") return name;
	return name.replace(/^factory-(workflow-)?(?=.)/, "");
}

export interface MarketplaceRepo {
	/** owner/name */
	repo: string;
	url: string;
}

export class MarketplaceError extends Error {
	override name = "MarketplaceError";
}

type Env = Record<string, string | undefined>;

/** Runs a program found on the PATH; null when it is not there. */
function runProgram(name: string, args: string[], env: Env) {
	const bin = Bun.which(name, { PATH: env.PATH ?? "" });
	if (!bin) return null;
	const proc = Bun.spawnSync([bin, ...args], { timeout: 12000, env });
	return {
		ok: proc.exitCode === 0,
		out: proc.stdout.toString(),
		err: proc.stderr.toString().trim(),
	};
}

/**
 * GitHub's answer to the search. Without an account first; GitHub limits those
 * searches per IP address, which colleagues share: then with the developer's gh.
 * FACTORY_MARKETPLACE_URL replaces GitHub's address, unless `override` is false.
 */
function askGitHub(
	path: string,
	env: Env,
	{
		override = true,
		raw = false,
		what = "searches",
	}: { override?: boolean; raw?: boolean; what?: string } = {},
): string {
	const url =
		(override && env.FACTORY_MARKETPLACE_URL) ||
		`https://api.github.com/${path}`;
	const accept = raw ? ["-H", "Accept: application/vnd.github.raw+json"] : [];
	const curl = runProgram(
		"curl",
		["-fsSL", "--max-time", "10", ...accept, url],
		env,
	);
	if (!curl) throw new MarketplaceError("curl is missing");
	if (curl.ok) return curl.out;
	if (!/error: (403|429)\b/.test(curl.err))
		throw new MarketplaceError(curl.err || "no answer from GitHub");
	const gh = runProgram(
		"gh",
		["api", "--hostname", "github.com", ...accept, path],
		env,
	);
	if (gh?.ok) return gh.out;
	throw new MarketplaceError(
		`GitHub limits ${what} made without an account: run the same command again in a minute, or sign in with \`gh auth login\``,
	);
}

/**
 * Public repos of the marketplace that go by this name, with or without the factory
 * prefix. FACTORY_MARKETPLACE_URL replaces GitHub's address.
 */
export function searchMarketplace(
	name: string,
	env: Env = process.env,
): MarketplaceRepo[] {
	const title = workflowTitle(name).toLowerCase();
	const query = encodeURIComponent(`${title} in:name topic:${TOPIC}`);
	const answer = askGitHub(`search/repositories?q=${query}&per_page=100`, env);
	let items: unknown;
	try {
		items = JSON.parse(answer).items;
	} catch {
		// reported below
	}
	if (!Array.isArray(items))
		throw new MarketplaceError("unreadable answer from GitHub");
	return items
		.filter((i) => !i.archived && workflowTitle(i.name).toLowerCase() === title)
		.map((i) => ({ repo: i.full_name, url: i.clone_url }));
}

/** One workflow of the marketplace list. Every text comes from its repo: escape it. */
export interface MarketplaceEntry {
	title: string;
	/** owner/name */
	repo: string;
	/** The repo's page. */
	url: string;
	clone_url: string;
	description: string;
	stars: number;
	/** Last push, ISO date. */
	updated: string;
}

/** A GitHub search item as a marketplace entry; null for an archived repo. */
export function marketplaceItem(item: unknown): MarketplaceEntry | null {
	if (typeof item !== "object" || item === null) return null;
	const i = item as Record<string, unknown>;
	if (i.archived) return null;
	const text = (v: unknown) => (typeof v === "string" ? v : "");
	const repo = text(i.full_name);
	const name = text(i.name) || repo.split("/")[1] || "";
	if (!repo || !name) return null;
	return {
		title: workflowTitle(name),
		repo,
		url: text(i.html_url) || `https://github.com/${repo}`,
		clone_url: text(i.clone_url) || `https://github.com/${repo}.git`,
		description: text(i.description),
		stars: typeof i.stargazers_count === "number" ? i.stargazers_count : 0,
		updated: text(i.pushed_at),
	};
}

const PAGE = 100;
const MAX_PAGES = 10;

/**
 * Every workflow of the marketplace, most stars first. A page after the first that
 * fails ends the list with the pages already fetched; `onPageError` gets why. The
 * first page failing throws.
 */
export function listMarketplace(
	env: Env = process.env,
	onPageError: (message: string) => void = () => {},
): MarketplaceEntry[] {
	const query = encodeURIComponent(`topic:${TOPIC}`);
	const entries: MarketplaceEntry[] = [];
	for (let page = 1; page <= MAX_PAGES; page++) {
		let items: unknown;
		try {
			const answer = askGitHub(
				`search/repositories?q=${query}&sort=stars&order=desc&per_page=${PAGE}&page=${page}`,
				env,
			);
			try {
				items = JSON.parse(answer).items;
			} catch {
				// reported below
			}
			if (!Array.isArray(items))
				throw new MarketplaceError("unreadable answer from GitHub");
		} catch (e) {
			if (page === 1) throw e;
			onPageError(
				`the list stops after ${entries.length} workflows: page ${page} could not be fetched: ${(e as Error).message}`,
			);
			break;
		}
		for (const item of items) {
			const entry = marketplaceItem(item);
			if (entry && !entries.some((e) => e.repo === entry.repo))
				entries.push(entry);
		}
		if (items.length < PAGE || env.FACTORY_MARKETPLACE_URL) break;
	}
	return entries.sort(
		(a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo),
	);
}

/** The process of a marketplace workflow, read from its repo. */
export function marketplaceProcess(
	entry: MarketplaceEntry,
	env: Env = process.env,
): Process {
	const file = `${entry.repo}/process.yaml`;
	let text: string;
	if (entry.clone_url.startsWith("file://")) {
		const proc = Bun.spawnSync(["git", "show", "HEAD:process.yaml"], {
			cwd: entry.clone_url.slice("file://".length),
		});
		if (proc.exitCode !== 0)
			throw new MarketplaceError(
				`${file}: cannot read the repo's process.yaml (${proc.stderr.toString().trim()})`,
			);
		text = proc.stdout.toString();
	} else {
		if (!/^[\w.-]+\/[\w.-]+$/.test(entry.repo))
			throw new MarketplaceError(`not a GitHub repo: ${entry.repo}`);
		try {
			text = askGitHub(`repos/${entry.repo}/contents/process.yaml`, env, {
				override: false,
				raw: true,
				what: "requests",
			});
		} catch (e) {
			throw new MarketplaceError(
				`${file}: cannot read the repo's process.yaml (${(e as Error).message})`,
			);
		}
	}
	return parseProcess(text, file);
}
