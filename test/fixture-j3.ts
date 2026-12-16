import { join } from "node:path";
import { start } from "../src/commands/start";
import { readTask, saveTask, type Task } from "../src/state";
import { demoProject } from "./helpers";

export const PROCESS = `steps:
  - id: spec
    agent: spec
  - id: spec-validation
    human: approve
  - id: build
    agent: builder
  - id: reviews
    reviews: reviews.yaml
    on_fail: build
  - id: human-test
    human: feedback
    goto: [build, spec]
  - id: pr
    agent: pr
`;

export const REVIEWS = `reviews:
  - id: tests
    script: sh tests.sh
  - id: code-review
    agent: claude-code
    command: /code-review high
`;

/** Projet "demo" avec un preset de test, une tâche feat/x démarrée. */
export function j3(options: { reviews?: string; config?: string } = {}) {
	const project = demoProject({
		".factory/config.yaml":
			options.config ?? "preset: ./p\nmax_failed_reviews: 2\n",
		"p/process.yaml": PROCESS,
		"p/reviews.yaml": options.reviews ?? REVIEWS,
		"tests.sh": 'echo "tests de $FACTORY_BRANCH"\ntest -f ok\n',
	});
	const ctx = { cwd: project.root, home: project.home };
	start(ctx, "ajoute un export PDF", "feat/x");
	const worktree = join(project.home, "worktrees/demo/feat/x/demo");
	const reports = join(project.home, "reports/demo/feat/x");
	const task = (): Task => {
		const t = readTask(project.home, "demo", "feat/x");
		if (!t) throw new Error("tâche absente");
		return t;
	};
	const moveTo = (step: string, patch: Partial<Task> = {}) =>
		saveTask(project.home, {
			...task(),
			progress: { ...task().progress, step },
			...patch,
		});
	return { ...project, ctx, worktree, reports, task, moveTo };
}
