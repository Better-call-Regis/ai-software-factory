import { expect, test } from "bun:test";
import { runScript, ScriptError } from "../src/runner";
import { tmp, writeTree } from "./helpers";

test("a script that exits with 0 passes, and its output is kept", () => {
	const dir = tmp();
	writeTree(dir, { "ok.sh": "echo hello\necho oops >&2\n" });
	const r = runScript("sh ok.sh", dir, {});
	expect(r).toMatchObject({ ok: true, code: 0 });
	expect(r.output).toContain("hello");
	expect(r.output).toContain("oops");
});

test("a script that exits otherwise fails, and gets the task variables", () => {
	const dir = tmp();
	writeTree(dir, { "ko.sh": 'echo "branch $FACTORY_BRANCH"\nexit 3\n' });
	const r = runScript("sh ko.sh", dir, { FACTORY_BRANCH: "feat/x" });
	expect(r).toMatchObject({ ok: false, code: 3 });
	expect(r.output).toContain("branch feat/x");
});

test("a missing script is an error, not a failure", () => {
	expect(() => runScript(".factory/control.sh --all", tmp(), {})).toThrow(
		ScriptError,
	);
	expect(() => runScript(".factory/control.sh", tmp(), {})).toThrow(
		/script not found: .factory\/control.sh/,
	);
});
