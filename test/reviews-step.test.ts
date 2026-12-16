import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { status } from "../src/commands/status";
import { step } from "../src/commands/step";
import { loadConfig } from "../src/config";
import { j3 } from "./fixture-j3";

function atReviews() {
	const f = j3();
	f.moveTo("build");
	const out = done(f.ctx);
	const pending = join(f.reports, "review-code-review.md");
	const review = (verdict: string) =>
		writeFileSync(
			pending,
			`---\nverdict: ${verdict}\n---\nAvis de la review.\n`,
		);
	return { ...f, out, pending, review };
}

describe("étape reviews", () => {
	test("après le build, attend la review IA de l'agent et dit où déposer le rapport", () => {
		const { out, pending, task } = atReviews();
		expect(out).toContain("step: reviews\n");
		expect(out).toContain("- tests : `sh tests.sh`, lancée par le CLI.");
		expect(out).toContain(
			`- code-review : lancez \`/code-review high\` dans le worktree, puis écrivez son rapport dans ${pending}`,
		);
		expect(out).toContain("`verdict: pass`");
		expect(task().history.map((h) => h.step)).toEqual(["build"]);
	});

	test("tout passe : le CLI lance les scripts, lit le verdict et avance", () => {
		const { ctx, worktree, reports, pending, review, task } = atReviews();
		writeFileSync(join(worktree, "ok"), "");
		review("pass");
		const out = done(ctx);
		expect(out).toContain("step: human-test\n");
		expect(out).toContain("last_outcome: ok\n");
		expect(task().progress.failed_reviews).toBe(0);
		expect(existsSync(pending)).toBe(false);
		const report = readFileSync(join(reports, "01-reviews.md"), "utf8");
		expect(report).toContain("Résultat : réussite");
		expect(report).toContain("tests de feat/x");
		expect(report).toContain("Avis de la review.");
	});

	test("un verdict fail renvoie au build avec le rapport et compte l'échec", () => {
		const { ctx, worktree, reports, review, task } = atReviews();
		writeFileSync(join(worktree, "ok"), "");
		review("fail");
		const out = done(ctx);
		expect(out).toContain("step: build\n");
		expect(out).toContain("failed_reviews: 1/2\n");
		expect(out).toContain("## Rapport à corriger");
		expect(out).toContain("| code-review | échec |");
		expect(task().last_report).toBe(join(reports, "01-reviews.md"));
	});

	test("un script de review en échec fait échouer l'étape", () => {
		const { ctx, review, task } = atReviews();
		review("pass");
		done(ctx);
		expect(task().progress).toMatchObject({ step: "build", failed_reviews: 1 });
	});

	test("sans le rapport de l'agent, done refuse et l'état reste intact", () => {
		const { ctx, pending, task } = atReviews();
		const before = task();
		expect(() => done(ctx)).toThrow(
			`rapport de la review code-review manquant : ${pending}`,
		);
		expect(task()).toEqual(before);
	});

	test("au maximum d'échecs d'affilée, la tâche se bloque avec un récap", () => {
		const { ctx, review, reports, task, home, root } = atReviews();
		review("fail");
		done(ctx);
		done(ctx);
		review("fail");
		const out = done(ctx);
		expect(task().progress).toEqual({
			step: "build",
			status: "blocked",
			failed_reviews: 2,
		});
		expect(out).toContain("status: blocked\n");
		expect(out).toContain("# Tâche bloquée");
		expect(out).toContain("2 reviews en échec d'affilée (maximum : 2)");
		expect(out).toContain(join(reports, "01-reviews.md"));
		expect(out).toContain(join(reports, "02-reviews.md"));
		expect(out).toContain("`factory approve`");
		expect(step(ctx)).toBe(
			out.replace(/last_step: .*\nlast_outcome: .*\n/, ""),
		);
		expect(() => done(ctx)).toThrow(/bloquée/);
		expect(status(loadConfig(root), home)).toContain("bloquée");
	});

	test("des reviews toutes en script s'enchaînent après le build", () => {
		const f = j3({
			reviews: "reviews:\n  - id: tests\n    script: sh tests.sh\n",
		});
		writeFileSync(join(f.worktree, "ok"), "");
		f.moveTo("build");
		expect(done(f.ctx)).toContain("step: human-test\n");
	});
});
