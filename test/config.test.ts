import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig } from "../src/config";
import { tmp, writeTree } from "./helpers";

describe("loadConfig", () => {
	test("renvoie null quand aucune config n'est trouvée", () => {
		expect(loadConfig(tmp())).toBeNull();
	});

	test("lit .factory/config.yaml et applique les valeurs par défaut", () => {
		const root = tmp();
		writeTree(root, { ".factory/config.yaml": "base_branch: develop\n" });
		const config = loadConfig(root);
		expect(config).toEqual({
			root,
			file: `${root}/.factory/config.yaml`,
			project: root.split("/").at(-1) as string,
			preset: null,
			base_branch: "develop",
			repos: [{ path: ".", copy: [] }],
			specs_dir: "specs/",
			reports_dir: null,
			max_failed_reviews: 15,
		});
	});

	test("lit factory.yaml à la racine", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "max_failed_reviews: 5\n" });
		expect(loadConfig(root)?.max_failed_reviews).toBe(5);
		expect(loadConfig(root)?.file).toBe(`${root}/factory.yaml`);
	});

	test("refuse les deux fichiers à la fois", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "", ".factory/config.yaml": "" });
		expect(() => loadConfig(root)).toThrow(/deux fichiers de config/);
	});

	test("cherche la config dans les dossiers parents", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "", "src/deep/x.ts": "" });
		expect(loadConfig(`${root}/src/deep`)?.root).toBe(root);
	});

	test("lit les repos de la stack avec leurs fichiers à copier", () => {
		const root = tmp();
		writeTree(root, {
			"factory.yaml":
				"repos:\n  - path: .\n    copy: [.env]\n  - path: ../api\n",
		});
		expect(loadConfig(root)?.repos).toEqual([
			{ path: ".", copy: [".env"] },
			{ path: "../api", copy: [] },
		]);
	});

	test.each([
		["inconnue: 1\n", /clé inconnue : inconnue/],
		[
			"max_failed_reviews: 0\n",
			/max_failed_reviews doit être un entier positif/,
		],
		[
			"max_failed_reviews: trois\n",
			/max_failed_reviews doit être un entier positif/,
		],
		["base_branch: 3\n", /base_branch doit être un texte/],
		["repos: []\n", /repos doit contenir au moins un repo/],
		["repos:\n  - copy: [.env]\n", /repos\[0\]\.path est obligatoire/],
		[
			"repos:\n  - path: .\n    copy: .env\n",
			/repos\[0\]\.copy doit être une liste/,
		],
		["- a\n- b\n", /la config doit être un objet YAML/],
		["a: [\n", /YAML invalide/],
	])("erreur lisible pour %p", (yaml, message) => {
		const root = tmp();
		writeTree(root, { "factory.yaml": yaml });
		expect(() => loadConfig(root)).toThrow(ConfigError);
		expect(() => loadConfig(root)).toThrow(message);
	});

	test("le message d'erreur nomme le fichier", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "inconnue: 1\n" });
		expect(() => loadConfig(root)).toThrow(`${root}/factory.yaml`);
	});
});
