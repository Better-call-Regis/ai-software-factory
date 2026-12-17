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
import testWriter from "../presets/default/agents/test-writer.md" with {
	type: "text",
};
import processYaml from "../presets/default/process.yaml" with { type: "text" };
import reviewsYaml from "../presets/default/reviews.yaml" with { type: "text" };
import skill from "../skill/factory/SKILL.md" with { type: "text" };
import processSkill from "../skill/factory-process/SKILL.md" with {
	type: "text",
};
import specFormat from "../skill/factory-spec-format/SKILL.md" with {
	type: "text",
};

/**
 * The default preset and the skills, embedded in the compiled binary.
 * A test checks that these lists match the repo's files.
 */
export const EMBEDDED_PRESET = {
	"process.yaml": processYaml,
	"reviews.yaml": reviewsYaml,
	"agents/spec.md": spec,
	"agents/planner.md": planner,
	"agents/test-writer.md": testWriter,
	"agents/builder.md": builder,
	"agents/test-planner.md": testPlanner,
	"agents/pr.md": pr,
} satisfies Record<string, string>;

/** Claude Code skills, keyed by their path under `skills/`. */
export const EMBEDDED_SKILLS = {
	"factory/SKILL.md": skill,
	"factory-spec-format/SKILL.md": specFormat,
	"factory-process/SKILL.md": processSkill,
} satisfies Record<string, string>;

/** Writes the embedded preset to `dir` (missing or changed files only) and returns `dir`. */
export function materializePreset(dir: string): string {
	for (const [rel, content] of Object.entries(EMBEDDED_PRESET)) {
		const file = join(dir, rel);
		if (existsSync(file) && readFileSync(file, "utf8") === content) continue;
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
	}
	return dir;
}
