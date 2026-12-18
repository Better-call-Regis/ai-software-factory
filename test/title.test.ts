import { describe, expect, test } from "bun:test";
import { start } from "../src/commands/start";
import { status } from "../src/commands/status";
import { loadConfig } from "../src/config";
import { readTask } from "../src/state";
import { shortTitle, taskTitle } from "../src/title";
import { taskDetail, uiState } from "../src/ui/data";
import { demoProject } from "./helpers";

const LONG =
	"Ajoute au MCP des tools pour les audits : un tool qui lance un audit et retourne un id d'audit ; un tool qui donne le statut d'un audit selon son id ; un tool qui liste les audits en cours.";

describe("task title", () => {
	test("start keeps the title the agent chose, trimmed", () => {
		const { root, home } = demoProject();
		start({ cwd: root, home }, LONG, "feat/audit-tools", "  MCP audit tools  ");
		expect(readTask(home, "demo", "feat/audit-tools")).toMatchObject({
			title: "MCP audit tools",
			request: LONG,
		});
	});

	test.each([
		["   ", /the title is empty/],
		["x".repeat(81), /the title is too long: 81 characters, 80 at most/],
		["two\nlines", /the title must fit on one line/],
	])("refuses the title %p", (title, message) => {
		const { root, home } = demoProject();
		expect(() =>
			start({ cwd: root, home }, "request", "feat/a", title),
		).toThrow(message);
		expect(readTask(home, "demo", "feat/a")).toBeNull();
	});

	test("without a title, a short one is cut from the request", () => {
		expect(shortTitle("add a PDF export")).toBe("add a PDF export");
		expect(shortTitle("first line\nsecond line")).toBe("first line");
		const cut = shortTitle(LONG);
		expect(cut.length).toBeLessThanOrEqual(60);
		expect(cut).toBe("Ajoute au MCP des tools pour les audits : un tool qui…");
		expect(taskTitle({ request: LONG })).toBe(cut);
		expect(taskTitle({ request: LONG, title: "MCP audit tools" })).toBe(
			"MCP audit tools",
		);
	});

	test("the dashboard and status show the title, the detail keeps the request", () => {
		const { root, home } = demoProject();
		start({ cwd: root, home }, LONG, "feat/audit-tools", "MCP audit tools");
		const state = uiState(home, { version: "1.0.0", latest: null, skills: [] });
		expect(state.tasks[0]).toMatchObject({
			title: "MCP audit tools",
			request: LONG,
		});
		expect(taskDetail(home, "demo", "feat/audit-tools")).toMatchObject({
			title: "MCP audit tools",
			request: LONG,
		});
		expect(status(loadConfig(root), home)).toContain(
			"| feat/audit-tools | default | spec | in progress | 0/15 | MCP audit tools |",
		);
	});
});
