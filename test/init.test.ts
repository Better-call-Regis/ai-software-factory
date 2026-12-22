import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { init } from "../src/commands/init";
import { EMBEDDED_SKILLS } from "../src/embedded";
import {
	defaultBranch,
	detectBootstrap,
	detectSiblingRepos,
	detectSpecs,
	initPrompt,
} from "../src/init";
import { installSkill, skillFolders } from "../src/skill";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

describe("detections", () => {
	test("detectSpecs finds existing specs folders", () => {
		const root = tmp();
		writeTree(root, {
			"docs/specs/a.md": "",
			"specs/b.md": "",
			"src/x.ts": "",
		});
		expect(detectSpecs(root)).toEqual(["specs/", "docs/specs/"]);
		expect(detectSpecs(tmp())).toEqual([]);
	});

	test("detectBootstrap lists useful ignored files, not dependencies", () => {
		const root = initRepo(join(tmp(), "r"), {
			".gitignore": ".env\nconfig/local.yaml\nnode_modules/\ndist/\n",
		});
		writeTree(root, {
			".env": "",
			"config/local.yaml": "",
			"node_modules/x/index.js": "",
			"dist/app.js": "",
		});
		expect(detectBootstrap(root)).toEqual([".env", "config/local.yaml"]);
	});

	test("detectSiblingRepos lists neighbouring git repos", () => {
		const parent = tmp();
		const root = initRepo(join(parent, "demo"));
		initRepo(join(parent, "api"));
		writeTree(parent, { "not-a-repo/x": "" });
		expect(detectSiblingRepos(root)).toEqual(["../api"]);
	});

	test("defaultBranch returns the current branch without a remote", () => {
		const root = initRepo(join(tmp(), "r"));
		expect(defaultBranch(root)).toBe("main");
		git(root, "checkout", "-q", "-b", "develop");
		expect(defaultBranch(root)).toBe("develop");
	});
});

describe("init prompt", () => {
	const info = {
		root: "/src/demo",
		configFile: ".factory/config.yaml",
		existingConfig: false,
		baseBranch: "main",
		specs: ["docs/specs/"],
		bootstrap: [".env"],
		siblings: ["../api"],
		skill: "installed",
	};

	test("guides the agent step by step with what the CLI found", () => {
		const prompt = initPrompt(info);
		expect(prompt).toContain("# factory setup");
		expect(prompt).toContain("/src/demo");
		expect(prompt).toContain("`.factory/config.yaml`");
		expect(prompt).toContain("Neighbouring repos found: ../api");
		expect(prompt).toContain("Branch found: main");
		expect(prompt).toContain("gets its own `base_branch` in its `repos` entry");
		expect(prompt).toContain("#   base_branch: develop");
		expect(prompt).toContain("Existing specs found: docs/specs/");
		expect(prompt).toContain("Ignored files found: .env");
		expect(prompt).toContain(".factory/control.sh");
		expect(prompt).toContain("--all");
		expect(prompt).toContain("chmod +x");
		expect(prompt).toContain("If it already exists, keep it");
		expect(prompt).toContain("factory status");
		expect(prompt).toContain("## 6. Worktree resources");
		expect(prompt).toContain("its own database");
		expect(prompt).toContain("`FACTORY_SLUG`");
		expect(prompt).toContain("setup: .factory/setup.sh");
		expect(prompt).toContain("`.factory/stack.sh`");
		expect(prompt).toContain("stack: .factory/stack.sh");
		expect(prompt).toContain("stack: null");
		expect(prompt).toContain("plans_dir: null");
		expect(prompt).toContain("`plans_dir`");
		expect(prompt).toContain("## 8. Commit");
		expect(prompt).toMatch(/committed.*base branch/);
	});

	test("without specs, suggests specs/ and asks for confirmation", () => {
		expect(initPrompt({ ...info, specs: [] })).toContain(
			"No specs found: suggest `specs/` in the main repo and ask for confirmation.",
		);
	});

	test("an existing config is completed, not overwritten", () => {
		const prompt = initPrompt({ ...info, existingConfig: true });
		expect(prompt).toContain("A config already exists");
		expect(prompt).toContain("without overwriting");
	});
});

describe("installSkill", () => {
	test("installs every skill at user level, then keeps them up to date", () => {
		const claude = tmp();
		const file = (rel: string) => join(claude, "skills", rel);
		expect(installSkill(claude)).toBe("installed");
		for (const [rel, content] of Object.entries(EMBEDDED_SKILLS)) {
			expect(readFileSync(file(rel), "utf8")).toBe(content);
		}
		expect(installSkill(claude)).toBe("up to date");
		writeFileSync(file("factory/SKILL.md"), "old version");
		expect(installSkill(claude)).toBe("updated");
		expect(readFileSync(file("factory/SKILL.md"), "utf8")).toBe(
			EMBEDDED_SKILLS["factory/SKILL.md"],
		);
	});

	test("installs them for Codex too, in .agents/skills", () => {
		const claude = tmp();
		installSkill(claude);
		const file = join(claude, ".agents/skills/factory/SKILL.md");
		expect(readFileSync(file, "utf8")).toBe(
			EMBEDDED_SKILLS["factory/SKILL.md"],
		);
		rmSync(join(claude, ".agents"), { recursive: true });
		expect(installSkill(claude)).toBe("updated");
		expect(existsSync(file)).toBe(true);
	});

	test("the developer's own folders are ~/.claude/skills and ~/.agents/skills", () => {
		expect(skillFolders(join(homedir(), ".claude"))).toEqual([
			join(homedir(), ".claude/skills"),
			join(homedir(), ".agents/skills"),
		]);
	});

	test("an install that misses only some skills counts as updated", () => {
		const claude = tmp();
		installSkill(claude);
		rmSync(join(claude, "skills/factory-spec-format"), { recursive: true });
		expect(installSkill(claude)).toBe("updated");
		expect(
			existsSync(join(claude, "skills/factory-spec-format/SKILL.md")),
		).toBe(true);
	});
});

describe("factory --init", () => {
	test("inside Claude Code, installs the skill and returns the init prompt to follow", () => {
		const { root, home } = demoProject();
		const claude = tmp();
		const r = init(
			{ cwd: root, home },
			{ project: false, claudeDir: claude, insideAgent: true },
		);
		expect(r.mode).toBe("print");
		expect(r.output).toStartWith(
			"---\ntype: init\nproject: demo\nconfig: .factory/config.yaml\nexisting_config: true\nskill: installed\n---\n",
		);
		expect(r.output).toContain("# factory setup");
		expect(existsSync(join(claude, "skills/factory/SKILL.md"))).toBe(true);
	});

	test("from a terminal, asks to open a Claude Code session with the prompt", () => {
		const root = initRepo(join(tmp(), "neuf"));
		const r = init(
			{ cwd: root, home: tmp() },
			{ project: true, claudeDir: tmp(), insideAgent: false },
		);
		expect(r.mode).toBe("spawn");
		expect(r.output).toContain("`factory.yaml`");
		expect(r.output).toContain(root);
	});

	test("refuses a folder that is not in a git repo", () => {
		expect(() =>
			init(
				{ cwd: tmp(), home: tmp() },
				{ project: false, claudeDir: tmp(), insideAgent: true },
			),
		).toThrow(/run factory --init in the project's main repo/);
	});
});
