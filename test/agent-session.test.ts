import { describe, expect, test } from "bun:test";
import {
	inCodexSandbox,
	insideAgent,
	openingCommand,
} from "../src/agent-session";
import { tmp, writeTree } from "./helpers";

/** A folder holding fake programs with these names, to use as a PATH. */
function path(...names: string[]): string {
	const dir = tmp();
	writeTree(dir, Object.fromEntries(names.map((n) => [n, "#!/bin/sh\n"])));
	for (const n of names) Bun.spawnSync(["chmod", "+x", `${dir}/${n}`]);
	return dir;
}

describe("insideAgent", () => {
	test("knows a command run by Claude Code, OpenCode or Codex", () => {
		expect(insideAgent({ CLAUDECODE: "1" })).toBe(true);
		expect(insideAgent({ OPENCODE: "1" })).toBe(true);
		expect(insideAgent({ CODEX_THREAD_ID: "019f" })).toBe(true);
		expect(insideAgent({ CODEX_SANDBOX: "seatbelt" })).toBe(true);
	});

	test("is false in the developer's terminal", () => {
		expect(insideAgent({ TERM: "xterm" })).toBe(false);
	});
});

describe("inCodexSandbox", () => {
	test("is true for a command of the developer's Codex session", () => {
		expect(inCodexSandbox({ CODEX_SANDBOX: "seatbelt" })).toBe(true);
		expect(inCodexSandbox({ CODEX_THREAD_ID: "019f" })).toBe(false);
	});

	test("is false for a subagent of factory run, which may write what it needs", () => {
		expect(
			inCodexSandbox({ CODEX_SANDBOX: "seatbelt", FACTORY_HEADLESS: "1" }),
		).toBe(false);
	});
});

describe("openingCommand", () => {
	test("opens the first coding agent installed, with the prompt", () => {
		const open = (...names: string[]) =>
			openingCommand("do it", { PATH: path(...names) }, "/nowhere").command;
		expect(open("claude", "codex", "opencode")).toEqual(["claude", "do it"]);
		expect(open("codex", "opencode")).toEqual([
			"opencode",
			"--prompt",
			"do it",
		]);
		expect(open("codex")).toEqual(["codex", "do it"]);
	});

	test("finds opencode in ~/.opencode/bin, outside the PATH", () => {
		const home = tmp();
		writeTree(home, { ".opencode/bin/opencode": "" });
		expect(openingCommand("do it", { PATH: path() }, home).command).toEqual([
			`${home}/.opencode/bin/opencode`,
			"--prompt",
			"do it",
		]);
	});

	test("a binary the developer names wins over the installed ones", () => {
		expect(
			openingCommand(
				"do it",
				{ PATH: path("claude"), FACTORY_CODEX_BIN: "/x/codex" },
				"/nowhere",
			).command,
		).toEqual(["/x/codex", "do it"]);
	});

	test("without any coding agent, says which ones to install", () => {
		expect(() => openingCommand("do it", { PATH: path() }, "/nowhere")).toThrow(
			/no coding agent found: install Claude Code, OpenCode or Codex/,
		);
	});
});
