import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { readTask } from "../src/state";
import { demoProject, git, tmp, writeTree } from "./helpers";

describe("factory start", () => {
	test("crée la tâche, son worktree sur la branche, et renvoie la première étape", () => {
		const { root, home } = demoProject();
		const out = start(
			{ cwd: root, home },
			"ajoute un export PDF",
			"feat/export-pdf",
		);

		const taskDir = join(home, "worktrees/demo/feat/export-pdf");
		const worktree = join(taskDir, "demo");
		expect(git(worktree, "branch", "--show-current")).toBe("feat/export-pdf");
		expect(existsSync(join(worktree, ".factory/config.yaml"))).toBe(true);

		expect(readTask(home, "demo", "feat/export-pdf")).toMatchObject({
			project: "demo",
			project_root: root,
			branch: "feat/export-pdf",
			request: "ajoute un export PDF",
			preset: "default",
			progress: { step: "spec", status: "active", failed_reviews: 0 },
			task_dir: taskDir,
			worktrees: [{ repo: ".", path: worktree }],
			last_report: null,
		});
		expect(out).toStartWith(
			"---\ntask: feat/export-pdf\nstep: spec\ntype: agent\n",
		);
		expect(out).toContain("# Étape : spec");
	});

	test("trouve la config depuis un sous-dossier du projet", () => {
		const { root, home } = demoProject({ "src/app.ts": "" });
		start({ cwd: join(root, "src"), home }, "demande", "feat/a");
		expect(readTask(home, "demo", "feat/a")).not.toBeNull();
	});

	test.each([
		["", "feat/a", /la demande est vide/],
		["demande", undefined, /le nom de branche est obligatoire : --branch/],
		["demande", "feat a", /nom de branche invalide/],
	])("refuse une entrée invalide (%p, %p)", (request, branch, message) => {
		const { root, home } = demoProject();
		expect(() => start({ cwd: root, home }, request, branch)).toThrow(message);
	});

	test("refuse une branche qui existe déjà dans le repo", () => {
		const { root, home } = demoProject();
		git(root, "branch", "feat/a");
		expect(() => start({ cwd: root, home }, "demande", "feat/a")).toThrow(
			/la branche feat\/a existe déjà dans demo/,
		);
	});

	test("refuse un projet sans config", () => {
		expect(() =>
			start({ cwd: tmp(), home: tmp() }, "demande", "feat/a"),
		).toThrow(/aucune config factory trouvée/);
	});

	test("refuse un projet qui n'est pas un repo git", () => {
		const root = tmp();
		writeTree(root, { "factory.yaml": "" });
		expect(() =>
			start({ cwd: root, home: tmp() }, "demande", "feat/a"),
		).toThrow(/n'est pas un repo git/);
	});

	test("ne laisse ni état ni dossier si le worktree échoue", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "base_branch: develop\n",
		});
		expect(() => start({ cwd: root, home }, "demande", "feat/a")).toThrow(
			/branche d'origine introuvable : develop/,
		);
		expect(readTask(home, "demo", "feat/a")).toBeNull();
		expect(existsSync(join(home, "worktrees/demo/feat/a"))).toBe(false);
	});
});
