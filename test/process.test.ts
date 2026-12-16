import { describe, expect, test } from "bun:test";
import {
	advance,
	firstStep,
	goTo,
	ProcessError,
	parseProcess,
	resume,
	returnTo,
} from "../src/process";

const yaml = `
steps:
  - id: spec
    agent: spec
  - id: spec-validation
    human: approve
  - id: build
    agent: builder
  - id: control
    script: .factory/control.sh
    on_fail: build
  - id: reviews
    reviews: reviews.yaml
    on_fail: build
  - id: human-test
    human: feedback
    goto: [build, spec]
  - id: pr
    agent: pr
`;
const process = parseProcess(yaml, "process.yaml");

describe("parseProcess", () => {
	test("lit les étapes, leur type et leur cible", () => {
		expect(process.steps.map((s) => [s.id, s.type, s.target])).toEqual([
			["spec", "agent", "spec"],
			["spec-validation", "human", "approve"],
			["build", "agent", "builder"],
			["control", "script", ".factory/control.sh"],
			["reviews", "reviews", "reviews.yaml"],
			["human-test", "human", "feedback"],
			["pr", "agent", "pr"],
		]);
		expect(process.steps[3]?.on_fail).toBe("build");
		expect(process.steps[5]?.goto).toEqual(["build", "spec"]);
	});

	test.each([
		["steps: []\n", /au moins une étape/],
		["autre: 1\n", /doit contenir steps/],
		["steps:\n  - agent: spec\n", /steps\[0\]\.id est obligatoire/],
		[
			"steps:\n  - id: a\n    agent: x\n  - id: a\n    agent: y\n",
			/id en double : a/,
		],
		[
			"steps:\n  - id: a\n",
			/étape a : un type parmi agent, script, reviews, human/,
		],
		[
			"steps:\n  - id: a\n    agent: x\n    script: y\n",
			/étape a : un seul type/,
		],
		[
			"steps:\n  - id: a\n    human: peut-etre\n",
			/étape a : human vaut approve ou feedback/,
		],
		[
			"steps:\n  - id: a\n    script: x\n    on_fail: zz\n",
			/étape a : on_fail vise une étape inconnue : zz/,
		],
		[
			"steps:\n  - id: a\n    human: feedback\n    goto: [zz]\n",
			/étape a : goto vise une étape inconnue : zz/,
		],
		[
			"steps:\n  - id: a\n    agent: x\n    bizarre: 1\n",
			/étape a : clé inconnue : bizarre/,
		],
	])("erreur lisible pour %p", (text, message) => {
		expect(() => parseProcess(text, "p.yaml")).toThrow(ProcessError);
		expect(() => parseProcess(text, "p.yaml")).toThrow(message);
	});
});

describe("moteur", () => {
	const at = (step: string, failed_reviews = 0) =>
		({ step, status: "active", failed_reviews }) as const;

	test("commence à la première étape", () => {
		expect(firstStep(process)).toEqual(at("spec"));
	});

	test("une étape réussie passe à la suivante", () => {
		expect(advance(process, at("spec"), "ok", 15)).toEqual(
			at("spec-validation"),
		);
	});

	test("la dernière étape réussie termine la tâche", () => {
		expect(advance(process, at("pr"), "ok", 15)).toEqual({
			step: "pr",
			status: "done",
			failed_reviews: 0,
		});
	});

	test("un échec renvoie à on_fail", () => {
		expect(advance(process, at("control"), "fail", 15)).toEqual(at("build"));
	});

	test("un échec sans on_fail est refusé", () => {
		expect(() => advance(process, at("build"), "fail", 15)).toThrow(
			/l'étape build ne peut pas échouer/,
		);
	});

	test("un échec de review incrémente le compteur, un succès le remet à zéro", () => {
		expect(advance(process, at("reviews", 2), "fail", 15)).toEqual(
			at("build", 3),
		);
		expect(advance(process, at("reviews", 3), "ok", 15)).toEqual(
			at("human-test", 0),
		);
	});

	test("le compteur survit aux étapes entre build et reviews", () => {
		expect(advance(process, at("build", 3), "ok", 15)).toEqual(
			at("control", 3),
		);
	});

	test("au max d'échecs d'affilée, la tâche attend la décision du dev", () => {
		expect(advance(process, at("reviews", 14), "fail", 15)).toEqual({
			step: "build",
			status: "blocked",
			failed_reviews: 15,
		});
	});

	test("resume relance une tâche bloquée avec un compteur à zéro", () => {
		expect(
			resume({ step: "build", status: "blocked", failed_reviews: 15 }),
		).toEqual(at("build"));
	});

	test("une tâche bloquée ou terminée n'avance plus", () => {
		const blocked = {
			step: "build",
			status: "blocked",
			failed_reviews: 15,
		} as const;
		expect(() => advance(process, blocked, "ok", 15)).toThrow(/bloquée/);
		const done = { step: "pr", status: "done", failed_reviews: 0 } as const;
		expect(() => advance(process, done, "ok", 15)).toThrow(/terminée/);
	});

	test("goto va vers une étape autorisée par l'étape courante", () => {
		expect(goTo(process, at("human-test"), "spec")).toEqual(at("spec"));
		expect(() => goTo(process, at("human-test"), "pr")).toThrow(
			/depuis human-test : goto possible vers build, spec/,
		);
		expect(() => goTo(process, at("build"), "spec")).toThrow(
			/l'étape build n'accepte pas de goto/,
		);
	});
});

describe("returnTo", () => {
	const at = (step: string) =>
		({ step, status: "active", failed_reviews: 1 }) as const;

	test("une étape humaine renvoie à l'étape agent qui la précède", () => {
		expect(returnTo(process, at("spec-validation"))).toEqual(at("spec"));
	});

	test("refuse une étape sans agent avant elle", () => {
		const p = parseProcess("steps:\n  - id: v\n    human: approve\n", "p.yaml");
		expect(() => returnTo(p, at("v"))).toThrow(/aucune étape agent avant v/);
	});
});
