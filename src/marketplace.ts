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

/**
 * Public repos of the marketplace that go by this name, with or without the factory
 * prefix. Asks GitHub without an account; FACTORY_MARKETPLACE_URL replaces the address.
 */
export function searchMarketplace(
	name: string,
	env: Record<string, string | undefined> = process.env,
): MarketplaceRepo[] {
	const title = workflowTitle(name).toLowerCase();
	const query = encodeURIComponent(`${title} in:name topic:${TOPIC}`);
	const url =
		env.FACTORY_MARKETPLACE_URL ||
		`https://api.github.com/search/repositories?q=${query}&per_page=100`;
	const proc = Bun.spawnSync(["curl", "-fsSL", "--max-time", "10", url], {
		timeout: 12000,
	});
	if (proc.exitCode !== 0)
		throw new MarketplaceError(
			proc.stderr.toString().trim() || "no answer from GitHub",
		);
	let items: unknown;
	try {
		items = JSON.parse(proc.stdout.toString()).items;
	} catch {
		// reported below
	}
	if (!Array.isArray(items))
		throw new MarketplaceError("unreadable answer from GitHub");
	return items
		.filter((i) => !i.archived && workflowTitle(i.name).toLowerCase() === title)
		.map((i) => ({ repo: i.full_name, url: i.clone_url }));
}
