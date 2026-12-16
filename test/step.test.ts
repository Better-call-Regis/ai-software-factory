import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { readTask, saveTask } from "../src/state";
import { demoProject } from "./helpers";

function started() {
	const project = demoProject({
		".factory/config.yaml": "specs_dir: docs/specs/\n",
	});
	const ctx = { cwd: project.root, home: project.home };
	const out = start(ctx, "ajoute un export PDF", "feat/export-pdf");
	const worktree = join(project.home, "worktrees/demo/feat/export-pdf/demo");
	return { ...project, ctx, out, worktree };
}

function moveTo(home: string, stepId: string) {
	const task = readTask(home, "demo", "feat/export-pdf");
	if (!task) throw new Error("tâche absente");
	saveTask(home, { ...task, progress: { ...task.progress, step: stepId } });
}

describe("factory step", () => {
	test("renvoie l'étape agent : en-tête, rôle, prompt et contexte", () => {
		const { ctx, worktree } = started();
		const out = step(ctx);
		expect(out).toStartWith(
			[
				"---",
				"task: feat/export-pdf",
				"step: spec",
				"type: agent",
				"agent: spec",
				"status: active",
				"failed_reviews: 0/15",
				"---",
				"# Étape : spec",
			].join("\n"),
		);
		expect(out).toContain(
			"Rôle : Rédige la spec de la fonctionnalité demandée",
		);
		expect(out).toContain("Tu rédiges la spec de la demande");
		expect(out).toContain("- Demande : ajoute un export PDF");
		expect(out).toContain(`- Worktree demo : ${worktree}`);
		expect(out).toContain("- Dossier des specs : docs/specs/");
		expect(out).toContain("## Quand c'est fait\n\nLancez `factory done`.");
	});

	test("ne modifie pas l'état et renvoie la même chose que start", () => {
		const { ctx, home, out } = started();
		const before = readTask(home, "demo", "feat/export-pdf");
		expect(step(ctx)).toBe(out);
		expect(step(ctx)).toBe(out);
		expect(readTask(home, "demo", "feat/export-pdf")).toEqual(before);
	});

	test("trouve la tâche depuis son worktree, même avec plusieurs tâches", () => {
		const { ctx, home, worktree } = started();
		start(ctx, "autre demande", "feat/autre");
		expect(step({ cwd: join(worktree, ".factory"), home })).toContain(
			"task: feat/export-pdf",
		);
	});

	test("depuis le repo principal, demande --branch s'il y a plusieurs tâches", () => {
		const { ctx } = started();
		start(ctx, "autre demande", "feat/autre");
		expect(() => step(ctx)).toThrow(
			/plusieurs tâches en cours : feat\/autre, feat\/export-pdf. Précisez --branch/,
		);
		expect(step(ctx, "feat/autre")).toContain("task: feat/autre");
		expect(() => step(ctx, "feat/inconnue")).toThrow(
			/aucune tâche sur la branche feat\/inconnue/,
		);
	});

	test("sans tâche, propose factory start", () => {
		const { root, home } = demoProject();
		expect(() => step({ cwd: root, home })).toThrow(
			/aucune tâche en cours dans demo : lancez factory start/,
		);
	});

	test("une étape humaine attend le développeur", () => {
		const { ctx, home } = started();
		moveTo(home, "spec-validation");
		const out = step(ctx);
		expect(out).toContain("type: human\n");
		expect(out).toContain("human: approve\n");
		expect(out).toContain("# Étape : spec-validation");
		expect(out).toContain("factory approve");
		expect(out).toContain("factory feedback");
	});

	test("une étape script se lance par factory done", () => {
		const { ctx, home } = started();
		moveTo(home, "control");
		const out = step(ctx);
		expect(out).toContain("type: script\n");
		expect(out).toContain("script: .factory/control.sh\n");
		expect(out).toContain(
			"Lancez `factory done` : le CLI lance le script lui-même",
		);
	});
});
