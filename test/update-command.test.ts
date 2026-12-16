import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type UpdateDeps, update } from "../src/commands/update";
import { EMBEDDED_SKILLS } from "../src/embedded";
import { tmp } from "./helpers";

/** A fake install: the running binary in a bin folder, and a download that writes a new one. */
function setup(overrides: Partial<UpdateDeps> = {}) {
	const bin = join(tmp(), "bin");
	const execPath = join(bin, "factory");
	const claude = tmp();
	const calls = { download: [] as string[], run: [] as string[][] };
	const deps: UpdateDeps = {
		current: "0.1.0",
		latest: () => "0.2.0",
		compiled: true,
		execPath,
		claudeDir: claude,
		download: (tag, dir) => {
			calls.download.push(tag);
			const file = join(dir, "factory-new");
			writeFileSync(file, "new binary");
			return file;
		},
		run: (path, args) => {
			calls.run.push([path, ...args]);
			if (args[0] === "--version") return { code: 0, out: "0.2.0\n" };
			return { code: 0, out: "---\ntype: update\nskills: updated\n---\n" };
		},
		...overrides,
	};
	mkdirSync(bin, { recursive: true });
	writeFileSync(execPath, "old binary");
	return { deps, execPath, claude, calls };
}

describe("factory update", () => {
	test("replaces the binary with the latest release, then lets it update the skills", () => {
		const { deps, execPath, calls } = setup();
		const out = update(deps);
		expect(calls.download).toEqual(["v0.2.0"]);
		expect(readFileSync(execPath, "utf8")).toBe("new binary");
		expect(calls.run.at(-1)).toEqual([execPath, "update", "--skills"]);
		expect(out).toContain("cli: updated");
		expect(out).toContain("skills: updated");
		expect(out).toContain("- CLI: 0.1.0 → 0.2.0");
		expect(readdirSync(dirname(execPath))).toEqual(["factory"]);
	});

	test("keeps the old binary when the download is not the expected version", () => {
		const { deps, execPath } = setup({
			run: () => ({ code: 0, out: "0.1.5\n" }),
		});
		expect(() => update(deps)).toThrow(
			/the downloaded binary reports 0.1.5, expected 0.2.0/,
		);
		expect(readFileSync(execPath, "utf8")).toBe("old binary");
		expect(readdirSync(dirname(execPath))).toEqual(["factory"]);
	});

	test("with an up-to-date CLI, updates the skills only", () => {
		const { deps, claude, calls } = setup({ latest: () => "0.1.0" });
		const out = update(deps);
		expect(calls.download).toEqual([]);
		expect(out).toContain("cli: up to date");
		expect(out).toContain("skills: installed");
		for (const [rel, content] of Object.entries(EMBEDDED_SKILLS)) {
			expect(readFileSync(join(claude, "skills", rel), "utf8")).toBe(content);
		}
	});

	test("run from source, says to pull and updates the skills", () => {
		const { deps, calls } = setup({ compiled: false });
		const out = update(deps);
		expect(calls.download).toEqual([]);
		expect(out).toContain("cli: from source");
		expect(out).toContain("git pull");
		expect(out).toContain("skills: installed");
	});

	test("when the latest release is unknown, says why and updates the skills", () => {
		const { deps } = setup({ latest: () => null });
		const out = update(deps);
		expect(out).toContain("cli: unknown");
		expect(out).toContain("GitHub CLI");
		expect(out).toContain("skills: installed");
	});

	test("update --skills only installs the skills", () => {
		const { deps, claude, calls } = setup();
		const out = update(deps, { skillsOnly: true });
		expect(calls.download).toEqual([]);
		expect(out).toContain("skills: installed");
		expect(existsSync(join(claude, "skills/factory/SKILL.md"))).toBe(true);
	});
});
