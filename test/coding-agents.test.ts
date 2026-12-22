import { describe, expect, test } from "bun:test";
import { codingAgent, readableLog, runResult } from "../src/coding-agents";

const CLAUDE = [
	'{"type":"system","subtype":"init","session_id":"s1"}',
	'{"type":"assistant","message":{"content":[{"type":"text","text":"I write the spec."},{"type":"tool_use","name":"Bash","input":{"command":"bun test"}}]}}',
	'{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}',
	'{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"/w/spec.md","content":"x"}}]}}',
	'{"type":"result","subtype":"success","is_error":false,"result":"Spec written.","total_cost_usd":0.42}',
];

const OPENCODE = [
	'{"type":"step_start","part":{"type":"step-start"}}',
	'{"type":"tool_use","part":{"type":"tool","tool":"write","state":{"status":"completed","input":{"path":"/w/hello.txt","content":"hi"}}}}',
	'{"type":"step_finish","part":{"type":"step-finish","cost":0.01,"tokens":{"input":10}}}',
	'{"type":"tool_use","part":{"type":"tool","tool":"shell","state":{"status":"completed","input":{"command":"echo DONE"}}}}',
	'{"type":"text","part":{"type":"text","text":"Created hello.txt."}}',
	'{"type":"step_finish","part":{"type":"step-finish","cost":0.02}}',
];

const CODEX = [
	'{"type":"thread.started","thread_id":"t1"}',
	'{"type":"item.completed","item":{"id":"i0","type":"reasoning","text":"thinking"}}',
	'{"type":"item.completed","item":{"id":"i1","type":"command_execution","command":"bun test","exit_code":0}}',
	'{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"Tests pass."}}',
	'{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}',
];

describe("coding agents", () => {
	test("knows claude-code, codex and opencode, and names the unknown one", () => {
		expect(codingAgent("claude-code").id).toBe("claude-code");
		expect(codingAgent("codex").id).toBe("codex");
		expect(codingAgent("opencode").id).toBe("opencode");
		expect(() => codingAgent("aider", "p/agents/spec.md")).toThrow(
			"p/agents/spec.md: unknown coding agent: aider (claude-code, codex, opencode)",
		);
	});

	test("claude-code: headless command with the model, readable log and result", () => {
		const claude = codingAgent("claude-code");
		const cmd = claude.command("do it", "opus", {});
		expect(cmd[0]).toBe("claude");
		expect(cmd).toContain("-p");
		expect(cmd).toContain("stream-json");
		expect(
			cmd.slice(cmd.indexOf("--model"), cmd.indexOf("--model") + 2),
		).toEqual(["--model", "opus"]);
		expect(cmd.at(-1)).toBe("do it");
		expect(claude.command("x", null, { FACTORY_CLAUDE_BIN: "/fake" })[0]).toBe(
			"/fake",
		);
		expect(readableLog(claude, CLAUDE.join("\n"))).toEqual([
			"I write the spec.",
			"→ Bash: bun test",
			"→ Write: /w/spec.md",
			"Spec written.",
		]);
		expect(runResult(claude, CLAUDE.join("\n"))).toEqual({
			text: "Spec written.",
			cost: 0.42,
		});
	});

	test("opencode: headless command, readable log, last text and summed cost", () => {
		const oc = codingAgent("opencode");
		const cmd = oc.command("do it", "opencode/free", {
			FACTORY_OPENCODE_BIN: "/oc",
		});
		expect(cmd.slice(0, 2)).toEqual(["/oc", "run"]);
		expect(cmd).toContain("json");
		expect(cmd).toContain("--auto");
		// Otherwise a server started earlier, outside the sandbox, does the work.
		expect(cmd).toContain("--standalone");
		expect(cmd.slice(cmd.indexOf("-m"), cmd.indexOf("-m") + 2)).toEqual([
			"-m",
			"opencode/free",
		]);
		expect(readableLog(oc, OPENCODE.join("\n"))).toEqual([
			"→ write: /w/hello.txt",
			"→ shell: echo DONE",
			"Created hello.txt.",
		]);
		expect(runResult(oc, OPENCODE.join("\n"))).toEqual({
			text: "Created hello.txt.",
			cost: 0.03,
		});
	});

	test("codex: headless command, readable log, last message, no cost", () => {
		const codex = codingAgent("codex");
		const cmd = codex.command("do it", null, { FACTORY_CODEX_BIN: "/cx" });
		expect(cmd.slice(0, 2)).toEqual(["/cx", "exec"]);
		expect(cmd).toContain("--json");
		expect(cmd.at(-1)).toBe("do it");
		expect(readableLog(codex, CODEX.join("\n"))).toEqual([
			"→ shell: bun test",
			"Tests pass.",
		]);
		expect(runResult(codex, CODEX.join("\n"))).toEqual({
			text: "Tests pass.",
			cost: null,
		});
	});

	test("a line that is not JSON shows as it is in the readable log", () => {
		const claude = codingAgent("claude-code");
		expect(readableLog(claude, "Error: not logged in\n")).toEqual([
			"Error: not logged in",
		]);
	});

	test("claude-code cannot schedule a wakeup: headless, it would only stall the step", () => {
		const cmd = codingAgent("claude-code").command("x", null, {});
		const denied = cmd.slice(
			cmd.indexOf("--disallowedTools") + 1,
			cmd.indexOf("--permission-mode"),
		);
		expect(denied).toContain("ScheduleWakeup");
		expect(denied).toContain("CronCreate");
	});

	test("claude-code: how long background work may last, 0 included, stays the developer's choice", () => {
		const ceiling = (value?: string) =>
			codingAgent("claude-code").env?.({
				CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: value,
			}).CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
		expect(ceiling()).toBe("3600000");
		expect(ceiling("")).toBe("3600000");
		expect(ceiling("0")).toBe("0");
	});

	test("no coding agent may force-push", () => {
		const claude = codingAgent("claude-code").command("x", null, {});
		const denied = claude.slice(
			claude.indexOf("--disallowedTools") + 1,
			claude.indexOf("--permission-mode"),
		);
		expect(denied).toContain("Bash(*git* push *--force*)");
		expect(denied).toContain("Bash(*git* push * -f*)");

		const env = codingAgent("opencode").env?.({
			OPENCODE_CONFIG_CONTENT:
				'{"model":"a/b","permissions":[{"action":"shell","resource":"*","effect":"allow"}]}',
		});
		const config = JSON.parse(env?.OPENCODE_CONFIG_CONTENT ?? "{}");
		expect(config.model).toBe("a/b");
		expect(config.permissions[0].effect).toBe("allow");
		expect(config.permissions).toContainEqual({
			action: "shell",
			resource: "*git* push *--force*",
			effect: "deny",
		});
	});

	test("codex writes in the task's folders only, with its own sandbox", () => {
		const cmd = codingAgent("codex").command(
			"x",
			null,
			{},
			{
				permissions: "auto",
				dirs: ["/w/demo", "/w/api"],
			},
		);
		expect(cmd.join(" ")).toContain(
			"--sandbox workspace-write --add-dir /w/demo --add-dir /w/api",
		);
		expect(cmd).not.toContain("--full-auto");
	});
});
