import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type AppDeps, type UpdateDeps, update } from "../src/commands/update";
import { installedApp, recordApp } from "../src/desktop-app";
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
		app: null,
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
		expect(out).toContain(
			`in ${join(claude, "skills")} and ${join(claude, ".agents/skills")}`,
		);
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
		expect(out).toContain("could not reach GitHub");
		expect(out).not.toContain("GitHub CLI");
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

/** A fake desktop app install: a download that may lack the asset, and a place step that writes the file. */
function appSetup(options: { released?: boolean } = {}) {
	const home = tmp();
	const path = join(tmp(), "AI Factory.app");
	const calls = { download: [] as string[] };
	const app: AppDeps = {
		home,
		asset: "ai-factory-darwin-arm64.zip",
		path,
		download: (tag, name, dir) => {
			calls.download.push(`${tag} ${name}`);
			if (options.released === false) return null;
			const file = join(dir, name);
			writeFileSync(file, `app ${tag}`);
			return file;
		},
		place: (file, to) => writeFileSync(to, readFileSync(file)),
	};
	return { app, home, path, calls };
}

describe("factory update and the desktop app", () => {
	test("updates an installed app that is older than the latest release", () => {
		const { app, home, path, calls } = appSetup();
		writeFileSync(path, "app v0.1.0");
		recordApp(home, { version: "0.1.0", path });
		const { deps } = setup({ app });
		const out = update(deps);
		expect(calls.download).toEqual(["v0.2.0 ai-factory-darwin-arm64.zip"]);
		expect(readFileSync(path, "utf8")).toBe("app v0.2.0");
		expect(installedApp(home)).toEqual({ version: "0.2.0", path });
		expect(out).toContain("app: updated");
		expect(out).toContain("- Desktop app: 0.1.0 → 0.2.0");
	});

	test("updates the app even when the CLI is already up to date", () => {
		const { app, home, path } = appSetup();
		writeFileSync(path, "app v0.0.9");
		recordApp(home, { version: "0.0.9", path });
		const { deps } = setup({ app, latest: () => "0.1.0", current: "0.1.0" });
		const out = update(deps);
		expect(out).toContain("cli: up to date");
		expect(out).toContain("app: updated");
		expect(readFileSync(path, "utf8")).toBe("app v0.1.0");
	});

	test("leaves an up-to-date app alone", () => {
		const { app, home, path, calls } = appSetup();
		writeFileSync(path, "app");
		recordApp(home, { version: "0.2.0", path });
		const out = update(setup({ app }).deps);
		expect(calls.download).toEqual([]);
		expect(out).toContain("app: up to date");
	});

	test("does not install the app unless asked", () => {
		const { app, path, calls } = appSetup();
		const out = update(setup({ app }).deps);
		expect(calls.download).toEqual([]);
		expect(existsSync(path)).toBe(false);
		expect(out).toContain("app: not installed");
		expect(out).toContain("factory update --app");
	});

	test("update --app installs it", () => {
		const { app, home, path } = appSetup();
		const out = update(setup({ app }).deps, { app: true });
		expect(readFileSync(path, "utf8")).toBe("app v0.2.0");
		expect(installedApp(home)).toEqual({ version: "0.2.0", path });
		expect(out).toContain("app: installed");
		expect(out).toContain("- Desktop app: 0.2.0 installed");
	});

	test("says when the release does not have the app yet", () => {
		const { app, home, path } = appSetup({ released: false });
		const out = update(setup({ app }).deps, { app: true });
		expect(existsSync(path)).toBe(false);
		expect(installedApp(home)).toBeNull();
		expect(out).toContain("app: not released");
		expect(out).toContain(
			"ai-factory-darwin-arm64.zip is not in release v0.2.0 yet",
		);
	});

	test("update --app says when the platform has no app", () => {
		const out = update(setup().deps, { app: true });
		expect(out).toContain("app: unsupported");
	});
});
