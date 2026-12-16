import { describe, expect, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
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
} from "../src/state";
import { tmp } from "./helpers";

const input = (branch = "feat/export-pdf", project = "demo") => ({
	project,
	project_root: `/src/${project}`,
	branch,
	request: "ajoute un export PDF",
	preset: "default",
	progress: { step: "spec", status: "active", failed_reviews: 0 } as const,
	task_dir: `/home/worktrees/${project}/${branch}`,
	worktrees: [
		{ repo: ".", path: `/home/worktrees/${project}/${branch}/${project}` },
	],
	last_report: null,
});

describe("factoryHome", () => {
	test("vaut FACTORY_HOME si défini, sinon ~/.factory", () => {
		expect(factoryHome({ FACTORY_HOME: "/x" })).toBe("/x");
		expect(factoryHome({})).toBe(join(homedir(), ".factory"));
	});
});

describe("état des tâches", () => {
	test("une tâche est un fichier JSON par projet et branche", () => {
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

	test("refuse une deuxième tâche sur la même branche du même projet", () => {
		const home = tmp();
		createTask(home, input());
		expect(() => createTask(home, input())).toThrow(
			/une tâche existe déjà sur la branche feat\/export-pdf/,
		);
	});

	test("readTask renvoie null pour une tâche inconnue", () => {
		expect(readTask(tmp(), "demo", "x")).toBeNull();
	});

	test("saveTask met à jour la date et ne laisse pas de fichier temporaire", () => {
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

	test("listTasks liste les tâches, les plus récentes d'abord, filtrables par projet", () => {
		const home = tmp();
		createTask(home, input("a", "demo"), new Date("2026-12-16T10:00:00Z"));
		createTask(home, input("b", "autre"), new Date("2026-12-16T12:00:00Z"));
		createTask(home, input("c", "demo"), new Date("2026-12-16T11:00:00Z"));
		expect(listTasks(home).map((t) => t.branch)).toEqual(["b", "c", "a"]);
		expect(listTasks(home, "demo").map((t) => t.branch)).toEqual(["c", "a"]);
		expect(listTasks(tmp())).toEqual([]);
	});

	test("un fichier d'état illisible donne une erreur qui le nomme", () => {
		const home = tmp();
		createTask(home, input());
		const file = taskFile(home, "demo", "feat/export-pdf");
		writeFileSync(file, "{pas du json");
		expect(() => readTask(home, "demo", "feat/export-pdf")).toThrow(StateError);
		expect(() => listTasks(home)).toThrow(file);
	});
});
