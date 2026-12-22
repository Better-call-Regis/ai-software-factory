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

/**
 * Where the skills go: Claude Code's folder, which OpenCode reads too, and
 * ~/.agents/skills, the only one Codex reads. Next to a FACTORY_CLAUDE_DIR
 * (tests), the second one stays inside it.
 */
export function skillFolders(claude: string): string[] {
	const own = claude === join(homedir(), ".claude");
	return [
		join(claude, "skills"),
		join(own ? homedir() : claude, ".agents/skills"),
	];
}

export type SkillStatus = "installed" | "updated" | "up to date";

/**
 * Installs factory's skills at user level for every coding agent, and the Claude
 * Code hooks that tell factory when Claude waits for the developer:
 * "installed" when none was there, "up to date" when all match, else "updated".
 */
export function installSkill(claude: string): SkillStatus {
	let missing = 0;
	let changed = 0;
	const skills = skillFolders(claude).flatMap((folder) =>
		Object.entries(EMBEDDED_SKILLS).map(([rel, content]) => ({
			target: join(folder, rel),
			content,
		})),
	);
	for (const { target, content } of skills) {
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
