import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	parseReviews,
	ReviewsError,
	readVerdict,
	reviewCommand,
	reviewRound,
} from "../src/reviews";
import type { HistoryEntry } from "../src/state";
import { resolveWorkflow, workflowFile } from "../src/workflow";
import { tmp, writeTree } from "./helpers";

describe("parseReviews", () => {
	test("reads script and agent reviews", () => {
		const text =
			"reviews:\n  - id: tests\n    script: sh t.sh\n  - id: code-review\n    agent: claude-code\n    command: /code-review high\n";
		expect(parseReviews(text, "r.yaml")).toEqual([
			{ id: "tests", kind: "script", run: "sh t.sh" },
			{
				id: "code-review",
				kind: "agent",
				agent: "claude-code",
				run: "/code-review high",
			},
		]);
	});

	test.each([
		["other: 1\n", /must contain reviews/],
		["reviews:\n  - script: x\n", /reviews\[0\]\.id is required/],
		["reviews:\n  - id: a\n", /review a: script or command is required/],
		[
			"reviews:\n  - id: a\n    script: x\n    agent: y\n",
			/review a: a script review takes no agent or command/,
		],
		[
			"reviews:\n  - id: a\n    script: x\n    command: y\n",
			/review a: a script review takes no agent or command/,
		],
		[
			"reviews:\n  - id: a\n    agent: 3\n    command: y\n",
			/review a: agent must be a string/,
		],
		[
			"reviews:\n  - id: a\n    agent: claude-code\n",
			/review a: command is required/,
		],
		[
			"reviews:\n  - id: a\n    script: x\n  - id: a\n    script: y\n",
			/duplicate id: a/,
		],
		[
			"reviews:\n  - id: a\n    agent: c\n    command: /r {level}\n",
			/review a: the command uses \{level\}, so levels is required/,
		],
		[
			"reviews:\n  - id: a\n    agent: c\n    command: /r high\n    levels: [high]\n",
			/review a: levels is set, so the command must use \{level\}/,
		],
		[
			"reviews:\n  - id: a\n    agent: c\n    command: /r {level}\n    levels: []\n",
			/review a: levels must be a non-empty list of strings/,
		],
		[
			"reviews:\n  - id: a\n    agent: c\n    command: /r {level}\n    levels: high\n",
			/review a: levels must be a non-empty list of strings/,
		],
		[
			"reviews:\n  - id: a\n    script: x\n    levels: [high]\n",
			/review a: levels is only for an agent review/,
		],
	])("readable error for %p", (text, message) => {
		expect(() => parseReviews(text, "r.yaml")).toThrow(ReviewsError);
		expect(() => parseReviews(text, "r.yaml")).toThrow(message);
	});

	test("an agent review may leave out its agent: it then runs with the project's coding agent", () => {
		const text = "reviews:\n  - id: check\n    command: Check the docs\n";
		expect(parseReviews(text, "r.yaml")).toEqual([
			{ id: "check", kind: "agent", agent: null, run: "Check the docs" },
		]);
	});

	test("reads the levels of an agent review", () => {
		const text =
			"reviews:\n  - id: cr\n    agent: claude-code\n    command: /code-review {level}\n    levels: [high, medium, low]\n";
		expect(parseReviews(text, "r.yaml")).toEqual([
			{
				id: "cr",
				kind: "agent",
				agent: "claude-code",
				run: "/code-review {level}",
				levels: ["high", "medium", "low"],
			},
		]);
	});

	test("the default file is valid", async () => {
		const workflow = resolveWorkflow(null, "/p", tmp());
		const reviews = parseReviews(
			await Bun.file(workflow.reviews).text(),
			workflow.reviews,
		);
		expect(reviews.map((r) => [r.id, r.kind])).toEqual([
			["full-tests", "script"],
			["code-review", "agent"],
		]);
		const code = reviews[1];
		expect(code && reviewCommand(code, 1)).toBe("/code-review high");
		expect(code && reviewCommand(code, 2)).toBe("/code-review medium");
		expect(code && reviewCommand(code, 3)).toBe("/code-review low");
		expect(code && reviewCommand(code, 9)).toBe("/code-review low");
	});
});

describe("reviewCommand", () => {
	const review = {
		id: "cr",
		kind: "agent" as const,
		agent: "claude-code",
		run: "/code-review {level}",
		levels: ["high", "medium", "low"],
	};

	test("takes one level per round, then stays at the last one", () => {
		expect([1, 2, 3, 4, 10].map((n) => reviewCommand(review, n))).toEqual([
			"/code-review high",
			"/code-review medium",
			"/code-review low",
			"/code-review low",
			"/code-review low",
		]);
	});

	test("a command without levels stays as written", () => {
		expect(
			reviewCommand(
				{ ...review, run: "/code-review high", levels: undefined },
				3,
			),
		).toBe("/code-review high");
	});
});

describe("reviewRound", () => {
	const at = "2026-12-17T10:00:00Z";
	const h = (step: string, outcome: string): HistoryEntry => ({
		at,
		step,
		outcome,
	});

	test("first round when the reviews never ran", () => {
		expect(reviewRound([h("build", "ok")], "reviews")).toBe(1);
	});

	test("counts the finished rounds of the step, failed or not", () => {
		const history = [
			h("build", "ok"),
			h("reviews", "fail"),
			h("build", "ok"),
			h("reviews", "fail"),
			h("build", "ok"),
		];
		expect(reviewRound(history, "reviews")).toBe(3);
	});

	test("starts again after the developer's feedback", () => {
		const history = [
			h("reviews", "fail"),
			h("reviews", "ok"),
			h("human-test", "feedback"),
			h("build", "ok"),
			h("reviews", "fail"),
		];
		expect(reviewRound(history, "reviews")).toBe(2);
	});
});

describe("readVerdict", () => {
	test("reads the verdict from the report header", () => {
		const dir = tmp();
		writeTree(dir, {
			"ok.md": "---\nverdict: pass\n---\nNothing to report.\n",
			"ko.md": "---\nverdict: fail\n---\n2 problems.\n",
			"bad.md": "---\nverdict: maybe\n---\n",
			"none.md": "No header\n",
		});
		expect(readVerdict(join(dir, "ok.md"))).toBe("pass");
		expect(readVerdict(join(dir, "ko.md"))).toBe("fail");
		expect(() => readVerdict(join(dir, "bad.md"))).toThrow(
			/verdict must be pass or fail/,
		);
		expect(() => readVerdict(join(dir, "none.md"))).toThrow(
			/verdict must be pass or fail/,
		);
	});
});

describe("workflowFile", () => {
	test("takes the workflow's file, otherwise the default workflow's", () => {
		const root = tmp();
		writeTree(root, { "p/autres.yaml": "reviews: []\n" });
		const workflow = resolveWorkflow("./p", root, tmp());
		expect(workflowFile(workflow, "autres.yaml")).toBe(
			join(root, "p/autres.yaml"),
		);
		expect(workflowFile(workflow, "reviews.yaml")).toBe(workflow.reviews);
	});
});
