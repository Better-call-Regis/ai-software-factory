import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import builder from "../presets/default/agents/builder.md" with {
	type: "text",
};
import planner from "../presets/default/agents/planner.md" with {
	type: "text",
};
import pr from "../presets/default/agents/pr.md" with { type: "text" };
import spec from "../presets/default/agents/spec.md" with { type: "text" };
import testPlanner from "../presets/default/agents/test-planner.md" with {
	type: "text",
};
import processYaml from "../presets/default/process.yaml" with { type: "text" };
import reviewsYaml from "../presets/default/reviews.yaml" with { type: "text" };
import skill from "../skill/factory/SKILL.md" with { type: "text" };

/**
 * Le preset par défaut et le skill, embarqués dans le binaire compilé.
 * Un test vérifie que cette liste suit les fichiers du repo.
 */
export const EMBEDDED_PRESET = {
	"process.yaml": processYaml,
	"reviews.yaml": reviewsYaml,
	"agents/spec.md": spec,
	"agents/planner.md": planner,
	"agents/builder.md": builder,
	"agents/test-planner.md": testPlanner,
	"agents/pr.md": pr,
} satisfies Record<string, string>;

export const SKILL_CONTENT: string = skill;

/** Écrit le preset embarqué dans `dir` (fichiers manquants ou modifiés seulement) et renvoie `dir`. */
export function materializePreset(dir: string): string {
	for (const [rel, content] of Object.entries(EMBEDDED_PRESET)) {
		const file = join(dir, rel);
		if (existsSync(file) && readFileSync(file, "utf8") === content) continue;
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
	}
	return dir;
}
