import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { init } from "../src/commands/init";
import {
	defaultBranch,
	detectBootstrap,
	detectSiblingRepos,
	detectSpecs,
	initPrompt,
} from "../src/init";
import { BUNDLED_SKILL, installSkill } from "../src/skill";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

describe("détections", () => {
	test("detectSpecs trouve les dossiers de specs existants", () => {
		const root = tmp();
		writeTree(root, {
			"docs/specs/a.md": "",
			"specs/b.md": "",
			"src/x.ts": "",
		});
		expect(detectSpecs(root)).toEqual(["specs/", "docs/specs/"]);
		expect(detectSpecs(tmp())).toEqual([]);
	});

	test("detectBootstrap liste les fichiers ignorés utiles, pas les dépendances", () => {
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

	test("detectSiblingRepos liste les repos git voisins", () => {
		const parent = tmp();
		const root = initRepo(join(parent, "demo"));
		initRepo(join(parent, "api"));
		writeTree(parent, { "pas-un-repo/x": "" });
		expect(detectSiblingRepos(root)).toEqual(["../api"]);
	});

	test("defaultBranch renvoie la branche courante sans remote", () => {
		const root = initRepo(join(tmp(), "r"));
		expect(defaultBranch(root)).toBe("main");
		git(root, "checkout", "-q", "-b", "develop");
		expect(defaultBranch(root)).toBe("develop");
	});
});

describe("prompt d'init", () => {
	const info = {
		root: "/src/demo",
		configFile: ".factory/config.yaml",
		existingConfig: false,
		baseBranch: "main",
		specs: ["docs/specs/"],
		bootstrap: [".env"],
		siblings: ["../api"],
		skill: "installé",
	};

	test("guide l'agent étape par étape avec ce que le CLI a détecté", () => {
		const prompt = initPrompt(info);
		expect(prompt).toContain("# Initialisation de factory");
		expect(prompt).toContain("/src/demo");
		expect(prompt).toContain("`.factory/config.yaml`");
		expect(prompt).toContain("Repos voisins détectés : ../api");
		expect(prompt).toContain("Branche détectée : main");
		expect(prompt).toContain("Specs existantes détectées : docs/specs/");
		expect(prompt).toContain("Fichiers ignorés détectés : .env");
		expect(prompt).toContain(".factory/control.sh");
		expect(prompt).toContain("--all");
		expect(prompt).toContain("chmod +x");
		expect(prompt).toContain("S'il existe déjà, garde-le");
		expect(prompt).toContain("factory status");
		expect(prompt).toMatch(/commit.*branche d'origine/);
	});

	test("sans specs, propose specs/ et demande confirmation", () => {
		expect(initPrompt({ ...info, specs: [] })).toContain(
			"Aucune spec détectée : propose `specs/` dans le repo principal et demande confirmation.",
		);
	});

	test("une config existante est complétée, pas écrasée", () => {
		const prompt = initPrompt({ ...info, existingConfig: true });
		expect(prompt).toContain("Une config existe déjà");
		expect(prompt).toContain("sans écraser");
	});
});

describe("installSkill", () => {
	test("installe le skill au niveau utilisateur, puis le tient à jour", () => {
		const claude = tmp();
		const file = join(claude, "skills/factory/SKILL.md");
		expect(installSkill(claude)).toBe("installé");
		expect(readFileSync(file, "utf8")).toBe(
			readFileSync(BUNDLED_SKILL, "utf8"),
		);
		expect(installSkill(claude)).toBe("déjà à jour");
		writeFileSync(file, "ancienne version");
		expect(installSkill(claude)).toBe("mis à jour");
		expect(readFileSync(file, "utf8")).toBe(
			readFileSync(BUNDLED_SKILL, "utf8"),
		);
	});
});

describe("factory --init", () => {
	test("dans Claude Code, installe le skill et renvoie le prompt d'init à suivre", () => {
		const { root, home } = demoProject();
		const claude = tmp();
		const r = init(
			{ cwd: root, home },
			{ project: false, claudeDir: claude, insideClaude: true },
		);
		expect(r.mode).toBe("print");
		expect(r.output).toStartWith(
			"---\ntype: init\nproject: demo\nconfig: .factory/config.yaml\nexisting_config: true\nskill: installé\n---\n",
		);
		expect(r.output).toContain("# Initialisation de factory");
		expect(existsSync(join(claude, "skills/factory/SKILL.md"))).toBe(true);
	});

	test("depuis un terminal, demande d'ouvrir une session Claude Code avec le prompt", () => {
		const root = initRepo(join(tmp(), "neuf"));
		const r = init(
			{ cwd: root, home: tmp() },
			{ project: true, claudeDir: tmp(), insideClaude: false },
		);
		expect(r.mode).toBe("spawn");
		expect(r.output).toContain("`factory.yaml`");
		expect(r.output).toContain(root);
	});

	test("refuse un dossier qui n'est pas dans un repo git", () => {
		expect(() =>
			init(
				{ cwd: tmp(), home: tmp() },
				{ project: false, claudeDir: tmp(), insideClaude: true },
			),
		).toThrow(/factory --init se lance dans le repo principal du projet/);
	});
});
