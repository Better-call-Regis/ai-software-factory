import { describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { done } from "../src/commands/done";
import { run } from "../src/commands/run";
import { start } from "../src/commands/start";
import { step } from "../src/commands/step";
import { changedFiles } from "../src/git";
import { parseReviews } from "../src/reviews";
import { readTask, saveTask } from "../src/state";
import { taskDetail } from "../src/ui/data";
import { commitIn, stack } from "./fixture-stack";
import { git, tmp, writeTree } from "./helpers";

const CONFIG =
	"workflow: ./p\nbase_branch: main\nrepos:\n  - path: .\n  - path: ../api\n  - path: ../infra\nrun:\n  max_parallel_agents: 1\n";
const PROCESS =
	"steps:\n  - id: build\n    agent: builder\n  - id: reviews\n    reviews: reviews.yaml\n    on_fail: build\n  - id: human-test\n    human: feedback\n    goto: [build]\n";
const REVIEWS =
	"reviews:\n  - id: code-review\n    agent: claude-code\n    command: /code-review {level}\n    levels: [high, low]\n    repos: changed\n";

/** Task at the reviews step: api has a commit and a new file, demo a new file, infra nothing. */
function atReviews({ changed = true } = {}) {
	const s = stack(CONFIG, {
		"p/process.yaml": PROCESS,
		"p/reviews.yaml": REVIEWS,
	});
	start(s.ctx, "request", "feat/x");
	const demo = join(s.taskDir, "demo");
	const api = join(s.taskDir, "api");
	if (changed) {
		commitIn(api, "export.ts");
		writeTree(api, { "new dir/é.ts": "new\n" });
		writeTree(demo, { "docs/spec.md": "# Spec\n" });
	}
	const out = done(s.ctx);
	const reports = join(s.ctx.home, "reports/demo/feat/x");
	const report = (repo: string) =>
		join(reports, `review-code-review@${repo}.md`);
	const write = (repo: string, verdict: string, reviewed?: string[]) =>
		writeTree(reports, {
			[basename(report(repo))]:
				`---\nverdict: ${verdict}\n${reviewed ? `reviewed: ${JSON.stringify(reviewed)}\n` : ""}---\nOpinion on ${repo}.\n`,
		});
	const task = () => {
		const t = readTask(s.ctx.home, "demo", "feat/x");
		if (!t) throw new Error("missing task");
		return t;
	};
	return { ...s, demo, api, out, reports, report, write, task };
}

/** Fake reviewer: keeps its prompt and cwd, then runs `script` ($N: call number, $PROMPT: file). */
function reviewer(script: string) {
	const dir = tmp("factory-fake-");
	const bin = join(dir, "agent");
	writeFileSync(
		bin,
		`#!/bin/sh
N=$(ls "${dir}" | grep -c '^prompt-')
PROMPT="${dir}/prompt-$N"
for a in "$@"; do printf '%s\\n' "$a"; done > "$PROMPT"
pwd > "${dir}/cwd-$N"
REPORT=$(grep -o '/[^ ]*review-[^ ]*\\.md' "$PROMPT" | head -1)
FILES=$(sed -n '/^## Files to review/,/^## Context/p' "$PROMPT" | sed -n 's/^- /  - /p')
${script}
echo '{"type":"result","result":"Done.","total_cost_usd":0.1}'
`,
	);
	chmodSync(bin, 0o755);
	return {
		env: { FACTORY_CLAUDE_BIN: bin, FACTORY_AGENT_UPDATE: "off" },
		prompt: (n: number) => readFileSync(join(dir, `prompt-${n}`), "utf8"),
		cwd: (n: number) => readFileSync(join(dir, `cwd-${n}`), "utf8").trim(),
		calls: () =>
			[0, 1, 2, 3, 4, 5].filter((n) => existsSync(join(dir, `prompt-${n}`)))
				.length,
	};
}
const PASS_ALL =
	'printf -- "---\\nverdict: pass\\nreviewed:\\n%s\\n---\\nFine.\\n" "$FILES" > "$REPORT"';
const PASS_NONE =
	'printf -- "---\\nverdict: pass\\n---\\nFine.\\n" > "$REPORT"';

describe("changedFiles", () => {
	test("lists committed, uncommitted, deleted and new files, not the base's own changes", () => {
		const s = stack(CONFIG);
		git(s.api, "checkout", "-q", "-b", "work");
		commitIn(s.api, "committed.ts");
		writeTree(s.api, {
			"committed-later.ts": "x\n",
			".gitignore": ".env\nignored/\n",
			"ignored/a": "x\n",
			"new dir/é.ts": "x\n",
		});
		rmSync(join(s.api, "README.md"));
		git(s.api, "add", "committed-later.ts");
		git(s.api, "branch", "-q", "other", "main");
		const elsewhere = join(tmp(), "wt");
		git(s.api, "worktree", "add", "-q", elsewhere, "main");
		commitIn(elsewhere, "on-main.ts");
		expect(changedFiles(s.api, "main")).toEqual([
			".gitignore",
			"README.md",
			"committed-later.ts",
			"committed.ts",
			"new dir/é.ts",
		]);
	});

	test("an unknown base is an error naming the repo", () => {
		const s = stack(CONFIG);
		expect(() => changedFiles(s.api, "gone")).toThrow(
			`cannot compare with gone in ${s.api}`,
		);
	});
});

describe("repos: changed", () => {
	test("is read from the reviews file, for an agent review only", () => {
		expect(parseReviews(REVIEWS, "r.yaml")[0]).toMatchObject({
			repos: "changed",
		});
		expect(() =>
			parseReviews(REVIEWS.replace("repos: changed", "repos: all"), "r.yaml"),
		).toThrow("r.yaml: review code-review: repos must be changed");
		expect(() =>
			parseReviews(
				"reviews:\n  - id: a\n    script: x\n    repos: changed\n",
				"r.yaml",
			),
		).toThrow("r.yaml: review a: repos is only for an agent review");
	});

	test("the step lists one review per changed repo, new files included", () => {
		const { out, api, demo, report } = atReviews();
		expect(out).toContain(
			`- code-review@demo: run \`/code-review high\` in ${demo}`,
		);
		expect(out).toContain(
			`- code-review@api: run \`/code-review high\` in ${api}`,
		);
		expect(out).toContain(report("api"));
		expect(out).toContain("`reviewed:`");
		expect(out).not.toContain("code-review@infra");
	});

	test("without any change, one review runs in the main worktree", () => {
		const { out, reports, demo } = atReviews({ changed: false });
		expect(out).toContain(
			`- code-review: run \`/code-review high\` in ${demo}`,
		);
		expect(out).toContain(join(reports, "review-code-review.md"));
	});

	test("done passes once every repo has a pass covering all its files", () => {
		const { ctx, write, reports, report } = atReviews();
		write("demo", "pass", ["docs/spec.md"]);
		expect(() => done(ctx)).toThrow(
			`report of review code-review@api is missing: ${report("api")}`,
		);
		write("api", "pass", ["./export.ts", "new dir/é.ts"]);
		expect(done(ctx)).toContain("step: human-test\n");
		const text = readFileSync(join(reports, "01-reviews.md"), "utf8");
		expect(text).toContain("| code-review@demo | pass |");
		expect(text).toContain("| code-review@api | pass |");
		expect(text).toContain("Command: `/code-review high`");
		expect(text).toContain("Opinion on api.");
		expect(existsSync(report("api"))).toBe(false);
	});

	test("done refuses a pass that leaves files out, and the state stays untouched", () => {
		const { ctx, write, report, task } = atReviews();
		const before = task();
		write("demo", "pass", ["docs/spec.md"]);
		write("api", "pass", ["export.ts"]);
		expect(() => done(ctx)).toThrow(
			`${report("api")}: the verdict is pass, but reviewed leaves out 1 changed file: new dir/é.ts`,
		);
		write("api", "pass");
		expect(() => done(ctx)).toThrow(/reviewed leaves out 2 changed files/);
		expect(task()).toEqual(before);
	});

	test("one fail sends back to build, without needing the list of files", () => {
		const { ctx, write } = atReviews();
		write("demo", "pass", ["docs/spec.md"]);
		write("api", "fail");
		const out = done(ctx);
		expect(out).toContain("step: build\n");
		expect(out).toContain("| code-review@api | fail |");
	});

	test("factory run reviews each repo from its own folder, with its files", async () => {
		const { ctx, api, demo } = atReviews();
		const fake = reviewer(PASS_ALL);
		const out = await run(ctx, undefined, { env: fake.env });
		expect(out).toContain("step: human-test\n");
		expect(fake.calls()).toBe(2);
		expect(fake.cwd(0)).toBe(realpathSync(demo));
		expect(fake.cwd(1)).toBe(realpathSync(api));
		expect(fake.prompt(1)).toContain("/code-review high");
		expect(fake.prompt(1)).toContain("- export.ts\n- new dir/é.ts\n");
		expect(fake.prompt(1)).not.toContain("docs/spec.md");
		expect(fake.prompt(1)).toContain(`Worktree demo: ${demo}`);
	});

	test("factory run asks once more for an incomplete pass, naming what is left", async () => {
		const { ctx } = atReviews();
		const fake = reviewer(
			`if [ "$N" = 0 ]; then ${PASS_NONE}; else ${PASS_ALL}; fi`,
		);
		const out = await run(ctx, undefined, { env: fake.env });
		expect(out).toContain("step: human-test\n");
		expect(fake.calls()).toBe(3);
		expect(fake.prompt(1)).toContain("left out 1 changed file: docs/spec.md");
	});

	test("factory run stops when the pass is still incomplete, and drops the report", async () => {
		const { ctx, report, task } = atReviews();
		const fake = reviewer(PASS_NONE);
		const out = await run(ctx, undefined, { env: fake.env });
		expect(fake.calls()).toBe(2);
		expect(out).toContain("outcome: failed\n");
		expect(out).toContain("leaves out 1 changed file: docs/spec.md");
		expect(existsSync(report("demo"))).toBe(false);
		expect(task().progress.step).toBe("reviews");
	});

	test("factory run reviews again a repo that changed after its report", async () => {
		const { ctx, write, api } = atReviews();
		write("demo", "pass", ["docs/spec.md"]);
		write("api", "pass", ["export.ts", "new dir/é.ts"]);
		writeTree(api, { "late.ts": "x\n" });
		const fake = reviewer(PASS_ALL);
		await run(ctx, undefined, { env: fake.env });
		expect(fake.calls()).toBe(1);
		expect(fake.prompt(0)).toContain("- late.ts\n");
	});

	test("the build closes even when an old, incomplete report is still there", () => {
		const { ctx, write, task } = atReviews();
		write("demo", "pass");
		write("api", "pass");
		const t = task();
		saveTask(ctx.home, { ...t, progress: { ...t.progress, step: "build" } });
		expect(done(ctx)).toContain("step: reviews\n");
		expect(task().progress.step).toBe("reviews");
	});

	test("factory run writes again a report whose header cannot be read", async () => {
		const { ctx, write } = atReviews();
		write("demo", "maybe");
		const fake = reviewer(PASS_ALL);
		expect(await run(ctx, undefined, { env: fake.env })).toContain(
			"step: human-test\n",
		);
		expect(fake.calls()).toBe(2);
	});

	test("the dashboard still opens a task whose base branch is gone", () => {
		const { ctx, api } = atReviews();
		git(api, "branch", "-q", "-m", "main", "trunk");
		expect(taskDetail(ctx.home, "demo", "feat/x")?.reviews).toEqual([
			{ id: "code-review", kind: "agent", state: "pending" },
		]);
	});

	test("the dashboard shows each repo's verdict", () => {
		const { ctx, write } = atReviews();
		write("api", "fail");
		expect(step(ctx)).toContain("step: reviews\n");
		expect(taskDetail(ctx.home, "demo", "feat/x")?.reviews).toEqual([
			{ id: "code-review@demo", kind: "agent", state: "pending" },
			{
				id: "code-review@api",
				kind: "agent",
				state: "fail",
				report: "review-code-review@api.md",
			},
		]);
	});
});
