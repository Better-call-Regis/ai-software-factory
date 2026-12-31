import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { advance, parseProcess, returnTo } from "../src/process";
import {
	defaultDir,
	installedWorkflows,
	localWorkflow,
	resolveWorkflow,
	WorkflowError,
} from "../src/workflow";
import { tmp, writeTree } from "./helpers";

const home = tmp();

describe("resolveWorkflow", () => {
	test("without a workflow, everything comes from the default workflow", () => {
		const workflow = resolveWorkflow(null, "/project", home);
		expect(workflow.name).toBe("default");
		expect(workflow.process).toBe(join(defaultDir(), "process.yaml"));
		expect(workflow.reviews).toBe(join(defaultDir(), "reviews.yaml"));
		expect(Object.keys(workflow.agents).sort()).toEqual([
			"builder",
			"planner",
			"pr",
			"spec",
			"test-planner",
			"test-writer",
		]);
	});

	test("falls back file by file to the default workflow", () => {
		const root = tmp();
		writeTree(root, {
			"workflows/house/agents/builder.md": "---\nname: builder\n---\n",
			"workflows/house/agents/security.md": "---\nname: security\n---\n",
		});
		const workflow = resolveWorkflow("./workflows/house", root, home);
		expect(workflow.name).toBe("house");
		expect(workflow.agents.builder).toBe(
			join(root, "workflows/house/agents/builder.md"),
		);
		expect(workflow.agents.security).toBe(
			join(root, "workflows/house/agents/security.md"),
		);
		expect(workflow.agents.spec).toBe(join(defaultDir(), "agents/spec.md"));
		expect(workflow.process).toBe(join(defaultDir(), "process.yaml"));
	});

	test("a plain name means an installed workflow", () => {
		writeTree(home, { "workflows/team/process.yaml": "steps: []\n" });
		const workflow = resolveWorkflow("team", "/project", home);
		expect(workflow.process).toBe(join(home, "workflows/team/process.yaml"));
	});

	test("a missing workflow gives a readable error", () => {
		expect(() => resolveWorkflow("./absent", "/project", home)).toThrow(
			WorkflowError,
		);
		expect(() => resolveWorkflow("unknown", "/project", home)).toThrow(
			/workflow not found: unknown/,
		);
	});

	test("a missing name says where it looked and lists the installed workflows", () => {
		const own = tmp();
		writeTree(own, {
			"workflows/team/process.yaml": "steps: []\n",
			"workflows/audit-by-someone/process.yaml": "steps: []\n",
		});
		expect(() => resolveWorkflow("absent", "/project", own)).toThrow(
			`workflow not found: absent (looked in ${join(own, "workflows")}). Installed: audit-by-someone, team.`,
		);
	});

	test("a missing name with nothing installed says so", () => {
		expect(() => resolveWorkflow("absent", "/project", tmp())).toThrow(
			/Installed: none\. Run factory workflow absent/,
		);
	});

	test("default names the default workflow", () => {
		const workflow = resolveWorkflow("default", "/project", tmp());
		expect(workflow.name).toBe("default");
		expect(workflow.dir).toBe(defaultDir());
	});

	test("a name also matches a git workflow by its marketplace name, without the factory prefix", () => {
		const own = tmp();
		writeTree(own, {
			"workflows/factory-workflow-audit/process.yaml": "steps: []\n",
		});
		const workflow = resolveWorkflow("audit", "/project", own);
		expect(workflow.dir).toBe(join(own, "workflows/factory-workflow-audit"));
	});
});

describe("installedWorkflows", () => {
	test("lists the folders of <home>/workflows, sorted", () => {
		const own = tmp();
		writeTree(own, {
			"workflows/b/process.yaml": "",
			"workflows/a/reviews.yaml": "",
			"workflows/stray.txt": "",
		});
		expect(installedWorkflows(own)).toEqual(["a", "b"]);
		expect(installedWorkflows(tmp())).toEqual([]);
	});
});

describe("default workflow", () => {
	test("its process follows the spec", async () => {
		const workflow = resolveWorkflow(null, "/project", home);
		const text = await Bun.file(workflow.process).text();
		const process = parseProcess(text, workflow.process);
		expect(process.steps.map((s) => s.id)).toEqual([
			"spec",
			"spec-validation",
			"plan",
			"plan-validation",
			"tests",
			"build",
			"control",
			"reviews",
			"test-plan",
			"human-test",
			"pr",
		]);
		for (const step of process.steps.filter((s) => s.type === "agent")) {
			expect(workflow.agents[step.target]).toBeDefined();
		}
	});

	test("validations send feedback back to their document, and approved plans go to the TDD tests", async () => {
		const workflow = resolveWorkflow(null, "/project", home);
		const process = parseProcess(
			await Bun.file(workflow.process).text(),
			workflow.process,
		);
		const at = (step: string) =>
			({ step, status: "active", failed_reviews: 0 }) as const;
		expect(returnTo(process, at("spec-validation")).step).toBe("spec");
		expect(returnTo(process, at("plan-validation")).step).toBe("plan");
		expect(advance(process, at("plan-validation"), "ok", 15).step).toBe(
			"tests",
		);
		expect(advance(process, at("tests"), "ok", 15).step).toBe("build");
		const tests = process.steps.find((s) => s.id === "tests");
		expect(tests).toMatchObject({ type: "agent", target: "test-writer" });
	});

	test("the test writer writes failing tests first, and the builder keeps them", async () => {
		const workflow = resolveWorkflow(null, "/project", home);
		const writer = await Bun.file(
			workflow.agents["test-writer"] as string,
		).text();
		expect(writer).toMatch(/fail/);
		expect(writer).toMatch(/no production code/i);
		const builder = await Bun.file(workflow.agents.builder as string).text();
		expect(builder).toMatch(/make the failing tests pass/i);
	});

	test("the PR agent credits Claude Code and the factory in every PR", async () => {
		const workflow = resolveWorkflow(null, "/project", home);
		const pr = await Bun.file(workflow.agents.pr as string).text();
		expect(pr).toContain(
			"🤖 Generated with [Claude Code](https://claude.com/claude-code) and [Local Software Factory](https://github.com/Better-call-Regis/ai-software-factory)",
		);
	});

	test("each agent has a header with name and role", async () => {
		const workflow = resolveWorkflow(null, "/project", home);
		for (const [name, path] of Object.entries(workflow.agents)) {
			const text = await Bun.file(path).text();
			const header = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
			expect(header).toBeDefined();
			const meta = Bun.YAML.parse(header as string) as Record<string, string>;
			expect(meta.name).toBe(name);
			expect(meta.role).toBeString();
		}
	});
});

// Spec: edge case "a marketplace repo whose short name is default": `default` always
// names the built-in workflow, whatever is installed.
describe("localWorkflow(default)", () => {
	test("is the built-in workflow even with factory-workflow-default installed", () => {
		const home = tmp();
		writeTree(home, {
			"workflows/factory-workflow-default/process.yaml":
				"steps:\n  - id: draw\n    agent: spec\n",
		});
		expect(localWorkflow("default", "/project", home)).toBe(defaultDir());
		expect(resolveWorkflow("default", "/project", home).dir).toBe(defaultDir());
	});
});
