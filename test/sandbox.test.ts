import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/commands/run";
import { confine } from "../src/sandbox";
import { createTask } from "../src/state";
import { j3 } from "./fixture-j3";
import { tmp, writeTree } from "./helpers";

const seatbelt = process.platform === "darwin" && !process.env.FACTORY_SANDBOX;

describe("sandbox", () => {
	test("leaves the command alone where there is no sandbox-exec", () => {
		expect(
			confine(["claude"], { writable: [], readOnly: [] }, "linux"),
		).toEqual(["claude"]);
	});

	test.if(seatbelt)(
		"writes only in the writable folders, minus the read-only ones",
		async () => {
			const root = realpathSync(tmp());
			for (const d of ['in "quoted"/locked', "out"])
				mkdirSync(join(root, d), { recursive: true });
			const inside = join(root, 'in "quoted"');
			const command = confine(
				[
					"sh",
					"-c",
					'touch "$0/ok" "$0/locked/no" "$1/no"',
					inside,
					join(root, "out"),
				],
				{ writable: [inside], readOnly: [join(inside, "locked")] },
			);
			Bun.spawnSync(command);
			expect(existsSync(join(inside, "ok"))).toBe(true);
			expect(existsSync(join(inside, "locked/no"))).toBe(false);
			expect(existsSync(join(root, "out/no"))).toBe(false);
		},
	);

	/** Runs the spec step with a coding agent that commits, asks nothing and writes in another task's worktree. */
	const tryToEscape = async (config: string) => {
		const { ctx, task, worktree } = j3({ config });
		const other = join(ctx.home, "worktrees/demo/feat/other");
		mkdirSync(other, { recursive: true });
		createTask(ctx.home, { ...task(), branch: "feat/other", task_dir: other });
		const dir = tmp("factory-fake-");
		writeTree(dir, {
			agent: `#!/bin/sh
echo x > spec.md; git add spec.md; git commit -qm spec
touch "${other}/escaped"
echo '{"type":"result","result":"Done."}'
`,
		});
		Bun.spawnSync(["chmod", "+x", join(dir, "agent")]);
		await run(ctx, "feat/x", {
			env: { FACTORY_CLAUDE_BIN: join(dir, "agent") },
			once: true,
		});
		const commits = Bun.spawnSync(["git", "log", "--format=%s", "-1"], {
			cwd: worktree,
		});
		return {
			commit: commits.stdout.toString().trim(),
			escaped: existsSync(join(other, "escaped")),
		};
	};

	test.if(seatbelt)(
		"a subagent commits in its worktree and cannot write in another task's",
		async () => {
			expect(await tryToEscape("workflow: ./p\n")).toEqual({
				commit: "spec",
				escaped: false,
			});
		},
	);

	test("run.sandbox: false turns it off", async () => {
		const out = await tryToEscape("workflow: ./p\nrun:\n  sandbox: false\n");
		expect(out.escaped).toBe(true);
	});
});
