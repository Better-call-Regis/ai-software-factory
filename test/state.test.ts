import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	createTask,
	factoryHome,
	listTasks,
	readTask,
	StateError,
	saveTask,
	taskFile,
	updateTask,
} from "../src/state";
import { tmp } from "./helpers";

const input = (branch = "feat/export-pdf", project = "demo") => ({
	project,
	project_root: `/src/${project}`,
	branch,
	request: "add a PDF export",
	workflow: "default",
	progress: { step: "spec", status: "active", failed_reviews: 0 } as const,
	task_dir: `/home/worktrees/${project}/${branch}`,
	worktrees: [
		{ repo: ".", path: `/home/worktrees/${project}/${branch}/${project}` },
	],
	last_report: null,
});

describe("factoryHome", () => {
	test("is FACTORY_HOME when set, otherwise ~/.factory", () => {
		expect(factoryHome({ FACTORY_HOME: "/x" })).toBe("/x");
		expect(factoryHome({})).toBe(join(homedir(), ".factory"));
	});
});

describe("task state", () => {
	test("a task is one JSON file per project and branch", () => {
		const home = tmp();
		const task = createTask(home, input(), new Date("2026-12-16T10:00:00Z"));
		expect(taskFile(home, "demo", "feat/export-pdf")).toBe(
			join(home, "tasks/demo/feat%2Fexport-pdf.json"),
		);
		expect(task).toMatchObject({
			version: 1,
			...input(),
			history: [],
			created_at: "2026-12-16T10:00:00.000Z",
			updated_at: "2026-12-16T10:00:00.000Z",
		});
		expect(readTask(home, "demo", "feat/export-pdf")).toEqual(task);
	});

	test("refuses a second task on the same branch of the same project", () => {
		const home = tmp();
		createTask(home, input());
		expect(() => createTask(home, input())).toThrow(
			/a task already exists on branch feat\/export-pdf/,
		);
	});

	test("readTask returns null for an unknown task", () => {
		expect(readTask(tmp(), "demo", "x")).toBeNull();
	});

	test("saveTask updates the date and leaves no temporary file", () => {
		const home = tmp();
		const task = createTask(home, input(), new Date("2026-12-16T10:00:00Z"));
		const saved = saveTask(
			home,
			{
				...task,
				progress: {
					step: "spec-validation",
					status: "active",
					failed_reviews: 0,
				},
			},
			new Date("2026-12-16T11:00:00Z"),
		);
		expect(saved.updated_at).toBe("2026-12-16T11:00:00.000Z");
		expect(readTask(home, "demo", "feat/export-pdf")?.progress.step).toBe(
			"spec-validation",
		);
		expect(readdirSync(join(home, "tasks/demo"))).toEqual([
			"feat%2Fexport-pdf.json",
		]);
	});

	test("listTasks lists tasks, most recent first, filterable by project", () => {
		const home = tmp();
		createTask(home, input("a", "demo"), new Date("2026-12-16T10:00:00Z"));
		createTask(home, input("b", "autre"), new Date("2026-12-16T12:00:00Z"));
		createTask(home, input("c", "demo"), new Date("2026-12-16T11:00:00Z"));
		expect(listTasks(home).map((t) => t.branch)).toEqual(["b", "c", "a"]);
		expect(listTasks(home, "demo").map((t) => t.branch)).toEqual(["c", "a"]);
		expect(listTasks(tmp())).toEqual([]);
	});

	test("an unreadable state file gives an error that names it", () => {
		const home = tmp();
		createTask(home, input());
		const file = taskFile(home, "demo", "feat/export-pdf");
		writeFileSync(file, "{not json");
		expect(() => readTask(home, "demo", "feat/export-pdf")).toThrow(StateError);
		expect(() => listTasks(home)).toThrow(file);
	});

	test("processes that update a task at the same time lose nothing", async () => {
		const home = tmp();
		createTask(home, input());
		const script = join(home, "writer.ts");
		writeFileSync(
			script,
			`import { updateTask } from ${JSON.stringify(join(import.meta.dir, "../src/state.ts"))};
for (let i = 0; i < 25; i++)
	updateTask(${JSON.stringify(home)}, "demo", "feat/export-pdf", (t) => ({
		history: [...t.history, { at: "", step: process.argv[2] ?? "", outcome: String(i) }],
	}));
`,
		);
		const writers = ["a", "b", "c", "d"].map((name) =>
			Bun.spawn([process.execPath, script, name]),
		);
		expect(await Promise.all(writers.map((w) => w.exited))).toEqual([
			0, 0, 0, 0,
		]);
		expect(readTask(home, "demo", "feat/export-pdf")?.history.length).toBe(100);
	});

	test("a lock left by a crashed process does not block the task", () => {
		const home = tmp();
		createTask(home, input());
		const lock = `${taskFile(home, "demo", "feat/export-pdf")}.lock`;
		writeFileSync(lock, "");
		utimesSync(lock, 1, 1);
		updateTask(home, "demo", "feat/export-pdf", () => ({ title: "Export" }));
		expect(readTask(home, "demo", "feat/export-pdf")?.title).toBe("Export");
		expect(existsSync(lock)).toBe(false);
	});
});
