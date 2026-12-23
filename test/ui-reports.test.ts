import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { taskDetail, taskReport } from "../src/ui/data";
import { createHandler } from "../src/ui/server";
import { documentView, sessionView } from "../src/ui/view";
import { j3 } from "./fixture-j3";
import { tmp, writeTree } from "./helpers";

const FULL = (lines: number) =>
	`# Report: reviews\n\n## tests\n\nCommand: \`sh tests.sh\`\nExit code: 1\n\n\`\`\`\n${Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join("\n")}\n\`\`\`\n`;

/** Task at the reviews step, with a finished round and one reviewer done. */
function reviewed(ats = ["2026-01-01T10:00:00.000Z"], lines = 3) {
	const j = j3();
	writeTree(j.reports, {
		"01-reviews.md": FULL(lines),
		"review-code-review.md": "---\nverdict: fail\n---\nDuplicates <kept>.\n",
		"notes.txt": "private",
	});
	j.moveTo("reviews", {
		history: ats.map((at) => ({
			at,
			step: "reviews",
			outcome: "fail",
			detail: join(j.reports, "01-reviews.md"),
		})),
	});
	const detail = () => {
		const d = taskDetail(j.home, "demo", "feat/x");
		if (!d) throw new Error("missing detail");
		return d;
	};
	const show = (tab: string | null, step: string | null = null) =>
		sessionView(detail(), { tab, step }, []);
	return { ...j, detail, show };
}

describe("review reports in the dashboard", () => {
	test("a finished round opens its report, from the step and from the history", () => {
		const { show, moveTo } = reviewed();
		expect(show("History")).toMatch(
			/<b>reviews<\/b> fail: <button[^>]*data-doc="report:01-reviews.md"/,
		);
		moveTo("build");
		expect(show(null, "reviews")).toContain('data-doc="report:01-reviews.md"');
	});

	test("a reviewer that wrote its report opens it before the round ends", () => {
		const { show } = reviewed();
		expect(show(null)).toContain('data-doc="report:review-code-review.md"');
	});

	test("a reviewer still at work and a log of a failed run open nothing", () => {
		const { home, moveTo } = j3();
		moveTo("reviews", {
			history: [
				{
					at: "2026-01-01T10:00:00.000Z",
					step: "reviews",
					outcome: "run-failed",
					detail: "/tmp/04-reviews.jsonl",
				},
			],
		});
		const d = taskDetail(home, "demo", "feat/x");
		if (!d) throw new Error("missing detail");
		const history = sessionView(d, { tab: "History", step: null }, []);
		expect(history).toContain("/tmp/04-reviews.jsonl");
		for (const html of [history, sessionView(d, { tab: null, step: null }, [])])
			expect(html).not.toContain('data-doc="report:');
	});

	test("the popup shows the report read from the server", () => {
		const { home, detail, reports } = reviewed();
		const name = "review-code-review.md";
		const report = taskReport(home, "demo", "feat/x", name);
		expect(report?.path).toBe(join(reports, name));
		const html = documentView(detail(), `report:${name}`, report);
		expect(html).toContain("Duplicates &lt;kept&gt;.");
		expect(html).toContain(join(reports, name));
		expect(documentView(detail(), `report:${name}`)).toBe("");
		// the report of another click
		expect(documentView(detail(), "report:01-reviews.md", report)).toBe("");
	});

	test("a long script output keeps its end", () => {
		const { home } = reviewed(undefined, 5000);
		const content = taskReport(
			home,
			"demo",
			"feat/x",
			"01-reviews.md",
		)?.content;
		expect(content).toContain("of 5000 lines)");
		expect(content).toContain("line 5000");
		expect(content).not.toContain("line 100\n");
	});

	test("the server gives the task's reports and nothing else", async () => {
		const { home } = reviewed();
		const handle = createHandler({
			home,
			claudeDir: tmp(),
			port: 4317,
			version: "0.1.2",
			latest: async () => null,
			apps: [],
			open: async () => {},
		} as unknown as Parameters<typeof createHandler>[0]);
		const get = (name: string, branch = "feat/x") =>
			handle(
				new Request(
					`http://127.0.0.1:4317/api/report?project=demo&branch=${encodeURIComponent(branch)}&name=${encodeURIComponent(name)}`,
				),
			);
		const ok = await get("01-reviews.md");
		expect(ok.status).toBe(200);
		expect((await ok.json()).content).toContain("line 3");
		for (const name of ["notes.txt", "../x/01-reviews.md", "", "09-no.md"])
			expect((await get(name)).status).toBe(404);
		expect((await get("01-reviews.md", "nope")).status).toBe(404);
	});
});

describe("times in the history", () => {
	const DAY = /\d{1,2}[^<]*,? \d{1,2}:\d{2}/;
	const times = (html: string) =>
		[...html.matchAll(/<\/span><span>([^<]*\d:\d\d[^<]*)<\/span><\/div>/g)].map(
			(m) => m[1] ?? "",
		);

	test("on one day, only the time", () => {
		const { show } = reviewed([
			"2026-01-05T12:00:00.000Z",
			"2026-01-05T12:05:00.000Z",
		]);
		const found = times(show("History"));
		expect(found.length).toBe(2);
		for (const t of found) expect(t).not.toMatch(DAY);
	});

	test("over several days, each time comes with its date", () => {
		const { show } = reviewed([
			"2026-01-05T12:00:00.000Z",
			"2026-01-08T12:05:00.000Z",
			"2026-01-08T12:10:00.000Z",
		]);
		const found = times(show("History"));
		expect(found.length).toBe(3);
		for (const t of found) expect(t).toMatch(DAY);
		expect(found[0]).toContain("8");
		expect(found[2]).toContain("5");
	});
});
