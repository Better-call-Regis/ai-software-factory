import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOOKS, hooksInstalled, installHooks } from "../src/hooks";
import { installSkill } from "../src/skill";
import { outdatedSkills } from "../src/update";
import { tmp, writeTree } from "./helpers";

const settings = (claude: string) =>
	JSON.parse(readFileSync(join(claude, "settings.json"), "utf8"));

const commands = (claude: string, event: string): string[] =>
	(settings(claude).hooks?.[event] ?? []).flatMap(
		(g: { hooks: { command: string }[] }) => g.hooks.map((h) => h.command),
	);

describe("Claude Code hooks", () => {
	test("installs the signal hooks in the user settings, once", () => {
		const claude = tmp();
		expect(hooksInstalled(claude)).toBe(false);
		expect(installHooks(claude)).toBe("installed");
		expect(hooksInstalled(claude)).toBe(true);
		expect(commands(claude, "PreToolUse")).toContain("factory signal question");
		expect(commands(claude, "PostToolUse")).toContain("factory signal clear");
		expect(commands(claude, "Notification")).toContain(
			"factory signal notification",
		);
		expect(commands(claude, "Stop")).toContain("factory signal stop");
		expect(commands(claude, "UserPromptSubmit")).toContain(
			"factory signal clear",
		);
		const pre = settings(claude).hooks.PreToolUse[0];
		expect(pre.matcher).toBe("AskUserQuestion");
		expect(installHooks(claude)).toBe("up to date");
		expect(commands(claude, "Stop")).toHaveLength(1);
		expect(Object.keys(HOOKS)).toHaveLength(5);
	});

	test("keeps the developer's other settings and hooks", () => {
		const claude = tmp();
		writeTree(claude, {
			"settings.json": JSON.stringify({
				model: "opus",
				hooks: {
					Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
				},
			}),
		});
		expect(installHooks(claude)).toBe("updated");
		expect(settings(claude).model).toBe("opus");
		expect(commands(claude, "Stop")).toEqual([
			"say done",
			"factory signal stop",
		]);
	});

	test("leaves an unreadable settings file untouched", () => {
		const claude = tmp();
		writeTree(claude, { "settings.json": "{ not json" });
		expect(installHooks(claude)).toBe("skipped");
		expect(readFileSync(join(claude, "settings.json"), "utf8")).toBe(
			"{ not json",
		);
	});

	test("the skill install also installs the hooks", () => {
		const claude = tmp();
		installSkill(claude);
		expect(hooksInstalled(claude)).toBe(true);
	});

	test("missing hooks show in the update notice once the skills are installed", () => {
		const claude = tmp();
		installSkill(claude);
		writeFileSync(join(claude, "settings.json"), "{}");
		expect(outdatedSkills(claude)).toEqual(["hooks"]);
	});
});
