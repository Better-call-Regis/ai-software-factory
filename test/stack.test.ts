import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { branchExists } from "../src/git";
import { readTask } from "../src/state";
import { stack } from "./fixture-stack";
import { git, initRepo } from "./helpers";

describe("factory start sur une stack", () => {
	test("crée un worktree par repo, tous sur la même branche", () => {
		const { ctx, home, root, api, infra, taskDir } = stack();
		start(ctx, "demande", "feat/x");
		for (const name of ["demo", "api", "infra"]) {
			expect(git(join(taskDir, name), "branch", "--show-current")).toBe(
				"feat/x",
			);
		}
		expect(readTask(home, "demo", "feat/x")?.worktrees).toEqual([
			{ repo: ".", path: join(taskDir, "demo") },
			{ repo: "../api", path: join(taskDir, "api") },
			{ repo: "../infra", path: join(taskDir, "infra") },
		]);
		for (const repo of [root, api, infra])
			expect(branchExists(repo, "feat/x")).toBe(true);
	});

	test("le bootstrap copie les fichiers listés et le dit", () => {
		const { ctx, taskDir } = stack();
		const out = start(ctx, "demande", "feat/x");
		expect(readFileSync(join(taskDir, "demo/.env"), "utf8")).toBe(
			"SECRET=demo\n",
		);
		expect(readFileSync(join(taskDir, "demo/config/local.yaml"), "utf8")).toBe(
			"port: 3000\n",
		);
		expect(readFileSync(join(taskDir, "api/.env"), "utf8")).toBe(
			"SECRET=api\n",
		);
		expect(out).toContain(
			"## Bootstrap\n\n- demo : .env, config/local.yaml\n- api : .env",
		);
	});

	test("un fichier à copier absent est signalé sans bloquer", () => {
		const config = "repos:\n  - path: .\n    copy: [.env, absent.txt]\n";
		const { ctx, taskDir } = stack(config);
		const out = start(ctx, "demande", "feat/x");
		expect(existsSync(join(taskDir, "demo/.env"))).toBe(true);
		expect(out).toContain("- demo : .env ; absent, non copié : absent.txt");
	});

	test("refuse une branche qui existe déjà dans un des repos, sans rien créer", () => {
		const { ctx, root, api, home } = stack();
		git(api, "branch", "feat/x");
		expect(() => start(ctx, "demande", "feat/x")).toThrow(
			/la branche feat\/x existe déjà dans api/,
		);
		expect(branchExists(root, "feat/x")).toBe(false);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
	});

	test("refuse un repo de la stack qui n'est pas un repo git", () => {
		const { ctx, parent } = stack("repos:\n  - path: .\n  - path: ../absent\n");
		expect(() => start(ctx, "demande", "feat/x")).toThrow(
			`${join(parent, "absent")} (../absent) n'est pas un repo git`,
		);
	});

	test("refuse deux repos qui ont le même nom de dossier", () => {
		const { ctx, parent } = stack(
			"repos:\n  - path: .\n  - path: ../autre/demo\n",
		);
		initRepo(join(parent, "autre/demo"));
		expect(() => start(ctx, "demande", "feat/x")).toThrow(
			/deux repos de la stack s'appellent demo/,
		);
	});

	test("si un worktree échoue, défait ceux déjà créés", () => {
		const { ctx, root, api, infra, home, taskDir } = stack();
		git(infra, "branch", "-m", "main", "trunk");
		expect(() => start(ctx, "demande", "feat/x")).toThrow(
			/branche d'origine introuvable : main/,
		);
		for (const repo of [root, api]) {
			expect(branchExists(repo, "feat/x")).toBe(false);
			expect(git(repo, "worktree", "list")).not.toContain("feat/x");
		}
		expect(existsSync(taskDir)).toBe(false);
		expect(readTask(home, "demo", "feat/x")).toBeNull();
	});

	test("les scripts reçoivent la liste des worktrees", () => {
		const { ctx, taskDir } = stack(
			"preset: ./p\nrepos:\n  - path: .\n  - path: ../api\n",
			{
				"p/process.yaml":
					"steps:\n  - id: build\n    agent: builder\n  - id: control\n    script: echo $FACTORY_WORKTREES && false\n    on_fail: build\n",
			},
		);
		start(ctx, "demande", "feat/x");
		expect(done(ctx)).toContain(
			`${join(taskDir, "demo")}:${join(taskDir, "api")}`,
		);
	});
});
