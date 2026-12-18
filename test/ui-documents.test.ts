import { describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { start } from "../src/commands/start";
import { readTask, saveTask, type Task } from "../src/state";
import { taskDetail } from "../src/ui/data";
import { demoProject, git, writeTree } from "./helpers";

const PROCESS = `steps:
  - id: spec
    agent: spec
  - id: spec-validation
    human: approve
  - id: plan
    agent: plan
  - id: plan-validation
    human: approve
  - id: build
    agent: builder
`;

/** Project with its own spec layout: specs/<area>/<topic>.md, plus a README. */
function ownFormat() {
	const { root, home } = demoProject({
		".factory/config.yaml": "workflow: ./p\nplans_dir: tasks/\n",
		"p/process.yaml": PROCESS,
		"specs/README.md": "# Specs\n",
		"specs/audit/roadmap.md": "# Roadmap\n",
		"specs/audit/old.md": "# Old\n",
		"specs/audit/gone.md": "# Gone\n",
	});
	start({ cwd: root, home }, "add audit tools", "feat/x");
	const worktree = join(home, "worktrees/demo/feat/x/demo");
	const moveTo = (step: string, patch: Partial<Task> = {}) => {
		const task = readTask(home, "demo", "feat/x");
		if (!task) throw new Error("missing task");
		saveTask(home, {
			...task,
			progress: { ...task.progress, step },
			...patch,
		});
	};
	return { home, worktree, moveTo };
}

describe("documents in the project's own spec format", () => {
	test("lists the files added or modified in specs_dir and plans_dir, committed or not", () => {
		const { home, worktree } = ownFormat();
		writeTree(worktree, { "specs/audit/roadmap.md": "# Roadmap\n\n- MCP\n" });
		git(worktree, "commit", "-qam", "roadmap");
		writeTree(worktree, {
			"specs/README.md": "# Specs\n\n- audit tools\n",
			"specs/audit/mcp-tools.md": "# MCP audit tools\n",
			"tasks/plan-x.md": "# Plan\n",
			"src/tools.ts": "export {};\n",
			"docs/notes.md": "# Notes\n",
		});
		git(worktree, "rm", "-q", "specs/audit/gone.md");
		const detail = taskDetail(home, "demo", "feat/x");
		expect(detail?.documents.map((d) => [d.name, d.change, d.rel])).toEqual([
			["audit/mcp-tools.md", "added", "specs/audit/mcp-tools.md"],
			["tasks/plan-x.md", "added", "tasks/plan-x.md"],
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

	test("the document to approve is the one the previous agent step wrote", () => {
		const { home, worktree, moveTo } = ownFormat();
		writeTree(worktree, {
			"specs/audit/mcp-tools.md": "# Spec\n",
			"tasks/plan.md": "# Plan\n",
			"specs/README.md": "# Specs\n\nchanged\n",
		});
		const at = (iso: string, file: string) => {
			const d = new Date(iso);
			utimesSync(join(worktree, file), d, d);
		};
		at("2026-01-01T10:05:00Z", "specs/audit/mcp-tools.md");
		at("2026-01-01T10:30:00Z", "tasks/plan.md");
		at("2026-01-01T10:35:00Z", "specs/README.md");
		moveTo("plan-validation", {
			created_at: "2026-01-01T10:00:00.000Z",
			history: [
				{ at: "2026-01-01T10:10:00.000Z", step: "spec", outcome: "ok" },
				{
					at: "2026-01-01T10:20:00.000Z",
					step: "spec-validation",
					outcome: "approve",
				},
				{ at: "2026-01-01T10:40:00.000Z", step: "plan", outcome: "ok" },
			],
		});
		expect(taskDetail(home, "demo", "feat/x")?.review_document).toBe(
			"tasks/plan.md",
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
