import { describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { readTask, saveTask } from "../src/state";
import { taskDetail } from "../src/ui/data";
import { PROCESS } from "./fixture-j3";
import { demoProject, git, writeTree } from "./helpers";

/** Project with its own spec layout: specs/<area>/<topic>.md, plus a README. */
function ownFormat() {
	const { root, home } = demoProject({
		".factory/config.yaml": "preset: ./p\n",
		"p/process.yaml": PROCESS,
		"specs/README.md": "# Specs\n",
		"specs/audit/roadmap.md": "# Roadmap\n",
		"specs/audit/old.md": "# Old\n",
		"specs/audit/gone.md": "# Gone\n",
	});
	start({ cwd: root, home }, "add audit tools", "feat/x");
	const worktree = join(home, "worktrees/demo/feat/x/demo");
	const moveTo = (step: string) => {
		const task = readTask(home, "demo", "feat/x");
		if (!task) throw new Error("missing task");
		saveTask(home, { ...task, progress: { ...task.progress, step } });
	};
	return { home, worktree, moveTo };
}

describe("documents in the project's own spec format", () => {
	test("lists the spec files added or modified in the worktree, committed or not", () => {
		const { home, worktree } = ownFormat();
		writeTree(worktree, { "specs/audit/roadmap.md": "# Roadmap\n\n- MCP\n" });
		git(worktree, "commit", "-qam", "roadmap");
		writeTree(worktree, {
			"specs/README.md": "# Specs\n\n- audit tools\n",
			"specs/audit/mcp-tools.md": "# MCP audit tools\n",
			"src/tools.ts": "export {};\n",
		});
		git(worktree, "rm", "-q", "specs/audit/gone.md");
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.documents.map((d) => [d.name, d.change, d.rel])).toEqual([
			["audit/mcp-tools.md", "added", "specs/audit/mcp-tools.md"],
			["audit/roadmap.md", "modified", "specs/audit/roadmap.md"],
			["README.md", "modified", "specs/README.md"],
		]);
		expect(detail?.documents[0]?.content).toBe("# MCP audit tools\n");
		expect(detail?.specs_rel).toBe("specs");
		expect(detail?.expected_documents).toEqual([]);
	});

	test("at a human step, the document to approve is the newest added one", () => {
		const { home, worktree, moveTo } = ownFormat();
		writeTree(worktree, {
			"specs/audit/a.md": "# A\n",
			"specs/audit/b.md": "# B\n",
			"specs/README.md": "# Specs\n\nchanged\n",
		});
		const old = new Date("2026-01-01T00:00:00Z");
		utimesSync(join(worktree, "specs/audit/b.md"), old, old);
		moveTo("spec-validation");
		expect(taskDetail(home, "demo", "feat/x")?.review_document).toBe(
			"audit/a.md",
		);
	});

	test("with only modified files, the newest modified one", () => {
		const { home, worktree, moveTo } = ownFormat();
		writeTree(worktree, {
			"specs/README.md": "# Specs\n\nchanged\n",
			"specs/audit/roadmap.md": "# Roadmap\n\nchanged\n",
		});
		const old = new Date("2026-01-01T00:00:00Z");
		utimesSync(join(worktree, "specs/README.md"), old, old);
		moveTo("spec-validation");
		expect(taskDetail(home, "demo", "feat/x")?.review_document).toBe(
			"audit/roadmap.md",
		);
	});

	test("before any change, the factory documents are expected", () => {
		const { home } = ownFormat();
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.documents).toEqual([]);
		expect(detail?.expected_documents).toEqual([
			"spec.md",
			"plan.md",
			"test-plan.md",
		]);
		expect(detail?.specs_rel).toBe("specs/feat-x");
	});

	test("factory's own folder keeps its names and order", () => {
		const { home, worktree } = ownFormat();
		writeTree(worktree, {
			"specs/feat-x/plan.md": "# Plan\n",
			"specs/feat-x/spec.md": "# Spec\n",
		});
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.documents.map((d) => [d.name, d.change])).toEqual([
			["spec.md", "added"],
			["plan.md", "added"],
		]);
		expect(detail?.specs_rel).toBe("specs/feat-x");
		expect(detail?.expected_documents).toEqual(["test-plan.md"]);
	});
});
