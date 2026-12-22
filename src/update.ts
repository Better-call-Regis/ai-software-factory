import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EMBEDDED_SKILLS } from "./embedded";
import { hooksInstalled } from "./hooks";
import { skillFolders } from "./skill";

export const REPO = "Better-call-Regis/ai-software-factory";
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** A failed check (offline) is asked again sooner. */
const RETRY_FAILED_MS = 60 * 60 * 1000;

/** Compares two x.y.z versions, with or without a leading "v": 1, 0 or -1. */
export function compareVersions(a: string, b: string): number {
	const parts = (v: string) =>
		v
			.replace(/^v/, "")
			.split(".")
			.map((n) => Number.parseInt(n, 10) || 0);
	const [x, y] = [parts(a), parts(b)];
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		const d = (x[i] ?? 0) - (y[i] ?? 0);
		if (d !== 0) return d > 0 ? 1 : -1;
	}
	return 0;
}

/** Names of installed skills that differ from the CLI's; empty when the skills were never installed. */
export function outdatedSkills(claude: string): string[] {
	const skills = skillFolders(claude).flatMap((folder) =>
		Object.entries(EMBEDDED_SKILLS).map(([rel, content]) => ({
			name: dirname(rel),
			file: join(folder, rel),
			content,
		})),
	);
	if (!skills.some((s) => existsSync(s.file))) return [];
	const outdated = [
		...new Set(
			skills
				.filter(
					(s) =>
						!existsSync(s.file) || readFileSync(s.file, "utf8") !== s.content,
				)
				.map((s) => s.name),
		),
	];
	return hooksInstalled(claude) ? outdated : [...outdated, "hooks"];
}

export type LatestFetch = () => string | null;

/** Latest released version, asked at most once a day; the answer, even a failure, is cached in `<home>/update-check.json`. */
export function latestVersion(
	home: string,
	fetch: LatestFetch,
	now = Date.now(),
): string | null {
	const file = join(home, "update-check.json");
	try {
		const cache = JSON.parse(readFileSync(file, "utf8"));
		const ttl = cache.latest ? CHECK_EVERY_MS : RETRY_FAILED_MS;
		if (now - cache.checked_at < ttl) return cache.latest ?? null;
	} catch {
		// no cache, or unreadable: check again
	}
	return refreshLatest(home, fetch, now);
}

/** Asks for the latest release now, whatever the cache says, and caches the answer. */
export function refreshLatest(
	home: string,
	fetch: LatestFetch,
	now = Date.now(),
): string | null {
	const latest = fetch();
	mkdirSync(home, { recursive: true });
	writeFileSync(
		join(home, "update-check.json"),
		JSON.stringify({ checked_at: now, latest }),
	);
	return latest;
}

/** The version in the URL github.com/<repo>/releases/latest redirects to; null when it is not a release tag. */
export function tagFromLatestUrl(url: string): string | null {
	const m = url.trim().match(/\/releases\/tag\/v?(\d+\.\d+\.\d+)$/);
	return m?.[1] ?? null;
}

/** Public download URL of a release asset: the repo is public, no account needed. */
export function assetUrl(tag: string, name: string): string {
	return `https://github.com/${REPO}/releases/download/${tag}/${name}`;
}

/** Latest release on GitHub, from where /releases/latest redirects (no API, no rate limit); null when it cannot tell. */
export function githubLatest(): string | null {
	try {
		const proc = Bun.spawnSync(
			[
				"curl",
				"-sI",
				"-o",
				"/dev/null",
				"--max-time",
				"3",
				"-w",
				"%{redirect_url}",
				`https://github.com/${REPO}/releases/latest`,
			],
			{ timeout: 4000, stderr: "ignore" },
		);
		return proc.exitCode === 0
			? tagFromLatestUrl(proc.stdout.toString())
			: null;
	} catch {
		return null;
	}
}

/**
 * Where the latest version comes from: FACTORY_LATEST_VERSION when set (tests),
 * none when FACTORY_UPDATE_CHECK=off, GitHub otherwise.
 */
export function latestSource(
	env: Record<string, string | undefined> = process.env,
): LatestFetch | null {
	if (env.FACTORY_UPDATE_CHECK === "off") return null;
	const forced = env.FACTORY_LATEST_VERSION;
	if (forced) return () => forced.replace(/^v/, "");
	return githubLatest;
}

/** The first-line notice, or null when nothing needs updating. */
export function updateNotice(info: {
	current: string;
	latest: string | null;
	skills: string[];
	/** Version of the desktop app factory installed, if any. */
	app?: string | null;
}): string | null {
	const parts: string[] = [];
	if (info.latest && compareVersions(info.latest, info.current) > 0) {
		parts.push(`factory ${info.latest} (installed: ${info.current})`);
	}
	if (info.latest && info.app && compareVersions(info.latest, info.app) > 0) {
		parts.push(`AI Factory app ${info.latest} (installed: ${info.app})`);
	}
	if (info.skills.length > 0) parts.push(`skills ${info.skills.join(", ")}`);
	if (parts.length === 0) return null;
	return `> **Update available:** ${parts.join(", ")}. Run \`factory update\`.`;
}
