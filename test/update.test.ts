import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installSkill } from "../src/skill";
import {
	assetUrl,
	compareVersions,
	latestSource,
	latestVersion,
	outdatedSkills,
	REPO,
	tagFromLatestUrl,
	updateNotice,
} from "../src/update";
import { tmp } from "./helpers";

describe("compareVersions", () => {
	test.each([
		["0.1.0", "0.1.0", 0],
		["0.2.0", "0.1.0", 1],
		["0.1.0", "0.1.1", -1],
		["v1.0.0", "0.9.9", 1],
		["0.10.0", "0.9.0", 1],
	])("%p against %p gives %p", (a, b, expected) => {
		expect(compareVersions(a, b)).toBe(expected);
	});
});

describe("outdatedSkills", () => {
	test("is empty when the skills were never installed", () => {
		expect(outdatedSkills(tmp())).toEqual([]);
	});

	test("is empty when every installed skill matches the CLI's", () => {
		const claude = tmp();
		installSkill(claude);
		expect(outdatedSkills(claude)).toEqual([]);
	});

	test("names the skills that changed or are missing", () => {
		const claude = tmp();
		installSkill(claude);
		writeFileSync(join(claude, "skills/factory/SKILL.md"), "old");
		rmSync(join(claude, "skills/factory-spec-format"), { recursive: true });
		expect(outdatedSkills(claude)).toEqual(["factory", "factory-spec-format"]);
	});

	test("names a skill once, and sees the ones Codex misses", () => {
		const claude = tmp();
		installSkill(claude);
		writeFileSync(join(claude, "skills/factory/SKILL.md"), "old");
		rmSync(join(claude, ".agents/skills/factory"), { recursive: true });
		expect(outdatedSkills(claude)).toEqual(["factory"]);
	});
});

describe("latestVersion", () => {
	const DAY = 24 * 60 * 60 * 1000;

	test("asks GitHub once, then reads the cache for a day", () => {
		const home = tmp();
		let calls = 0;
		const fetch = () => {
			calls++;
			return "0.2.0";
		};
		expect(latestVersion(home, fetch, 1000)).toBe("0.2.0");
		expect(latestVersion(home, fetch, 1000 + DAY - 1)).toBe("0.2.0");
		expect(calls).toBe(1);
		expect(latestVersion(home, fetch, 1000 + DAY)).toBe("0.2.0");
		expect(calls).toBe(2);
		expect(existsSync(join(home, "update-check.json"))).toBe(true);
	});

	test("caches a failed check too, so an offline machine is not slowed down", () => {
		const home = tmp();
		let calls = 0;
		const fetch = () => {
			calls++;
			return null;
		};
		expect(latestVersion(home, fetch, 0)).toBeNull();
		expect(latestVersion(home, fetch, 10)).toBeNull();
		expect(calls).toBe(1);
	});

	test("a failed check is asked again after an hour, not a day", () => {
		const home = tmp();
		let answer: string | null = null;
		const fetch = () => answer;
		expect(latestVersion(home, fetch, 0)).toBeNull();
		answer = "0.2.0";
		expect(latestVersion(home, fetch, 60 * 60 * 1000 - 1)).toBeNull();
		expect(latestVersion(home, fetch, 60 * 60 * 1000)).toBe("0.2.0");
	});

	test("ignores an unreadable cache", () => {
		const home = tmp();
		writeFileSync(join(home, "update-check.json"), "{oops");
		expect(latestVersion(home, () => "0.3.0", 0)).toBe("0.3.0");
		expect(
			JSON.parse(readFileSync(join(home, "update-check.json"), "utf8")).latest,
		).toBe("0.3.0");
	});
});

describe("GitHub release, without the GitHub CLI", () => {
	test("the repo is Better-call-Regis/ai-software-factory", () => {
		expect(REPO).toBe("Better-call-Regis/ai-software-factory");
	});
	test("reads the version from the page /releases/latest redirects to", () => {
		expect(
			tagFromLatestUrl(
				"https://github.com/Better-call-Regis/ai-software-factory/releases/tag/v0.1.16",
			),
		).toBe("0.1.16");
		expect(tagFromLatestUrl("https://github.com/x/y/releases")).toBeNull();
		expect(tagFromLatestUrl("")).toBeNull();
	});
	test("downloads an asset from its public URL", () => {
		expect(assetUrl("v0.1.16", "factory-darwin-arm64")).toBe(
			"https://github.com/Better-call-Regis/ai-software-factory/releases/download/v0.1.16/factory-darwin-arm64",
		);
	});
});

describe("latestSource", () => {
	test("FACTORY_LATEST_VERSION replaces the GitHub check", () => {
		expect(latestSource({ FACTORY_LATEST_VERSION: "v0.4.0" })?.()).toBe(
			"0.4.0",
		);
	});

	test("FACTORY_UPDATE_CHECK=off turns the check off", () => {
		expect(latestSource({ FACTORY_UPDATE_CHECK: "off" })).toBeNull();
	});
});

describe("updateNotice", () => {
	test("announces a newer desktop app", () => {
		expect(
			updateNotice({
				current: "0.2.0",
				latest: "0.2.0",
				skills: [],
				app: "0.1.0",
			}),
		).toBe(
			"> **Update available:** AI Factory app 0.2.0 (installed: 0.1.0). Run `factory update`.",
		);
		expect(
			updateNotice({
				current: "0.2.0",
				latest: "0.2.0",
				skills: [],
				app: "0.2.0",
			}),
		).toBeNull();
	});

	test("says nothing when everything is up to date", () => {
		expect(
			updateNotice({ current: "0.1.0", latest: "0.1.0", skills: [] }),
		).toBeNull();
		expect(
			updateNotice({ current: "0.2.0", latest: "0.1.0", skills: [] }),
		).toBeNull();
		expect(
			updateNotice({ current: "0.1.0", latest: null, skills: [] }),
		).toBeNull();
	});

	test("announces a new CLI version", () => {
		expect(
			updateNotice({ current: "0.1.0", latest: "0.2.0", skills: [] }),
		).toBe(
			"> **Update available:** factory 0.2.0 (installed: 0.1.0). Run `factory update`.",
		);
	});

	test("announces outdated skills", () => {
		expect(
			updateNotice({
				current: "0.1.0",
				latest: "0.1.0",
				skills: ["factory", "factory-spec-format"],
			}),
		).toBe(
			"> **Update available:** skills factory, factory-spec-format. Run `factory update`.",
		);
	});

	test("announces both on one line", () => {
		expect(
			updateNotice({ current: "0.1.0", latest: "0.2.0", skills: ["factory"] }),
		).toBe(
			"> **Update available:** factory 0.2.0 (installed: 0.1.0), skills factory. Run `factory update`.",
		);
	});
});
