import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import skill from "../skill/factory/SKILL.md" with { type: "text" };
import processSkill from "../skill/factory-process/SKILL.md" with {
	type: "text",
};
import specFormat from "../skill/factory-spec-format/SKILL.md" with {
	type: "text",
};
import builder from "../workflows/default/agents/builder.md" with {
	type: "text",
};
import planner from "../workflows/default/agents/planner.md" with {
	type: "text",
};
import pr from "../workflows/default/agents/pr.md" with { type: "text" };
import spec from "../workflows/default/agents/spec.md" with { type: "text" };
import testPlanner from "../workflows/default/agents/test-planner.md" with {
	type: "text",
};
import testWriter from "../workflows/default/agents/test-writer.md" with {
	type: "text",
};
import processYaml from "../workflows/default/process.yaml" with {
	type: "text",
};
import reviewsYaml from "../workflows/default/reviews.yaml" with {
	type: "text",
};

/**
 * The default workflow and the skills, embedded in the compiled binary.
 * A test checks that these lists match the repo's files.
 */
export const EMBEDDED_WORKFLOW = {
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

/** Writes the embedded workflow to `dir` (missing or changed files only) and returns `dir`. */
export function materializeWorkflow(dir: string): string {
	for (const [rel, content] of Object.entries(EMBEDDED_WORKFLOW)) {
		const file = join(dir, rel);
		if (existsSync(file) && readFileSync(file, "utf8") === content) continue;
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
	}
	return dir;
}
