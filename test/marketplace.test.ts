import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	listMarketplace,
	marketplaceItem,
	marketplaceProcess,
	searchMarketplace,
} from "../src/marketplace";
import { initRepo, tmp, writeTree } from "./helpers";

const FOUND = JSON.stringify({
	items: [
		{
			name: "factory-workflow-web",
			full_name: "team/factory-workflow-web",
			clone_url: "https://github.com/team/factory-workflow-web.git",
		},
	],
});
const REPO = {
	repo: "team/factory-workflow-web",
	url: "https://github.com/team/factory-workflow-web.git",
};

/** A PATH with a fake curl, and a fake gh when given, each a shell script's body. */
function programs(curl: string, gh?: string) {
	const dir = tmp();
	const scripts: Record<string, string> = { curl: `#!/bin/sh\n${curl}\n` };
	if (gh !== undefined)
		scripts.gh = `#!/bin/sh\necho "$@" > "${dir}/gh-args"\n${gh}\n`;
	writeTree(dir, scripts);
	for (const name of Object.keys(scripts)) chmodSync(join(dir, name), 0o755);
	return { env: { PATH: dir }, ghArgs: join(dir, "gh-args") };
}
const fails = (code: number) =>
	`echo "curl: (56) The requested URL returned error: ${code}" >&2; exit 56`;

describe("searchMarketplace", () => {
	test("asks GitHub without an account first", () => {
		const { env, ghArgs } = programs(`echo '${FOUND}'`, "exit 1");
		expect(searchMarketplace("web", env)).toEqual([REPO]);
		expect(existsSync(ghArgs)).toBe(false);
	});

	test.each([403, 429])(
		"when GitHub limits anonymous searches (%p), asks again with gh",
		(code) => {
			const { env, ghArgs } = programs(fails(code), `echo '${FOUND}'`);
			expect(searchMarketplace("web", env)).toEqual([REPO]);
			const args = readFileSync(ghArgs, "utf8");
			expect(args).toStartWith(
				"api --hostname github.com search/repositories?",
			);
			expect(args).toContain("topic%3Asoftware-factory-workflow");
		},
	);

	test("without gh, or signed out of it, says to wait or sign in", () => {
		for (const gh of [undefined, "echo 'please run gh auth login' >&2; exit 4"])
			expect(() =>
				searchMarketplace("web", programs(fails(403), gh).env),
			).toThrow(
				/GitHub limits searches made without an account: run the same command again in a minute, or sign in with `gh auth login`/,
			);
	});

	test("another failure is reported as it is, without gh", () => {
		const { env, ghArgs } = programs(
			"echo 'curl: (6) Could not resolve host' >&2; exit 6",
			`echo '${FOUND}'`,
		);
		expect(() => searchMarketplace("web", env)).toThrow(
			/Could not resolve host/,
		);
		expect(existsSync(ghArgs)).toBe(false);
	});
});

const ITEMS = JSON.stringify({
	items: [
		{
			name: "factory-workflow-small",
			full_name: "a/factory-workflow-small",
			html_url: "https://github.com/a/factory-workflow-small",
			clone_url: "https://github.com/a/factory-workflow-small.git",
			description: null,
			stargazers_count: 2,
			pushed_at: "2026-11-01T00:00:00Z",
			archived: false,
		},
		{
			name: "factory-workflow-old",
			full_name: "a/factory-workflow-old",
			html_url: "https://github.com/a/factory-workflow-old",
			clone_url: "https://github.com/a/factory-workflow-old.git",
			description: "Old",
			stargazers_count: 50,
			pushed_at: "2025-01-01T00:00:00Z",
			archived: true,
		},
		{
			name: "factory-workflow-strict-review",
			full_name: "b/factory-workflow-strict-review",
			html_url: "https://github.com/b/factory-workflow-strict-review",
			clone_url: "https://github.com/b/factory-workflow-strict-review.git",
			description: "Extra reviews",
			stargazers_count: 12,
			pushed_at: "2026-12-10T08:00:00Z",
			archived: false,
		},
	],
});
const STRICT = {
	title: "strict-review",
	repo: "b/factory-workflow-strict-review",
	url: "https://github.com/b/factory-workflow-strict-review",
	clone_url: "https://github.com/b/factory-workflow-strict-review.git",
	description: "Extra reviews",
	stars: 12,
	updated: "2026-12-10T08:00:00Z",
};

