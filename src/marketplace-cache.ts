// The marketplace list, kept an hour in `<FACTORY_HOME>/cache/marketplace.json`.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listMarketplace, type MarketplaceEntry } from "./marketplace";

export interface MarketplaceList {
	entries: MarketplaceEntry[];
	/** When the list was fetched; null when it never was. */
	fetched_at: string | null;
	/** Why it could not be fetched this time. */
	error: string | null;
	/** True when GitHub answered but a later page failed: `entries` is what came back. */
	partial: boolean;
}

const HOUR = 60 * 60 * 1000;

export function marketplaceCacheFile(home: string): string {
	return join(home, "cache", "marketplace.json");
}

/** The cached list, null when there is none or it cannot be read. */
interface Cache {
	fetched_at: string;
	entries: MarketplaceEntry[];
	/** A later page failed: always stale, kept so the per-repo routes find its workflows. */
	partial?: boolean;
}

function readCache(file: string): Cache | null {
	if (!existsSync(file)) return null;
	try {
		const data = JSON.parse(readFileSync(file, "utf8"));
		if (typeof data?.fetched_at !== "string" || !Array.isArray(data.entries))
			return null;
		return data;
	} catch {
		return null;
	}
}

function writeCache(file: string, cache: Cache): void {
	try {
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, JSON.stringify(cache));
	} catch {
		// the list still answers without its cache
	}
}

export function marketplaceList(
	home: string,
	env: Record<string, string | undefined> = process.env,
	options: { force?: boolean; now?: Date } = {},
): MarketplaceList {
	const now = options.now ?? new Date();
	const file = marketplaceCacheFile(home);
	const cached = readCache(file);
	const fresh =
		cached &&
		!cached.partial &&
		now.getTime() - Date.parse(cached.fetched_at) < HOUR &&
		now.getTime() >= Date.parse(cached.fetched_at);
	if (cached && fresh && !options.force)
		return {
			entries: cached.entries,
			fetched_at: cached.fetched_at,
			error: null,
			partial: false,
		};
	try {
		let partial: string | null = null;
		const entries = listMarketplace(env, (message) => {
			partial = message;
		});
		const fetched_at = now.toISOString();
		if (partial !== null) {
			// Shown: what was fetched. Cached as well, with the older list's other
			// workflows, so Install and Steps find every workflow either list showed; a
			// partial cache is stale, so the next load asks for all of it.
			const seen = new Set(entries.map((e) => e.repo));
			const kept = (cached?.entries ?? []).filter((e) => !seen.has(e.repo));
			writeCache(file, {
				fetched_at,
				entries: [...entries, ...kept],
				partial: true,
			});
			return { entries, fetched_at, error: partial, partial: true };
		}
		writeCache(file, { fetched_at, entries, partial: false });
		return { entries, fetched_at, error: null, partial: false };
	} catch (e) {
		return {
			entries: cached?.entries ?? [],
			fetched_at: cached?.fetched_at ?? null,
			error: (e as Error).message,
			partial: false,
		};
	}
}

/**
 * The cached list whatever its age, for the routes that act on one repo of it: they
 * never refetch a stale list (GitHub's search limit; Refresh does it). Fetched only
 * when there is no cache yet.
 */
export function cachedMarketplaceEntries(
	home: string,
	env: Record<string, string | undefined> = process.env,
): MarketplaceEntry[] {
	const cached = readCache(marketplaceCacheFile(home));
	return cached ? cached.entries : marketplaceList(home, env).entries;
}
