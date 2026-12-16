import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SKILL_CONTENT } from "./embedded";

export function claudeDir(
	env: Record<string, string | undefined> = process.env,
): string {
	return env.FACTORY_CLAUDE_DIR || join(homedir(), ".claude");
}

export type SkillStatus = "installed" | "updated" | "up to date";

/** Installs the /factory skill at Claude Code user level (`<claude>/skills/factory/`). */
export function installSkill(claude: string): SkillStatus {
	const target = join(claude, "skills/factory/SKILL.md");
	const content = SKILL_CONTENT;
	if (existsSync(target)) {
		if (readFileSync(target, "utf8") === content) return "up to date";
		writeFileSync(target, content);
		return "updated";
	}
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, content);
	return "installed";
}
