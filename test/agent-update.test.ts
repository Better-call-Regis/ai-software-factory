import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/commands/run";
import { createTask, updateTask } from "../src/state";
import { j3 } from "./fixture-j3";
import { tmp } from "./helpers";

/** Fake `claude` on the PATH: `update` moves it from 1.0.0 to 1.1.0, or fails. */
function fakeClaude(updateExit = 0) {
	const dir = tmp("factory-path-");
	const bin = join(dir, "claude");
	writeFileSync(
		bin,
		`#!/bin/sh
echo "$1" >> "${dir}/calls"
case "$1" in
--version) if [ -f "${dir}/updated" ]; then echo "1.1.0 (Claude Code)"; else echo "1.0.0 (Claude Code)"; fi ;;
update) echo "updating"; [ ${updateExit} = 0 ] && touch "${dir}/updated"; exit ${updateExit} ;;
*) echo '{"type":"result","result":"Step done."}' ;;
esac
`,
	);
	chmodSync(bin, 0o755);
	const calls = () =>
		existsSync(join(dir, "calls"))
			? readFileSync(join(dir, "calls"), "utf8").trim().split("\n")
			: [];
	return {
		bin,
		calls,
		env: {
			PATH: `${dir}:${process.env.PATH}`,
			FACTORY_CLAUDE_BIN: undefined,
			FACTORY_AGENT_UPDATE: undefined,
		},
	};
}

describe("coding agent update", () => {
	test("the task's first run updates the coding agent before the subagent, and says so", async () => {
		const { ctx } = j3();
		const claude = fakeClaude();
		const out = await run(ctx, undefined, { env: claude.env, once: true });
		expect(claude.calls()).toEqual(["--version", "update", "--version", "-p"]);
		expect(out).toContain("- claude-code: 1.0.0 → 1.1.0");
	});

	test("the next runs of the task do not update again", async () => {
		const { ctx, moveTo } = j3();
		const claude = fakeClaude();
		await run(ctx, undefined, { env: claude.env, once: true });
		moveTo("spec");
		await run(ctx, undefined, { env: claude.env, once: true });
		expect(claude.calls().filter((c) => c === "update")).toHaveLength(1);
	});

	test("a failed update is reported with its log and does not stop the task", async () => {
		const { ctx } = j3();
		const claude = fakeClaude(1);
		const out = await run(ctx, undefined, { env: claude.env, once: true });
		expect(claude.calls()).toContain("-p");
		expect(out).toContain("- claude-code: update failed (exit 1), still 1.0.0");
		const log = out.match(/Log: (\S+)/)?.[1] ?? "";
		expect(readFileSync(log, "utf8")).toContain("updating");
	});

	test("FACTORY_AGENT_UPDATE=off and FACTORY_CLAUDE_BIN leave the coding agent alone", async () => {
		const off = fakeClaude();
		await run(j3().ctx, undefined, {
			env: { ...off.env, FACTORY_AGENT_UPDATE: "off" },
			once: true,
		});
		expect(off.calls()).toEqual(["-p"]);
		const pinned = fakeClaude();
		await run(j3().ctx, undefined, {
			env: { ...pinned.env, FACTORY_CLAUDE_BIN: pinned.bin },
			once: true,
		});
		expect(pinned.calls()).toEqual(["-p"]);
	});

	test("does not update while a subagent of another task runs", async () => {
		const { ctx, task } = j3();
		const other = createTask(ctx.home, { ...task(), branch: "feat/other" });
		updateTask(ctx.home, other.project, other.branch, () => ({
			agent_runs: [
				{
					step: "build",
					agent: "builder",
					coding_agent: "claude-code",
					model: null,
					log: "none",
					pid: process.pid,
					started_at: new Date().toISOString(),
				},
			],
		}));
		const claude = fakeClaude();
		const out = await run(ctx, "feat/x", { env: claude.env, once: true });
		expect(claude.calls()).toEqual(["-p"]);
		expect(out).toContain("not updated: a subagent of another task is running");
	});
});
