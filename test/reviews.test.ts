import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { presetFile, resolvePreset } from "../src/preset";
import { parseReviews, ReviewsError, readVerdict } from "../src/reviews";
import { tmp, writeTree } from "./helpers";

describe("parseReviews", () => {
	test("lit les reviews script et agent", () => {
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
		["autre: 1\n", /doit contenir reviews/],
		["reviews:\n  - script: x\n", /reviews\[0\]\.id est obligatoire/],
		["reviews:\n  - id: a\n", /review a : script ou agent est obligatoire/],
		[
			"reviews:\n  - id: a\n    script: x\n    agent: y\n",
			/review a : script ou agent, pas les deux/,
		],
		[
			"reviews:\n  - id: a\n    agent: claude-code\n",
			/review a : command est obligatoire/,
		],
		[
			"reviews:\n  - id: a\n    script: x\n  - id: a\n    script: y\n",
			/id en double : a/,
		],
	])("erreur lisible pour %p", (text, message) => {
		expect(() => parseReviews(text, "r.yaml")).toThrow(ReviewsError);
		expect(() => parseReviews(text, "r.yaml")).toThrow(message);
	});

	test("le fichier par défaut est valide", async () => {
		const preset = resolvePreset(null, "/p", tmp());
		const reviews = parseReviews(
			await Bun.file(preset.reviews).text(),
			preset.reviews,
		);
		expect(reviews.map((r) => [r.id, r.kind])).toEqual([
			["tests-complets", "script"],
			["code-review", "agent"],
		]);
	});
});

describe("readVerdict", () => {
	test("lit le verdict dans l'en-tête du rapport", () => {
		const dir = tmp();
		writeTree(dir, {
			"ok.md": "---\nverdict: pass\n---\nRien à signaler.\n",
			"ko.md": "---\nverdict: fail\n---\n2 problèmes.\n",
			"bad.md": "---\nverdict: peut-être\n---\n",
			"none.md": "Pas d'en-tête\n",
		});
		expect(readVerdict(join(dir, "ok.md"))).toBe("pass");
		expect(readVerdict(join(dir, "ko.md"))).toBe("fail");
		expect(() => readVerdict(join(dir, "bad.md"))).toThrow(
			/verdict vaut pass ou fail/,
		);
		expect(() => readVerdict(join(dir, "none.md"))).toThrow(
			/verdict vaut pass ou fail/,
		);
	});
});

describe("presetFile", () => {
	test("prend le fichier du preset, sinon celui du preset par défaut", () => {
		const root = tmp();
		writeTree(root, { "p/autres.yaml": "reviews: []\n" });
		const preset = resolvePreset("./p", root, tmp());
		expect(presetFile(preset, "autres.yaml")).toBe(join(root, "p/autres.yaml"));
		expect(presetFile(preset, "reviews.yaml")).toBe(preset.reviews);
	});
});
