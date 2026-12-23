import { afterEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { run } from "../src/commands/run";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { workflow } from "../src/commands/workflow";
import { installSkills, workflowSkills } from "../src/workflow-skills";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

const LOCK = `${JSON.stringify(
	{
		skills: {
			"seo-audit": { commit: "abc", source: "acme/skills" },
			"ui-review": { commit: "def", source: "acme/ui" },
		},
		version: 2,
	},
	null,
	2,
)}\n`;

const PROCESS = `steps:
  - id: build
    agent: builder
  - id: review
    reviews: reviews.yaml
    on_fail: build
`;
const REVIEWS = `reviews:
  - id: seo
    agent: claude-code
    command: Use the seo-audit skill
`;

/** Fake npx: counts its calls and installs the lock file's two skills, like `skills install`. */
function fakeNpx(script = "") {
	const dir = tmp("factory-npx-");
	const bin = join(dir, "npx");
	writeFileSync(
		bin,
		`#!/bin/sh
echo "$PWD $*" >> "${dir}/calls"
for s in seo-audit ui-review; do mkdir -p ".agents/skills/$s"; echo "skill $s" > ".agents/skills/$s/SKILL.md"; done
${script}
`,
	);
	chmodSync(bin, 0o755);
	const calls = () =>
		existsSync(join(dir, "calls"))
			? readFileSync(join(dir, "calls"), "utf8").trim().split("\n")
			: [];
	return { bin, calls };
}

function useNpx(bin: string) {
	process.env.FACTORY_NPX_BIN = bin;
}
afterEach(() => {
	delete process.env.FACTORY_NPX_BIN;
});

function workflowDir(lock = LOCK) {
	const dir = tmp();
	writeTree(dir, { "skills-lock.json": lock });
	return dir;
}

const project = () =>
	demoProject({
		"w/process.yaml": PROCESS,
		"w/reviews.yaml": REVIEWS,
		"w/skills-lock.json": LOCK,
	});

describe("the skills a workflow needs", () => {
	test("a workflow without skills-lock.json needs none, and runs nothing", () => {
		const npx = fakeNpx();
		expect(installSkills(tmp(), { FACTORY_NPX_BIN: npx.bin })).toEqual([]);
		expect(npx.calls()).toEqual([]);
	});

	test("installs them in the workflow's folder, once, out of git", () => {
		const dir = workflowDir();
		const npx = fakeNpx();
		const env = { ...process.env, FACTORY_NPX_BIN: npx.bin };
		expect(workflowSkills(dir).map((s) => s.installed)).toEqual([false, false]);
		expect(installSkills(dir, env)).toEqual([
			{
				name: "seo-audit",
				source: "acme/skills",
				file: join(dir, ".agents/skills/seo-audit/SKILL.md"),
				installed: true,
			},
			{
				name: "ui-review",
				source: "acme/ui",
				file: join(dir, ".agents/skills/ui-review/SKILL.md"),
				installed: true,
			},
		]);
		installSkills(dir, env);
		expect(npx.calls()).toHaveLength(1);
		expect(npx.calls()[0]).toMatch(/ -y skills@\d+\.\d+\.\d+ install$/);
		expect(readFileSync(join(dir, ".agents/.gitignore"), "utf8")).toBe("*\n");
	});

	test("installs them again when the lock file changed or a skill is gone", () => {
		const dir = workflowDir();
		const npx = fakeNpx();
		const env = { ...process.env, FACTORY_NPX_BIN: npx.bin };
		installSkills(dir, env);
		writeFileSync(
			join(dir, "skills-lock.json"),
			LOCK.replace('"abc"', '"ab2"'),
		);
		installSkills(dir, env);
		expect(npx.calls()).toHaveLength(2);
		rmSync(join(dir, ".agents/skills/seo-audit"), { recursive: true });
		installSkills(dir, env);
		expect(npx.calls()).toHaveLength(3);
	});

	test("uses skills already in the workflow's folder as they are", () => {
		const dir = workflowDir();
		writeTree(dir, {
			".agents/skills/seo-audit/SKILL.md": "mine",
			".agents/skills/ui-review/SKILL.md": "mine",
		});
		const npx = fakeNpx();
		installSkills(dir, { FACTORY_NPX_BIN: npx.bin });
		expect(npx.calls()).toEqual([]);
		expect(existsSync(join(dir, ".agents/.gitignore"))).toBe(false);
	});

	test("refuses content that does not match the lock file, and keeps none of it", () => {
		const dir = workflowDir();
		// `skills install` accepts other content and rewrites the lock file.
		const npx = fakeNpx("echo '{}' > skills-lock.json");
		const env = { ...process.env, FACTORY_NPX_BIN: npx.bin };
		expect(() => installSkills(dir, env)).toThrow(
			/skills-lock.json: .*does not match/,
		);
		expect(readFileSync(join(dir, "skills-lock.json"), "utf8")).toBe(LOCK);
		expect(workflowSkills(dir).some((s) => s.installed)).toBe(false);
	});

	test("a failed install names the lock file and shows npx's output", () => {
		const dir = workflowDir();
		const npx = fakeNpx("echo 'no access to acme/ui' >&2; exit 1");
		const env = { ...process.env, FACTORY_NPX_BIN: npx.bin };
		expect(() => installSkills(dir, env)).toThrow(
			/skills-lock.json: [\s\S]*no access to acme\/ui/,
		);
	});

	test("without npx, says to install Node.js", () => {
		expect(() =>
			installSkills(workflowDir(), { FACTORY_NPX_BIN: "/absent/npx" }),
		).toThrow(/npx not found.*Node\.js/);
	});

	test.each([
		["not json", /skills-lock.json: invalid JSON/],
		["{}", /skills-lock.json: the file must contain skills/],
		[
			'{"skills":{"../../x":{"source":"a/b"}}}',
			/skills-lock.json: invalid skill name: \.\.\/\.\.\/x/,
		],
	])("refuses an invalid lock file (%#)", (lock, message) => {
		expect(() => workflowSkills(workflowDir(lock))).toThrow(message);
	});
});

describe("a workflow's skills in the commands", () => {
	test("factory workflow installs them and lists what the workflow needs", () => {
		const { root, home } = project();
		const npx = fakeNpx();
		useNpx(npx.bin);
		const out = workflow({ cwd: root, home }, "./w");
		expect(out).toContain("## Requirements\n\n");
		expect(out).toContain("- skill seo-audit, from acme/skills: installed");
		expect(out).toMatch(/- coding agent claude-code: (found|not found)/);
		expect(out).not.toContain(".agents");
		expect(git(root, "status", "--short")).toBe("");
	});

	test("a git workflow whose skills cannot be installed is not added", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "team"), {
			"process.yaml": PROCESS,
			"skills-lock.json": LOCK,
		});
		useNpx(fakeNpx("exit 1").bin);
		expect(() => workflow({ cwd: root, home }, `file://${source}`)).toThrow(
			/skills-lock.json/,
		);
		expect(existsSync(join(home, "workflows/team"))).toBe(false);
	});

	test("factory start installs them, and the step says where they are", () => {
		const { root, home } = project();
		useNpx(fakeNpx().bin);
		const ctx = { cwd: root, home };
		start(ctx, "request", "feat/x", undefined, "./w");
		const file = join(root, "w/.agents/skills/seo-audit/SKILL.md");
		expect(existsSync(file)).toBe(true);
		expect(step(ctx)).toContain("## Skills\n\n");
		expect(step(ctx)).toContain(`- seo-audit: ${file}`);
	});

	test("factory start creates nothing when the install fails", () => {
		const { root, home } = project();
		useNpx(fakeNpx("exit 1").bin);
		const ctx = { cwd: root, home };
		expect(() => start(ctx, "request", "feat/x", undefined, "./w")).toThrow(
			/skills-lock.json/,
		);
		expect(git(root, "branch", "--list", "feat/x")).toBe("");
	});

	test("factory run installs missing skills and gives them to steps and reviews", async () => {
		const { root, home } = project();
		const npx = fakeNpx();
		useNpx(npx.bin);
		const ctx = { cwd: root, home };
		start(ctx, "request", "feat/x", undefined, "./w");
		rmSync(join(root, "w/.agents"), { recursive: true });

		const dir = tmp();
		const bin = join(dir, "claude");
		const report = join(home, "reports/demo/feat/x/review-seo.md");
		writeFileSync(
			bin,
			`#!/bin/sh\nn=$(ls "${dir}" | grep -c args)\nprintf '%s\\n' "$@" > "${dir}/args-$n"\nif [ "$FACTORY_STEP" = review ]; then printf -- '---\\nverdict: pass\\n---\\n' > "${report}"; fi\n`,
		);
		chmodSync(bin, 0o755);
		writeTree(home, { "reports/demo/feat/x/.keep": "" });
		await run(ctx, undefined, { env: { FACTORY_CLAUDE_BIN: bin } });
		expect(npx.calls()).toHaveLength(2);
		for (const n of [0, 1]) {
			const args = readFileSync(join(dir, `args-${n}`), "utf8");
			expect(args).toContain(
				`- seo-audit: ${join(root, "w/.agents/skills/seo-audit/SKILL.md")}`,
			);
			expect(args.split("\n")).toContain(join(root, "w/.agents"));
		}
	});
});
