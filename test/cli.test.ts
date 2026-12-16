import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createTask } from "../src/state";
import { demoProject, tmp, writeTree } from "./helpers";

const CLI = join(import.meta.dir, "../src/cli.ts");

function run(
	args: string[],
	cwd: string,
	home: string,
	extra: Record<string, string> = {},
) {
	const env: Record<string, string | undefined> = {
		...process.env,
		FACTORY_HOME: home,
		FACTORY_CLAUDE_DIR: join(home, "claude"),
		...extra,
	};
	if (!("CLAUDECODE" in extra)) delete env.CLAUDECODE;
	const proc = Bun.spawnSync(["bun", CLI, ...args], { cwd, env });
	return {
		code: proc.exitCode,
		out: proc.stdout.toString(),
		err: proc.stderr.toString(),
	};
}

function project(config = "max_failed_reviews: 10\n") {
	const root = join(tmp(), "demo");
	writeTree(root, { ".factory/config.yaml": config });
	return root;
}

const task = (
	branch: string,
	step: string,
	status = "active",
	failed_reviews = 0,
	name = "demo",
) => ({
	project: name,
	project_root: `/src/${name}`,
	branch,
	request: `demande ${branch}`,
	preset: "default",
	progress: { step, status, failed_reviews } as never,
	task_dir: `/w/${name}/${branch}`,
	worktrees: [],
	last_report: null,
});

describe("factory status", () => {
	test("sans tâche, le dit dans un document Markdown avec en-tête", () => {
		const r = run(["status"], project(), tmp());
		expect(r.code).toBe(0);
		expect(r.out).toBe(
			"---\nproject: demo\npreset: default\ntasks: 0\n---\n# Tâches de demo\n\nAucune tâche en cours.\n",
		);
	});

	test("liste les tâches en cours du projet avec leur étape et leurs échecs de review", () => {
		const home = tmp();
		createTask(
			home,
			task("feat/a", "build", "active", 3),
			new Date("2026-12-16T10:00:00Z"),
		);
		createTask(
			home,
			task("feat/b", "build", "blocked", 10),
			new Date("2026-12-16T11:00:00Z"),
		);
		createTask(
			home,
			task("feat/c", "pr", "done"),
			new Date("2026-12-16T12:00:00Z"),
		);
		createTask(home, task("feat/d", "spec", "active", 0, "autre"));
		const r = run(["status"], project(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("tasks: 2\n");
		expect(r.out).toContain(
			[
				"| Branche | Étape | État | Reviews en échec | Demande |",
				"| --- | --- | --- | --- | --- |",
				"| feat/b | build | bloquée : le développeur décide s'il continue | 10/10 | demande feat/b |",
				"| feat/a | build | en cours | 3/10 | demande feat/a |",
			].join("\n"),
		);
	});

	test("hors d'un projet, liste les tâches de tous les projets", () => {
		const home = tmp();
		createTask(home, task("feat/a", "build"));
		createTask(home, task("feat/d", "spec", "active", 0, "autre"));
		const r = run(["status"], tmp(), home);
		expect(r.code).toBe(0);
		expect(r.out).toContain("project: null\n");
		expect(r.out).toContain("| Projet | Branche |");
		expect(r.out).toContain("| autre | feat/d | spec |");
	});

	test("une config invalide donne une erreur lisible et le code 1", () => {
		const r = run(["status"], project("inconnue: 1\n"), tmp());
		expect(r.code).toBe(1);
		expect(r.err).toContain("clé inconnue : inconnue");
	});
});

describe("factory", () => {
	test("--version affiche la version", () => {
		expect(run(["--version"], tmp(), tmp()).out.trim()).toMatch(
			/^\d+\.\d+\.\d+$/,
		);
	});

	test("une commande inconnue affiche l'aide et le code 2", () => {
		const r = run(["inconnue"], tmp(), tmp());
		expect(r.code).toBe(2);
		expect(r.err).toContain("commande inconnue : inconnue");
		expect(r.err).toContain("factory status");
	});

	test("start, step et done s'enchaînent depuis le terminal", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "preset: ./p\n",
			"p/process.yaml":
				"steps:\n  - id: build\n    agent: builder\n  - id: doc\n    agent: spec\n",
		});
		const s = run(
			["start", "ajoute un export PDF", "--branch", "feat/x"],
			root,
			home,
		);
		expect(s.err).toBe("");
		expect(s.code).toBe(0);
		expect(s.out).toContain("step: build\n");
		expect(run(["step"], root, home).out).toBe(s.out);
		const d = run(["done", "--branch", "feat/x"], root, home);
		expect(d.code).toBe(0);
		expect(d.out).toContain("step: doc\n");
		expect(d.out).toContain("last_step: build\n");
	});

	test("start sans --branch échoue avec le code 1", () => {
		const { root, home } = demoProject();
		const r = run(["start", "demande"], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toContain("--branch");
	});

	test("approve et feedback depuis le terminal", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "preset: ./p\n",
			"p/process.yaml":
				"steps:\n  - id: spec\n    agent: spec\n  - id: v\n    human: approve\n  - id: build\n    agent: builder\n",
		});
		run(["start", "demande", "--branch", "feat/x"], root, home);
		run(["done"], root, home);
		const f = run(
			["feedback", "ajoute", "un", "cas", "--branch", "feat/x"],
			root,
			home,
		);
		expect(f.code).toBe(0);
		expect(f.out).toContain("step: spec\n");
		expect(f.out).toContain("ajoute un cas");
		run(["done"], root, home);
		const a = run(["approve"], root, home);
		expect(a.code).toBe(0);
		expect(a.out).toContain("step: build\n");
		const g = run(["feedback", "x", "--goto", "spec"], root, home);
		expect(g.code).toBe(1);
		expect(g.err).toContain("n'est pas humaine");
	});

	test("done --pr enregistre les adresses des PR", () => {
		const { root, home } = demoProject({
			".factory/config.yaml": "preset: ./p\n",
			"p/process.yaml": "steps:\n  - id: pr\n    agent: pr\n",
		});
		run(["start", "demande", "--branch", "feat/x"], root, home);
		const wt = join(home, "worktrees/demo/feat/x/demo");
		Bun.spawnSync(["sh", "-c", "echo x > f && git add f && git commit -qm f"], {
			cwd: wt,
		});
		const r = run(["done", "--pr", "https://example.com/pr/1"], root, home);
		expect(r.err).toBe("");
		expect(r.out).toContain("- https://example.com/pr/1");
	});
});

