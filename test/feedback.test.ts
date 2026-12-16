import { describe, expect, test } from "bun:test";
import { done } from "../src/commands/done";
import { feedback } from "../src/commands/feedback";
import { j3 } from "./fixture-j3";

describe("factory feedback", () => {
	test("à une validation, renvoie les retours à l'étape agent précédente", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("spec-validation");
		const out = feedback(ctx, "ajoute le cas d'un document vide");
		expect(out).toContain("step: spec\n");
		expect(out).toContain("last_outcome: feedback\n");
		expect(out).toContain(
			"## Retours du développeur\n\nÀ l'étape spec-validation :\n\najoute le cas d'un document vide",
		);
		expect(task().feedback).toMatchObject({
			step: "spec-validation",
			text: "ajoute le cas d'un document vide",
		});
		expect(task().history.at(-1)).toMatchObject({
			step: "spec-validation",
			outcome: "feedback",
			detail: "ajoute le cas d'un document vide",
		});
	});

	test("les retours restent affichés jusqu'à la fin de l'étape qui les traite", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("spec-validation");
		feedback(ctx, "retour");
		done(ctx);
		expect(task().feedback).toBeNull();
		expect(task().progress.step).toBe("spec-validation");
	});

	test("au test humain, l'agent choisit la destination avec --goto", () => {
		const { ctx, task, moveTo } = j3();
		moveTo("human-test");
		expect(() => feedback(ctx, "le bouton ne marche pas")).toThrow(
			/précisez la destination : --goto build ou --goto spec/,
		);
		expect(feedback(ctx, "le bouton ne marche pas", "build")).toContain(
			"step: build\n",
		);
		expect(task().feedback?.step).toBe("human-test");
		moveTo("human-test");
		expect(() => feedback(ctx, "x", "pr")).toThrow(
			/goto possible vers build, spec/,
		);
	});

	test("--goto est refusé hors du test humain", () => {
		const { ctx, moveTo } = j3();
		moveTo("spec-validation");
		expect(() => feedback(ctx, "x", "build")).toThrow(
			/--goto n'est accepté qu'aux étapes qui listent un goto/,
		);
	});

	test("refuse des retours vides ou hors d'une étape humaine", () => {
		const { ctx, moveTo } = j3();
		expect(() => feedback(ctx, "x")).toThrow(/l'étape spec n'est pas humaine/);
		moveTo("spec-validation");
		expect(() => feedback(ctx, "  ")).toThrow(/les retours sont vides/);
	});
});
