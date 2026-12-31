import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	cachedMarketplaceEntries,
	marketplaceList,
} from "../src/marketplace-cache";
import { tmp, writeTree } from "./helpers";

const ANSWER = (name: string) =>
	JSON.stringify({
		items: [
			{
				name,
				full_name: `a/${name}`,
				html_url: `https://github.com/a/${name}`,
				clone_url: `https://github.com/a/${name}.git`,
				description: "",
				stargazers_count: 1,
				pushed_at: "2026-12-01T00:00:00Z",
				archived: false,
			},
		],
	});

/** A PATH whose curl counts its calls and answers what `answer` holds; "fail" fails. */
function counting() {
	const dir = tmp();
	const answer = join(dir, "answer");
	const calls = join(dir, "calls");
	writeFileSync(answer, ANSWER("factory-workflow-web"));
	writeFileSync(calls, "");
	writeTree(dir, {
		curl: `#!/bin/sh\necho x >> "${calls}"\nif [ "$(cat "${answer}")" = fail ]; then echo "curl: (6) Could not resolve host" >&2; exit 6; fi\ncat "${answer}"\n`,
	});
	chmodSync(join(dir, "curl"), 0o755);
	return {
		// The fake curl needs cat; the failures it fakes never call gh.
		env: { PATH: `${dir}:/usr/bin:/bin` },
		count: () => readFileSync(calls, "utf8").split("\n").filter(Boolean).length,
		answer: (text: string) => writeFileSync(answer, text),
	};
}

const at = (iso: string) => new Date(iso);

// Spec: AC-18 (cached in <FACTORY_HOME>/cache/ for one hour, Refresh fetches again),
// AC-19 (on failure: the error, the last cached list and its date).
describe("marketplaceList", () => {
	test("fetches once, then answers from the cache within the hour", () => {
		const home = tmp();
		const gh = counting();
		const first = marketplaceList(home, gh.env, {
			now: at("2026-12-29T10:00:00Z"),
		});
		expect(first.entries.map((e) => e.title)).toEqual(["web"]);
		expect(first.fetched_at).toBe("2026-12-29T10:00:00.000Z");
		expect(first.error).toBeNull();
		expect(first.partial).toBe(false);
		const second = marketplaceList(home, gh.env, {
			now: at("2026-12-29T10:59:00Z"),
		});
		expect(second.entries).toEqual(first.entries);
		expect(gh.count()).toBe(1);
		const cached = JSON.parse(
			readFileSync(join(home, "cache/marketplace.json"), "utf8"),
		);
		expect(cached.fetched_at).toBe("2026-12-29T10:00:00.000Z");
	});

	test("fetches again after an hour", () => {
		const home = tmp();
		const gh = counting();
		marketplaceList(home, gh.env, { now: at("2026-12-29T10:00:00Z") });
		gh.answer(ANSWER("factory-workflow-api"));
		const later = marketplaceList(home, gh.env, {
			now: at("2026-12-29T11:01:00Z"),
		});
		expect(gh.count()).toBe(2);
		expect(later.entries.map((e) => e.title)).toEqual(["api"]);
	});

	test("Refresh fetches again within the hour", () => {
		const home = tmp();
		const gh = counting();
		marketplaceList(home, gh.env, { now: at("2026-12-29T10:00:00Z") });
		marketplaceList(home, gh.env, {
			now: at("2026-12-29T10:05:00Z"),
			force: true,
		});
		expect(gh.count()).toBe(2);
	});

	test("a failure gives the error with the last list and its date", () => {
		const home = tmp();
		const gh = counting();
		marketplaceList(home, gh.env, { now: at("2026-12-29T10:00:00Z") });
		gh.answer("fail");
		const failed = marketplaceList(home, gh.env, {
			now: at("2026-12-29T12:00:00Z"),
		});
		expect(failed.error).toContain("Could not resolve host");
		expect(failed.partial).toBe(false);
		expect(failed.entries.map((e) => e.title)).toEqual(["web"]);
		expect(failed.fetched_at).toBe("2026-12-29T10:00:00.000Z");
	});

	test("a failure without a cached list gives the error and nothing else", () => {
		const gh = counting();
		gh.answer("fail");
		expect(marketplaceList(tmp(), gh.env)).toEqual({
			entries: [],
			fetched_at: null,
			partial: false,
			error: expect.stringContaining("Could not resolve host"),
		});
	});
});

// Beyond the plan: a cache file that cannot be read is fetched again.
test("an unreadable cache file is fetched again", () => {
	const home = tmp();
	writeTree(home, { "cache/marketplace.json": "{not json" });
	const gh = counting();
	const list = marketplaceList(home, gh.env);
	expect(gh.count()).toBe(1);
	expect(list.entries.map((e) => e.title)).toEqual(["web"]);
});