describe("factory add-preset", () => {
	test("ajoute un preset local depuis le terminal", () => {
		const { root, home } = demoProject({
			"p/agents/builder.md": "---\nname: builder\nrole: Construit\n---\nx\n",
		});
		const r = run(["add-preset", "p"], root, home);
		expect(r.err).toBe("");
		expect(r.out).toContain("# Preset p ajouté");
	});

	test("sans dossier, donne l'usage", () => {
		const { root, home } = demoProject();
		const r = run(["add-preset"], root, home);
		expect(r.code).toBe(1);
		expect(r.err).toContain("factory add-preset <dossier ou URL git>");
	});
});

describe("factory --init", () => {
	const fakeClaude = () => {
		const dir = tmp();
		const bin = join(dir, "claude");
		writeTree(dir, {
			claude: `#!/bin/sh\nprintf '%s' "$1" > "${dir}/prompt.txt"\n`,
		});
		Bun.spawnSync(["chmod", "+x", bin]);
		return { bin, prompt: join(dir, "prompt.txt") };
	};

	test("dans Claude Code, renvoie le prompt d'init et installe le skill", () => {
		const { root, home } = demoProject();
		const r = run(["--init"], root, home, { CLAUDECODE: "1" });
		expect(r.code).toBe(0);
		expect(r.out).toContain("type: init\n");
		expect(r.out).toContain("# Initialisation de factory");
		expect(
			Bun.file(join(home, "claude/skills/factory/SKILL.md")).size,
		).toBeGreaterThan(0);
	});

	test("depuis un terminal, ouvre une session Claude Code avec le prompt", () => {
		const { root, home } = demoProject();
		const claude = fakeClaude();
		const r = run(["--init", "--project"], root, home, {
			FACTORY_CLAUDE_BIN: claude.bin,
		});
		expect(r.code).toBe(0);
		expect(require("node:fs").readFileSync(claude.prompt, "utf8")).toContain(
			"# Initialisation de factory",
		);
	});

	test("une commande lancée sans config démarre l'init", () => {
		const root = join(tmp(), "neuf");
		require("./helpers").initRepo(root);
		const home = tmp();
		const r = run(["start", "demande", "--branch", "feat/x"], root, home, {
			CLAUDECODE: "1",
		});
		expect(r.code).toBe(0);
		expect(r.out).toContain("type: init\n");
		expect(r.out).toContain("reason: aucune config factory trouvée\n");
		const claude = fakeClaude();
		expect(run([], root, home, { FACTORY_CLAUDE_BIN: claude.bin }).code).toBe(
			0,
		);
		expect(require("node:fs").readFileSync(claude.prompt, "utf8")).toContain(
			"Initialisation",
		);
	});

	test("sans argument, avec une config, affiche l'aide", () => {
		const { root, home } = demoProject();
		expect(run([], root, home).out).toContain("Usage");
	});

	test("une session Claude Code introuvable donne une erreur lisible", () => {
		const { root, home } = demoProject();
		const r = run(["--init"], root, home, {
			FACTORY_CLAUDE_BIN: "/absent/claude",
		});
		expect(r.code).toBe(1);
		expect(r.err).toContain(
			"impossible de lancer Claude Code (/absent/claude)",
		);
	});
});
