import { describe, expect, test } from "bun:test";
import { findWorkflows, readmeExcerpt } from "../site/lib/marketplace";
import { marketplaceItem, workflowTitle } from "../src/marketplace";

const PROCESS = `steps:
  - id: build
    agent: builder
  - id: control
    script: check.sh
    on_fail: build
  - id: human-test
    human: feedback
    goto: [build]
`;

interface FakeRepo {
	full_name: string;
	description?: string | null;
	stargazers_count?: number;
	pushed_at?: string;
	archived?: boolean;
	process?: string;
	readme?: string;
	files?: string[];
	/** The search item has no `name`, only its full_name. */
	noName?: boolean;
}

/** A fake GitHub API, answering only the calls findWorkflows makes. */
function fakeGitHub(repos: FakeRepo[]) {
	const calls: { url: string; auth: string | null }[] = [];
	const fetcher = async (url: string, init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		calls.push({ url, auth: headers.get("authorization") });
		const u = new URL(url);
		if (u.pathname === "/search/repositories") {
			return Response.json({
				items: repos.map((r) => ({
					full_name: r.full_name,
					...(r.noName ? {} : { name: r.full_name.split("/")[1] }),
					html_url: `https://github.com/${r.full_name}`,
					clone_url: `https://github.com/${r.full_name}.git`,
					description: r.description ?? null,
					stargazers_count: r.stargazers_count ?? 0,
					pushed_at: r.pushed_at ?? "2026-12-01T00:00:00Z",
					archived: r.archived ?? false,
				})),
			});
		}
		const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/(.*)$/);
		const repo = repos.find((r) => r.full_name === m?.[1]);
		if (!m || !repo) return new Response("not found", { status: 404 });
		if (m[2] === "contents/process.yaml") {
			return repo.process === undefined
				? new Response("not found", { status: 404 })
				: new Response(repo.process);
		}
		if (m[2] === "readme") {
			return repo.readme === undefined
				? new Response("not found", { status: 404 })
				: new Response(repo.readme);
		}
		if (m[2] === "contents/") {
			return Response.json(
				(repo.files ?? ["process.yaml"]).map((f) => ({
					name: f.replace(/\/$/, ""),
					type: f.endsWith("/") ? "dir" : "file",
				})),
			);
		}
		return new Response("not found", { status: 404 });
	};
	return { fetcher, calls };
}

describe("workflowTitle", () => {
	test("drops the factory prefixes of the repo name", () => {
		expect(workflowTitle("factory-workflow-strict-review")).toBe(
			"strict-review",
		);
		expect(workflowTitle("factory-ship-small")).toBe("ship-small");
		expect(workflowTitle("design-first")).toBe("design-first");
		expect(workflowTitle("factory-workflow")).toBe("factory-workflow");
	});
});

describe("readmeExcerpt", () => {
	test("is the first paragraph of text, without Markdown", () => {
		const md = `# strict-review

![badge](https://x/y.svg)

Adds a **security** review and an [accessibility](https://a11y) check
before the \`human-test\` step.

## Add it
`;
		expect(readmeExcerpt(md)).toBe(
			"Adds a security review and an accessibility check before the human-test step.",
		);
	});

	test("is cut at 300 characters", () => {
		const excerpt = readmeExcerpt("word ".repeat(200));
		expect(excerpt.length).toBeLessThanOrEqual(300);
		expect(excerpt.endsWith("…")).toBe(true);
	});

	test("is empty when the README has no paragraph", () => {
		expect(readmeExcerpt("# Title\n\n```\ncode\n```\n")).toBe("");
	});
});

