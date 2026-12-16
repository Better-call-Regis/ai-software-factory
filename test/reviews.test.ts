import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { presetFile, resolvePreset } from "../src/preset";
import { parseReviews, ReviewsError, readVerdict } from "../src/reviews";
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
		["reviews:\n  - id: a\n", /review a: script or agent is required/],
		[
			"reviews:\n  - id: a\n    script: x\n    agent: y\n",
			/review a: script or agent, not both/,
		],
		[
			"reviews:\n  - id: a\n    agent: claude-code\n",
			/review a: command is required/,
		],
		[
			"reviews:\n  - id: a\n    script: x\n  - id: a\n    script: y\n",
			/duplicate id: a/,
		],
	])("readable error for %p", (text, message) => {
		expect(() => parseReviews(text, "r.yaml")).toThrow(ReviewsError);
		expect(() => parseReviews(text, "r.yaml")).toThrow(message);
	});

	test("the default file is valid", async () => {
		const preset = resolvePreset(null, "/p", tmp());
		const reviews = parseReviews(
			await Bun.file(preset.reviews).text(),
			preset.reviews,
		);
		expect(reviews.map((r) => [r.id, r.kind])).toEqual([
			["full-tests", "script"],
			["code-review", "agent"],
		]);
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

describe("presetFile", () => {
	test("takes the preset's file, otherwise the default preset's", () => {
		const root = tmp();
		writeTree(root, { "p/autres.yaml": "reviews: []\n" });
		const preset = resolvePreset("./p", root, tmp());
		expect(presetFile(preset, "autres.yaml")).toBe(join(root, "p/autres.yaml"));
		expect(presetFile(preset, "reviews.yaml")).toBe(preset.reviews);
	});
});
