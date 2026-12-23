import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { searchMarketplace } from "../src/marketplace";
import { tmp, writeTree } from "./helpers";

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