// Spec: AC-17 (every marketplace workflow, most stars first), AC-18 (fetched like
// searchMarketplace: curl, then gh), AC-19 (GitHub's limit with the gh auth login advice).
describe("listMarketplace", () => {
	test("lists the topic's repos, most stars first, archived ones left out", () => {
		const { env, ghArgs } = programs(
			// The script's folder without dirname, which is not on the test's PATH.
			`echo "$@" > "\${0%/*}/curl-args"; echo '${ITEMS}'`,
		);
		const entries = listMarketplace(env);
		expect(entries.map((e) => e.repo)).toEqual([
			"b/factory-workflow-strict-review",
			"a/factory-workflow-small",
		]);
		expect(entries[0]).toEqual(STRICT);
		expect(entries[1]?.description).toBe("");
		expect(existsSync(ghArgs)).toBe(false);
		const args = readFileSync(join(env.PATH, "curl-args"), "utf8");
		expect(args).toContain(
			"search/repositories?q=topic%3Asoftware-factory-workflow",
		);
		expect(args).not.toContain("in%3Aname");
	});

	test("reads FACTORY_MARKETPLACE_URL in place of GitHub", () => {
		const dir = tmp();
		writeTree(dir, { "search.json": ITEMS });
		const entries = listMarketplace({
			PATH: process.env.PATH,
			FACTORY_MARKETPLACE_URL: `file://${join(dir, "search.json")}`,
		});
		expect(entries).toHaveLength(2);
	});

	test("when GitHub limits anonymous searches, asks again with gh", () => {
		const { env, ghArgs } = programs(fails(403), `echo '${ITEMS}'`);
		expect(listMarketplace(env)[0]).toEqual(STRICT);
		expect(readFileSync(ghArgs, "utf8")).toContain(
			"search/repositories?q=topic%3Asoftware-factory-workflow",
		);
	});

	test("a later page that fails keeps the pages already fetched and reports the failure", () => {
		const full = JSON.stringify({
			items: Array.from({ length: 100 }, (_, i) => ({
				name: `factory-workflow-w${i}`,
				full_name: `a/factory-workflow-w${i}`,
				stargazers_count: i,
			})),
		});
		const { env } = programs(
			`case "$*" in *"&page=1"*) echo '${full}';; *) ${fails(429)};; esac`,
		);
		const errors: string[] = [];
		const entries = listMarketplace(env, (message) => errors.push(message));
		expect(entries).toHaveLength(100);
		expect(entries[0]?.repo).toBe("a/factory-workflow-w99");
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/page 2/);
		expect(errors[0]).toMatch(/gh auth login/);
	});

	test("the first page that fails still throws", () => {
		expect(() => listMarketplace(programs(fails(429)).env, () => {})).toThrow(
			/gh auth login/,
		);
	});

	test("limited and without gh: says to sign in with gh auth login", () => {
		expect(() => listMarketplace(programs(fails(429)).env)).toThrow(
			/gh auth login/,
		);
	});
});

// Spec: AC-17 and constraint "the marketplace list search is shared with site/lib/marketplace.ts".
describe("marketplaceItem", () => {
	test("maps a GitHub search item, the same for the CLI and the website", () => {
		const item = JSON.parse(ITEMS).items[2];
		expect(marketplaceItem(item)).toEqual(STRICT);
	});

	test("an archived repo is not a marketplace workflow", () => {
		const item = JSON.parse(ITEMS).items[1];
		expect(marketplaceItem(item)).toBeNull();
	});
});

// Spec: AC-20 (a marketplace workflow's steps, from its process.yaml read on demand).
describe("marketplaceProcess", () => {
	const entry = (clone_url: string) => ({ ...STRICT, clone_url });

	test("reads the process.yaml of the repo", () => {
		const repo = initRepo(join(tmp(), "factory-workflow-strict-review"), {
			"process.yaml": "steps:\n  - id: draw\n    agent: spec\n",
		});
		const process = marketplaceProcess(entry(`file://${repo}`));
		expect(process.steps.map((s) => s.id)).toEqual(["draw"]);
	});

	test("a repo without process.yaml: a readable error naming the repo", () => {
		const repo = initRepo(join(tmp(), "factory-workflow-strict-review"));
		expect(() => marketplaceProcess(entry(`file://${repo}`))).toThrow(
			/b\/factory-workflow-strict-review.*process\.yaml/,
		);
	});

	test("an invalid process.yaml: the error names the file", () => {
		const repo = initRepo(join(tmp(), "factory-workflow-strict-review"), {
			"process.yaml": "steps: []\n",
		});
		expect(() => marketplaceProcess(entry(`file://${repo}`))).toThrow(
			/process\.yaml: the process must have at least one step/,
		);
	});

	// Review: reading a process is not a search.
	test("when GitHub limits anonymous requests, the error does not talk about searches", () => {
		const read = () =>
			marketplaceProcess(
				entry("https://github.com/b/factory-workflow-strict-review.git"),
				programs(fails(403)).env,
			);
		expect(read).toThrow(/GitHub limits requests made without an account/);
		expect(read).not.toThrow(/searches/);
	});
});
