import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addPreset } from "../src/commands/add-preset";
import { setPresetInConfig } from "../src/config";
import { demoProject, git, initRepo, tmp, writeTree } from "./helpers";

const AGENT =
	"---\nname: securite\nrole: Vérifie la sécurité\n---\nTu vérifies.\n";

describe("setPresetInConfig", () => {
	test("remplace la ligne preset en gardant le reste du fichier", () => {
		const dir = tmp();
		writeTree(dir, {
			"c.yaml":
				"# ma config\nbase_branch: main\npreset: ./ancien   # commentaire\n",
		});
		setPresetInConfig(join(dir, "c.yaml"), "equipe");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"# ma config\nbase_branch: main\npreset: equipe\n",
		);
	});

	test("ajoute la ligne preset si elle manque", () => {
		const dir = tmp();
		writeTree(dir, { "c.yaml": "base_branch: main\n" });
		setPresetInConfig(join(dir, "c.yaml"), "./p");
		expect(readFileSync(join(dir, "c.yaml"), "utf8")).toBe(
			"preset: ./p\nbase_branch: main\n",
		);
	});
});

describe("factory add-preset", () => {
	test("un dossier local est validé puis choisi dans la config, en chemin relatif", () => {
		const { root, home } = demoProject({
			"presets/maison/agents/securite.md": AGENT,
			"presets/maison/agents/builder.md":
				"---\nname: builder\nrole: Construit\n---\nx\n",
		});
		const out = addPreset({ cwd: root, home }, "presets/maison");
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"preset: ./presets/maison\n",
		);
		expect(out).toContain("preset: maison\n");
		expect(out).toContain(
			"- agents/builder.md (remplace celui du preset par défaut)",
		);
		expect(out).toContain("- agents/securite.md");
		expect(out).toContain("Le reste vient du preset par défaut");
	});

	test("un dépôt git est cloné dans ~/.factory/presets puis choisi par son nom", () => {
		const { root, home } = demoProject();
		const source = initRepo(join(tmp(), "preset-equipe"), {
			"agents/securite.md": AGENT,
		});
		addPreset({ cwd: root, home }, `file://${source}`);
		expect(
			existsSync(join(home, "presets/preset-equipe/agents/securite.md")),
		).toBe(true);
		expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toContain(
			"preset: preset-equipe\n",
		);

		writeTree(source, {
			"reviews.yaml": "reviews:\n  - id: t\n    script: echo ok\n",
		});
		git(source, "add", "-A");
		git(source, "commit", "-q", "-m", "reviews");
		const out = addPreset({ cwd: root, home }, `file://${source}`);
		expect(existsSync(join(home, "presets/preset-equipe/reviews.yaml"))).toBe(
			true,
		);
		expect(out).toContain("mis à jour");
	});

	test.each([
		[
			{ "p/README.md": "x" },
			/n'est pas un preset : aucun de process.yaml, reviews.yaml, agents\//,
		],
		[
			{ "p/process.yaml": "steps: []\n" },
			/p\/process.yaml : le processus doit avoir au moins une étape/,
		],
		[
			{ "p/process.yaml": "steps:\n  - id: a\n    agent: fantome\n" },
			/étape a : agent inconnu : fantome/,
		],
		[
			{ "p/reviews.yaml": "reviews:\n  - id: a\n" },
			/review a : script ou agent est obligatoire/,
		],
		[{ "p/agents/x.md": "pas d'en-tête" }, /x.md : en-tête YAML manquant/],
	])(
		"refuse un preset invalide sans toucher la config (%#)",
		(files, message) => {
			const { root, home } = demoProject(files as Record<string, string>);
			const before = readFileSync(join(root, ".factory/config.yaml"), "utf8");
			expect(() => addPreset({ cwd: root, home }, "p")).toThrow(message);
			expect(readFileSync(join(root, ".factory/config.yaml"), "utf8")).toBe(
				before,
			);
		},
	);

	test("refuse un dossier introuvable", () => {
		const { root, home } = demoProject();
		expect(() => addPreset({ cwd: root, home }, "absent")).toThrow(
			/preset introuvable : absent/,
		);
	});
});
