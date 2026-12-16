import { expect, test } from "bun:test";
import { render, table } from "../src/output";

test("render writes a YAML header, then the Markdown", () => {
	expect(
		render(
			{ task: "feat/x", failed_reviews: "3/15", reports: null },
			"# Step: build",
		),
	).toBe(
		"---\ntask: feat/x\nfailed_reviews: 3/15\nreports: null\n---\n# Step: build\n",
	);
});

test("render quotes the values that need it", () => {
	expect(render({ request: "export: PDF" }, "x")).toContain(
		'request: "export: PDF"',
	);
});

test("table writes a Markdown table and escapes pipes", () => {
	expect(table(["A", "B"], [["1", "a|b"]])).toBe(
		"| A | B |\n| --- | --- |\n| 1 | a\\|b |",
	);
});
