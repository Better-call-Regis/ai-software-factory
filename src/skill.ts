import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Skill livré avec factory. TODO(J6) : l'embarquer dans le binaire compilé. */
export const BUNDLED_SKILL = resolve(
	import.meta.dir,
	"../skill/factory/SKILL.md",
);

export function claudeDir(
	env: Record<string, string | undefined> = process.env,
): string {
	return env.FACTORY_CLAUDE_DIR || join(homedir(), ".claude");
}

export type SkillStatus = "installé" | "mis à jour" | "déjà à jour";

/** Installe le skill /factory au niveau utilisateur de Claude Code (`<claude>/skills/factory/`). */
export function installSkill(claude: string): SkillStatus {
	const target = join(claude, "skills/factory/SKILL.md");
	const content = readFileSync(BUNDLED_SKILL, "utf8");
	if (existsSync(target)) {
		if (readFileSync(target, "utf8") === content) return "déjà à jour";
		writeFileSync(target, content);
		return "mis à jour";
	}
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, content);
	return "installé";
}
