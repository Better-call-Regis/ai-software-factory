import { expect, test } from "bun:test";
import { join } from "node:path";
import { AgentError, readAgent } from "../src/agent";
import { tmp, writeTree } from "./helpers";

test("readAgent sépare l'en-tête du prompt", () => {
	const dir = tmp();
	writeTree(dir, {
		"builder.md":
			"---\nname: builder\nrole: Implémente\nmodel: opus\n---\nTu implémentes.\n",
	});
	expect(readAgent(join(dir, "builder.md"))).toEqual({
		name: "builder",
		role: "Implémente",
		meta: { name: "builder", role: "Implémente", model: "opus" },
		prompt: "Tu implémentes.",
	});
});

test("readAgent exige un en-tête avec name et role", () => {
	const dir = tmp();
	writeTree(dir, {
		"a.md": "Pas d'en-tête\n",
		"b.md": "---\nname: b\n---\nx\n",
	});
	expect(() => readAgent(join(dir, "a.md"))).toThrow(AgentError);
	expect(() => readAgent(join(dir, "a.md"))).toThrow(/en-tête YAML manquant/);
	expect(() => readAgent(join(dir, "b.md"))).toThrow(/role est obligatoire/);
});
