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
 */
function askGitHub(path: string, env: Env): string {
	const url = env.FACTORY_MARKETPLACE_URL || `https://api.github.com/${path}`;
	const curl = runProgram("curl", ["-fsSL", "--max-time", "10", url], env);
	if (!curl) throw new MarketplaceError("curl is missing");
	if (curl.ok) return curl.out;
	if (!/error: (403|429)\b/.test(curl.err))
		throw new MarketplaceError(curl.err || "no answer from GitHub");
	const gh = runProgram("gh", ["api", "--hostname", "github.com", path], env);
	if (gh?.ok) return gh.out;
	throw new MarketplaceError(
		"GitHub limits searches made without an account: run the same command again in a minute, or sign in with `gh auth login`",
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
