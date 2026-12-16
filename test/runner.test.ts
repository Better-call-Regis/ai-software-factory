import { expect, test } from "bun:test";
import { runScript, ScriptError } from "../src/runner";
import { tmp, writeTree } from "./helpers";

test("un script qui sort à 0 réussit, sa sortie est gardée", () => {
	const dir = tmp();
	writeTree(dir, { "ok.sh": "echo bonjour\necho erreur >&2\n" });
	const r = runScript("sh ok.sh", dir, {});
	expect(r).toMatchObject({ ok: true, code: 0 });
	expect(r.output).toContain("bonjour");
	expect(r.output).toContain("erreur");
});

test("un script qui sort autrement échoue, et reçoit les variables de la tâche", () => {
	const dir = tmp();
	writeTree(dir, { "ko.sh": 'echo "branche $FACTORY_BRANCH"\nexit 3\n' });
	const r = runScript("sh ko.sh", dir, { FACTORY_BRANCH: "feat/x" });
	expect(r).toMatchObject({ ok: false, code: 3 });
	expect(r.output).toContain("branche feat/x");
});

test("un script introuvable donne une erreur, pas un échec", () => {
	expect(() => runScript(".factory/control.sh --all", tmp(), {})).toThrow(
		ScriptError,
	);
	expect(() => runScript(".factory/control.sh", tmp(), {})).toThrow(
		/script introuvable : .factory\/control.sh/,
	);
});
