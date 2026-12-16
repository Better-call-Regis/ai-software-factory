import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { readTask, saveTask } from "../src/state";
import { demoProject } from "./helpers";

const PROCESS = `steps:
  - id: build
    agent: builder
  - id: control
    script: .factory/control.sh
    on_fail: build
  - id: lint
    script: sh lint.sh
    on_fail: build
  - id: doc
    agent: spec
  - id: validation
    human: approve
  - id: reviews
    reviews: reviews.yaml
    on_fail: build
`;

function started(config = "preset: ./presets/test\n") {
	const project = demoProject(
		{
			".factory/config.yaml": config,
			"presets/test/process.yaml": PROCESS,
			".factory/control.sh":
				'#!/bin/sh\necho "contrôle de $FACTORY_BRANCH"\ntest -f ok\n',
			"lint.sh": "echo lint ok\n",
		},
		[".factory/control.sh"],
	);
	const ctx = { cwd: project.root, home: project.home };
	start(ctx, "ajoute un export PDF", "feat/x");
	const worktree = join(project.home, "worktrees/demo/feat/x/demo");
	const task = () => {
		const t = readTask(project.home, "demo", "feat/x");
		if (!t) throw new Error("tâche absente");
		return t;
	};
	return { ...project, ctx, worktree, task };
}

describe("factory done", () => {
	test("clôt l'étape agent, lance le contrôle, et renvoie au build avec le rapport s'il échoue", () => {
		const { ctx, home, task } = started();
		const out = done(ctx);

		const report = join(home, "reports/demo/feat/x/01-control.md");
		expect(out).toContain("step: build\n");
		expect(out).toContain("last_step: control\n");
		expect(out).toContain("last_outcome: fail\n");
		expect(out).toContain(`report: ${report}\n`);
		expect(out).toContain("## Rapport à corriger");
		expect(out).toContain("Le script control a échoué (code 1)");
		expect(out).toContain("contrôle de feat/x");

		expect(readFileSync(report, "utf8")).toContain("contrôle de feat/x");
		expect(task().progress).toEqual({
			step: "build",
			status: "active",
			failed_reviews: 0,
		});
		expect(task().last_report).toBe(report);
		expect(task().history.map((h) => [h.step, h.outcome])).toEqual([
			["build", "ok"],
			["control", "fail"],
		]);
		expect(step(ctx)).toContain("## Rapport à corriger");
	});

	test("enchaîne les scripts qui passent jusqu'à l'étape agent suivante", () => {
		const { ctx, home, worktree, task } = started();
		done(ctx);
		writeFileSync(join(worktree, "ok"), "");
		const out = done(ctx);
		expect(out).toContain("step: doc\n");
		expect(out).toContain("last_step: lint\n");
		expect(out).toContain("last_outcome: ok\n");
		expect(out).not.toContain("Rapport à corriger");
		expect(task().last_report).toBeNull();
		expect(task().history.map((h) => [h.step, h.outcome])).toEqual([
			["build", "ok"],
			["control", "fail"],
			["build", "ok"],
			["control", "ok"],
			["lint", "ok"],
		]);
		expect(
			readFileSync(join(home, "reports/demo/feat/x/02-control.md"), "utf8"),
		).toContain("Code de sortie : 0");
	});

	test("écrit les rapports dans reports_dir quand la config en définit un", () => {
		const { ctx, root } = started(
			"preset: ./presets/test\nreports_dir: .factory/reports\n",
		);
		const out = done(ctx);
		expect(out).toContain(
			`report: ${join(root, ".factory/reports/feat/x/01-control.md")}\n`,
		);
	});

	test("lance le script courant si la tâche s'est arrêtée dessus", () => {
		const { ctx, home, worktree, task } = started();
		saveTask(home, {
			...task(),
			progress: { ...task().progress, step: "control" },
		});
		writeFileSync(join(worktree, "ok"), "");
		expect(done(ctx)).toContain("step: doc\n");
		expect(task().history.map((h) => h.step)).toEqual(["control", "lint"]);
	});

	test("refuse de clore une étape humaine", () => {
		const { ctx, home, task } = started();
		saveTask(home, {
			...task(),
			progress: { ...task().progress, step: "validation" },
		});
		expect(() => done(ctx)).toThrow(
			/validation est une étape humaine : utilisez factory approve ou factory feedback/,
		);
	});

	test("les reviews arrivent en J3", () => {
		const { ctx, home, task } = started();
		saveTask(home, {
			...task(),
			progress: { ...task().progress, step: "reviews" },
		});
		expect(() => done(ctx)).toThrow(
			/les étapes reviews ne sont pas encore disponibles/,
		);
	});

	test("un script introuvable laisse l'état intact", () => {
		const { ctx, home, worktree, task } = started();
		Bun.spawnSync(["rm", join(worktree, ".factory/control.sh")]);
		const before = task();
		expect(() => done(ctx)).toThrow(
			/script introuvable : .factory\/control.sh/,
		);
		expect(readTask(home, "demo", "feat/x")).toEqual(before);
	});

	test("la dernière étape close termine la tâche", () => {
		const PROCESS_COURT = "steps:\n  - id: build\n    agent: builder\n";
		const project = demoProject({
			".factory/config.yaml": "preset: ./p\n",
			"p/process.yaml": PROCESS_COURT,
		});
		const ctx = { cwd: project.root, home: project.home };
		start(ctx, "demande", "feat/court");
		const out = done(ctx);
		expect(out).toContain("status: done\n");
		expect(out).toContain("# Tâche terminée");
		expect(() => done(ctx)).toThrow(/aucune tâche en cours/);
	});
});
