import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { done } from "../src/commands/done";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { readTask } from "../src/state";
import { commitIn, stack } from "./fixture-stack";

const CONFIG =
	"preset: ./p\nbase_branch: main\nrepos:\n  - path: .\n  - path: ../api\n  - path: ../infra\n";
const PROCESS =
	"steps:\n  - id: build\n    agent: builder\n  - id: pr\n    agent: pr\n";

function atPr() {
	const s = stack(CONFIG, { "p/process.yaml": PROCESS });
	start(s.ctx, "ajoute un export PDF", "feat/x");
	commitIn(join(s.taskDir, "demo"), "front.ts");
	commitIn(join(s.taskDir, "api"), "export.ts");
	done(s.ctx);
	const task = () => readTask(s.home, "demo", "feat/x");
	return { ...s, task };
}

const A = "https://github.com/acme/demo/pull/1";
const B = "https://github.com/acme/api/pull/2";

describe("étape pr", () => {
	test("liste les repos modifiés et la branche d'origine", () => {
		const { ctx, taskDir } = atPr();
		const out = step(ctx);
		expect(out).toContain("step: pr\n");
		expect(out).toContain(
			`## Repos modifiés\n\nUne PR par repo, de feat/x vers main :\n\n- demo : ${join(taskDir, "demo")}\n- api : ${join(taskDir, "api")}`,
		);
		expect(out).not.toContain(`- infra : ${join(taskDir, "infra")}\n`);
		expect(out).toContain("factory done --pr <adresse> --pr <adresse>");
	});

	test("done exige une adresse de PR par repo modifié", () => {
		const { ctx } = atPr();
		expect(() => done(ctx)).toThrow(
			/l'étape pr attend une adresse par PR : 2 repos modifiés \(demo, api\), 0 adresse reçue/,
		);
		expect(() => done(ctx, undefined, [A])).toThrow(
			/2 repos modifiés \(demo, api\), 1 adresse reçue/,
		);
		expect(() => done(ctx, undefined, [A, "pas-une-url"])).toThrow(
			/adresse de PR invalide : pas-une-url/,
		);
	});

	test("avec les adresses, la tâche se termine et les garde", () => {
		const { ctx, task } = atPr();
		const out = done(ctx, undefined, [A, B]);
		expect(out).toContain("status: done\n");
		expect(out).toContain(
			`# Tâche terminée\n\nToutes les étapes de feat/x sont closes.\n\n## PR\n\n- ${A}\n- ${B}`,
		);
		expect(task()?.prs).toEqual([A, B]);
		expect(task()?.history.at(-1)).toMatchObject({
			step: "pr",
			outcome: "ok",
			detail: `${A} ${B}`,
		});
	});

	test("--pr est refusé hors de l'étape pr", () => {
		const s = stack(CONFIG, { "p/process.yaml": PROCESS });
		start(s.ctx, "demande", "feat/x");
		expect(() => done(s.ctx, undefined, [A])).toThrow(
			/--pr n'est accepté qu'à l'étape pr/,
		);
	});

	test("sans repo modifié, l'étape pr se clôt sans adresse", () => {
		const s = stack(CONFIG, { "p/process.yaml": PROCESS });
		start(s.ctx, "demande", "feat/x");
		done(s.ctx);
		expect(step(s.ctx)).toContain("Aucun repo modifié");
		expect(done(s.ctx)).toContain("status: done\n");
	});
});
