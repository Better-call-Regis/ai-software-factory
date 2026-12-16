import { expect, test } from "bun:test";
import { join } from "node:path";
import { AgentError, readAgent } from "../src/agent";
import { tmp, writeTree } from "./helpers";

test("readAgent splits the header from the prompt", () => {
	const dir = tmp();
	writeTree(dir, {
		"builder.md":
			"---\nname: builder\nrole: Implements\nmodel: opus\n---\nYou implement.\n",
	});
	expect(readAgent(join(dir, "builder.md"))).toEqual({
		name: "builder",
		role: "Implements",
		meta: { name: "builder", role: "Implements", model: "opus" },
		prompt: "You implement.",
	});
});

test("readAgent requires a header with name and role", () => {
	const dir = tmp();
	writeTree(dir, {
		"a.md": "No header\n",
		"b.md": "---\nname: b\n---\nx\n",
	});
	expect(() => readAgent(join(dir, "a.md"))).toThrow(AgentError);
	expect(() => readAgent(join(dir, "a.md"))).toThrow(/missing YAML header/);
	expect(() => readAgent(join(dir, "b.md"))).toThrow(/role is required/);
});
