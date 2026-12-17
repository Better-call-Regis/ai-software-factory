import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { EMBEDDED_SKILLS } from "./embedded";
import { installHooks } from "./hooks";

export function claudeDir(
	env: Record<string, string | undefined> = process.env,
): string {
	return env.FACTORY_CLAUDE_DIR || join(homedir(), ".claude");
}

export type SkillStatus = "installed" | "updated" | "up to date";

/**
 * Installs factory's skills at Claude Code user level (`<claude>/skills/`), and
 * the hooks that tell factory when Claude waits for the developer:
 * "installed" when none was there, "up to date" when all match, else "updated".
 */
export function installSkill(claude: string): SkillStatus {
	let missing = 0;
	let changed = 0;
	const skills = Object.entries(EMBEDDED_SKILLS);
	for (const [rel, content] of skills) {
		const target = join(claude, "skills", rel);
		if (!existsSync(target)) missing++;
		else if (readFileSync(target, "utf8") !== content) changed++;
		else continue;
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, content);
	}
	const hooks = installHooks(claude);
	if (hooks === "updated") changed++;
	if (missing === skills.length) return "installed";
	return missing + changed === 0 ? "up to date" : "updated";
}