describe("findWorkflows", () => {
	test("lists the repos with the topic and a process.yaml factory reads", async () => {
		const gh = fakeGitHub([
			{
				full_name: "team-a/factory-workflow-strict-review",
				description: "Extra reviews",
				stargazers_count: 12,
				pushed_at: "2026-12-10T08:00:00Z",
				process: PROCESS,
				readme: "# x\n\nTwo more reviews.\n",
				files: ["process.yaml", "reviews.yaml", "agents/", "README.md"],
			},
		]);
		const { entries, skipped } = await findWorkflows(gh.fetcher, "tok");
		expect(skipped).toEqual([]);
		expect(entries).toHaveLength(1);
		const e = entries[0];
		expect(e?.title).toBe("strict-review");
		expect(e?.repo).toBe("team-a/factory-workflow-strict-review");
		expect(e?.url).toBe(
			"https://github.com/team-a/factory-workflow-strict-review",
		);
		expect(e?.description).toBe("Extra reviews");
		expect(e?.stars).toBe(12);
		expect(e?.updated).toBe("2026-12-10T08:00:00Z");
		expect(e?.steps).toBe(3);
		expect(e?.graph).toContain("│ control");
		expect(e?.graph).toContain("on fail → build");
		expect(e?.files).toEqual(["process.yaml", "reviews.yaml", "agents/"]);
		expect(e?.readme).toBe("Two more reviews.");
		expect(e?.command).toBe("factory workflow strict-review");
		const search = new URL(gh.calls[0]?.url ?? "");
		expect(search.searchParams.get("q")).toBe(
			"topic:software-factory-workflow",
		);
		expect(gh.calls.every((c) => c.auth === "Bearer tok")).toBe(true);
	});

	test("gives the git URL when two repos share a name", async () => {
		const gh = fakeGitHub([
			{ full_name: "a/factory-workflow-web", process: PROCESS },
			{ full_name: "b/factory-workflow-web", process: PROCESS },
		]);
		const { entries } = await findWorkflows(gh.fetcher);
		expect(entries.map((e) => e.command)).toEqual([
			"factory workflow https://github.com/a/factory-workflow-web.git",
			"factory workflow https://github.com/b/factory-workflow-web.git",
		]);
	});

	test("skips archived repos, and repos without a readable process.yaml", async () => {
		const gh = fakeGitHub([
			{ full_name: "a/old", archived: true, process: PROCESS },
			{ full_name: "a/none" },
			{ full_name: "a/broken", process: "steps: nope\n" },
			{ full_name: "a/good", process: PROCESS },
		]);
		const { entries, skipped } = await findWorkflows(gh.fetcher);
		expect(entries.map((e) => e.repo)).toEqual(["a/good"]);
		expect(skipped.map((s) => s.repo)).toEqual(["a/old", "a/none", "a/broken"]);
		expect(skipped[1]?.reason).toContain("no process.yaml");
		expect(gh.calls.every((c) => c.auth === null)).toBe(true);
	});

	// Review fix: the reason says why the item was skipped.
	test("an item without a repo name is skipped as such, not as archived", async () => {
		const gh = fakeGitHub([
			{ full_name: "", process: PROCESS },
			{ full_name: "a/old", archived: true, process: PROCESS },
		]);
		const { skipped } = await findWorkflows(gh.fetcher);
		expect(skipped.map((s) => s.reason)).toEqual(["no repo name", "archived"]);
	});

	// Review: an item without `name` is listed (marketplaceItem takes it from full_name), command included.
	test("an item without a name gets its command from its full_name", async () => {
		const gh = fakeGitHub([
			{ full_name: "a/factory-workflow-web", noName: true, process: PROCESS },
			{ full_name: "b/factory-workflow-api", process: PROCESS },
			{ full_name: "c/factory-workflow-api", noName: true, process: PROCESS },
		]);
		const { entries, skipped } = await findWorkflows(gh.fetcher);
		expect(skipped).toEqual([]);
		expect(entries.map((e) => e.command)).toEqual([
			"factory workflow web",
			"factory workflow https://github.com/b/factory-workflow-api.git",
			"factory workflow https://github.com/c/factory-workflow-api.git",
		]);
	});

	test("falls back to the description when the README has no text", async () => {
		const gh = fakeGitHub([
			{ full_name: "a/b", description: "Short one", process: PROCESS },
		]);
		const { entries } = await findWorkflows(gh.fetcher);
		expect(entries[0]?.readme).toBe("Short one");
	});

	test("fails when the search itself fails", async () => {
		const fetcher = async () => new Response("rate limited", { status: 403 });
		expect(findWorkflows(fetcher)).rejects.toThrow(/GitHub search failed: 403/);
	});
});

// Spec: constraint "the marketplace list search is shared with site/lib/marketplace.ts".
describe("shared marketplace mapper", () => {
	test("the website's entry fields are those of marketplaceItem", async () => {
		const gh = fakeGitHub([
			{
				full_name: "team-a/factory-workflow-strict-review",
				description: null,
				stargazers_count: 3,
				pushed_at: "2026-12-10T08:00:00Z",
				process: PROCESS,
			},
		]);
		const { entries } = await findWorkflows(gh.fetcher);
		const mapped = marketplaceItem({
			full_name: "team-a/factory-workflow-strict-review",
			name: "factory-workflow-strict-review",
			html_url: "https://github.com/team-a/factory-workflow-strict-review",
			clone_url: "https://github.com/team-a/factory-workflow-strict-review.git",
			description: null,
			stargazers_count: 3,
			pushed_at: "2026-12-10T08:00:00Z",
			archived: false,
		});
		const site = entries[0];
		if (!site) throw new Error("no entry");
		expect(mapped).toEqual({
			title: site.title,
			repo: site.repo,
			url: site.url,
			clone_url: "https://github.com/team-a/factory-workflow-strict-review.git",
			description: site.description,
			stars: site.stars,
			updated: site.updated,
		});
	});
});
