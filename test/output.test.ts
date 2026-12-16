import { expect, test } from "bun:test";
import { render, table } from "../src/output";

test("render écrit un en-tête YAML puis le Markdown", () => {
	expect(
		render(
			{ task: "feat/x", failed_reviews: "3/15", reports: null },
			"# Étape : build",
		),
	).toBe(
		"---\ntask: feat/x\nfailed_reviews: 3/15\nreports: null\n---\n# Étape : build\n",
	);
});

test("render met entre guillemets les valeurs qui l'exigent", () => {
	expect(render({ request: "export: PDF" }, "x")).toContain(
		'request: "export: PDF"',
	);
});

test("table écrit un tableau Markdown et échappe les barres verticales", () => {
	expect(table(["A", "B"], [["1", "a|b"]])).toBe(
		"| A | B |\n| --- | --- |\n| 1 | a\\|b |",
	);
});