// Review: the install and process routes never refetch a stale list (GitHub's search limit).
// Review: a failed later page keeps what was fetched.
describe("marketplaceList with a later page failing", () => {
	/** A PATH whose curl answers page 1 with `names` and fails every later page. */
	function failingPage2(names: string[]) {
		const dir = tmp();
		writeTree(dir, {
			"page1.json": JSON.stringify({
				items: names.map((name, i) => ({
					name,
					full_name: `a/${name}`,
					clone_url: `https://github.com/a/${name}.git`,
					stargazers_count: i,
				})),
			}),
			curl: `#!/bin/sh\necho x >> "${join(dir, "calls")}"\ncase "$*" in *"&page=1"*) cat "${join(dir, "page1.json")}";; *) echo "curl: (6) Could not resolve host" >&2; exit 6;; esac\n`,
		});
		chmodSync(join(dir, "curl"), 0o755);
		return {
			env: { PATH: `${dir}:/usr/bin:/bin` },
			count: () =>
				existsSync(join(dir, "calls"))
					? readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean)
							.length
					: 0,
		};
	}
	const hundred = Array.from(
		{ length: 100 },
		(_, i) => `factory-workflow-w${i}`,
	);

	// Review round 3: the partial list is cached, marked partial, so the routes acting
	// on one repo find its workflows; round 2 left it out of the cache.
	test("answers the pages fetched with the error, and caches them marked partial", () => {
		const home = tmp();
		const gh = failingPage2(hundred);
		const list = marketplaceList(home, gh.env, {
			now: at("2026-12-29T10:00:00Z"),
		});
		expect(list.entries).toHaveLength(100);
		expect(list.error).toMatch(/page 2/);
		expect(list.partial).toBe(true);
		expect(list.fetched_at).toBe("2026-12-29T10:00:00.000Z");
		const cache = JSON.parse(
			readFileSync(join(home, "cache", "marketplace.json"), "utf8"),
		);
		expect(cache.partial).toBe(true);
		expect(cache.entries).toHaveLength(100);
	});

	test("a partial cache is stale: the next load asks for the whole list again", () => {
		const home = tmp();
		const gh = failingPage2(hundred);
		marketplaceList(home, gh.env, { now: at("2026-12-29T10:00:00Z") });
		const calls = gh.count();
		const ok = counting();
		const next = marketplaceList(home, ok.env, {
			now: at("2026-12-29T10:05:00Z"),
		});
		expect(gh.count()).toBe(calls);
		expect(ok.count()).toBe(1);
		expect(next.partial).toBe(false);
		expect(next.entries.map((e) => e.title)).toEqual(["web"]);
		const cache = JSON.parse(
			readFileSync(join(home, "cache", "marketplace.json"), "utf8"),
		);
		expect(cache.partial).toBe(false);
	});

	test("a partial fetch keeps the older full list's workflows in the cache, and the routes find the new one", () => {
		const home = tmp();
		const ok = counting();
		marketplaceList(home, ok.env, { now: at("2026-12-29T09:00:00Z") });
		const gh = failingPage2(["factory-workflow-new", ...hundred.slice(1)]);
		const list = marketplaceList(home, gh.env, {
			now: at("2026-12-29T10:30:00Z"),
		});
		expect(list.partial).toBe(true);
		// Shown: what was fetched.
		expect(list.entries).toHaveLength(100);
		const repos = cachedMarketplaceEntries(home, gh.env).map((e) => e.repo);
		expect(repos).toContain("a/factory-workflow-new");
		expect(repos).toContain("a/factory-workflow-web");
	});

	test("a failure after a partial list answers the cached entries with the error", () => {
		const home = tmp();
		marketplaceList(home, failingPage2(hundred).env, {
			now: at("2026-12-29T10:00:00Z"),
		});
		const down = counting();
		down.answer("fail");
		const failed = marketplaceList(home, down.env, {
			now: at("2026-12-29T10:05:00Z"),
		});
		expect(failed.error).toContain("Could not resolve host");
		expect(failed.entries).toHaveLength(100);
		expect(failed.fetched_at).toBe("2026-12-29T10:00:00.000Z");
	});
});

describe("cachedMarketplaceEntries", () => {
	test("answers from the cache even when it is more than an hour old", () => {
		const home = tmp();
		const gh = counting();
		marketplaceList(home, gh.env, { now: at("2026-12-29T10:00:00Z") });
		gh.answer(ANSWER("factory-workflow-api"));
		const entries = cachedMarketplaceEntries(home, gh.env);
		expect(entries.map((e) => e.title)).toEqual(["web"]);
		expect(gh.count()).toBe(1);
	});

	test("fetches the list once when there is no cache yet", () => {
		const home = tmp();
		const gh = counting();
		expect(cachedMarketplaceEntries(home, gh.env).map((e) => e.title)).toEqual([
			"web",
		]);
		cachedMarketplaceEntries(home, gh.env);
		expect(gh.count()).toBe(1);
	});
});
