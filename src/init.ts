import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const SPEC_DIRS = [
	"specs",
	"spec",
	"docs/specs",
	"docs/spec",
	"doc/specs",
	".specs",
];
const HEAVY = new Set([
	"node_modules",
	"dist",
	"build",
	".venv",
	"venv",
	"target",
	"coverage",
	".next",
	".turbo",
	".cache",
	"__pycache__",
	".DS_Store",
]);
const MAX_BOOTSTRAP = 30;

function git(cwd: string, args: string[]): string | null {
	const proc = Bun.spawnSync(["git", ...args], { cwd });
	return proc.exitCode === 0 ? proc.stdout.toString().trim() : null;
}

/** Root of the git repo that contains `dir` (the folder with a `.git`), or null. */
export function findRepoRoot(dir: string): string | null {
	for (let current = dir; ; current = dirname(current)) {
		if (existsSync(join(current, ".git"))) return current;
		if (dirname(current) === current) return null;
	}
}

export function detectSpecs(root: string): string[] {
	return SPEC_DIRS.filter((d) => {
		const path = join(root, d);
		return existsSync(path) && statSync(path).isDirectory();
	}).map((d) => `${d}/`);
}

/** Git-ignored files that matter to run the project (.env, local config…). */
export function detectBootstrap(repo: string): string[] {
	const out = git(repo, [
		"ls-files",
		"--others",
		"--ignored",
		"--exclude-standard",
		"--directory",
	]);
	if (!out) return [];
	const paths = out
		.split("\n")
		.filter((p) => p !== "" && !p.split("/").some((part) => HEAVY.has(part)));
	// A folder listed along with files inside it: keep the files, they are more precise.
	return paths
		.filter(
			(p) =>
				!(p.endsWith("/") && paths.some((q) => q !== p && q.startsWith(p))),
		)
		.slice(0, MAX_BOOTSTRAP);
}

export function detectSiblingRepos(root: string): string[] {
	const parent = dirname(root);
	return readdirSync(parent)
		.filter(
			(name) =>
				name !== basename(root) && existsSync(join(parent, name, ".git")),
		)
		.sort()
		.map((name) => `../${name}`);
}

export function defaultBranch(root: string): string {
	const remote = git(root, [
		"symbolic-ref",
		"--short",
		"refs/remotes/origin/HEAD",
	]);
	if (remote) return remote.replace(/^origin\//, "");
	return git(root, ["branch", "--show-current"]) || "main";
}

export interface InitInfo {
	root: string;
	configFile: string;
	existingConfig: boolean;
	baseBranch: string;
	specs: string[];
	bootstrap: string[];
	siblings: string[];
	skill: string;
}

const list = (items: string[]) => items.join(", ");

/** Prompt the agent follows to set up the project. */
export function initPrompt(info: InitInfo): string {
	const config = `\`${info.configFile}\``;
	const intro = info.existingConfig
		? `A config already exists (${config}): complete it without overwriting the values the developer chose, and do not recreate a file that exists.`
		: `You will create the config ${config}.`;
	const specs =
		info.specs.length > 0
			? `Existing specs found: ${list(info.specs)}. Look at their format: factory will follow it. Have the developer confirm the folder.`
			: "No specs found: suggest `specs/` in the main repo and ask for confirmation.";
	const siblings =
		info.siblings.length > 0
			? `Neighbouring repos found: ${list(info.siblings)}.`
			: "No neighbouring repo found.";
	const bootstrap =
		info.bootstrap.length > 0
			? `Ignored files found: ${list(info.bootstrap)}.`
			: "No ignored file found in the main repo.";

	return `# factory setup

Project: ${info.root}

You are setting up this project for factory. Ask the developer the questions you need, one at a time, with your suggestion each time. ${intro}

## 1. Repos of the stack

${siblings} Ask which repos belong to the stack, besides the main repo (\`.\`). Paths are relative to the main repo.

## 2. Base branch for PRs

Branch found: ${info.baseBranch}. Have it confirmed. Then ask whether every repo of the stack uses this branch: a repo whose PRs target another branch (for example \`develop\`) gets its own \`base_branch\` in its \`repos\` entry.

## 3. Control script

Create \`.factory/control.sh\` in the main repo. If it already exists, keep it and only check that it accepts \`--all\` and passes. It runs the project's linter, formatter (in check mode) and tests, and exits with a non-zero code on any failure. Find the commands in the project (package.json, Makefile, pyproject…) and have them confirmed. If the tests are slow, ask whether to run all of them or only some; with the \`--all\` option, the script always runs every test (the reviews use it). Make it executable: \`chmod +x .factory/control.sh\`. Run it once to check that it passes.

## 4. Specs

${specs}

Then ask where the project keeps its implementation plans. If they live in another folder than the specs (for example \`tasks/\`), set \`plans_dir\` to it: the plan agent writes there and factory ui shows the plans from there.

## 5. Bootstrap

${bootstrap} For each repo of the stack, suggest the list of git-ignored files to copy into the worktrees (\`.env\`, local config…), and have it confirmed.

## 6. Worktree resources

Each task runs in its own worktrees, and several tasks run at the same time: they must not share a local database. Look for one in the project (docker-compose, .env, ORM config, migrations) and ask the developer whether each worktree should get its own database, and whether other resources must not be shared (ports, queues, storage). If so, create \`.factory/setup.sh\` in the main repo. \`factory start\` runs it once, in the task's main worktree, after the worktrees are created and the bootstrap files copied, with \`FACTORY_PROJECT\`, \`FACTORY_BRANCH\`, \`FACTORY_TASK_DIR\`, \`FACTORY_WORKTREES\` (colon-separated) and \`FACTORY_SLUG\` (project and branch, lowercase, \`[a-z0-9_]\`). The script:

- creates the task's own database, named from \`FACTORY_SLUG\`, and applies the migrations or the seed;
- writes its connection settings into the worktrees' copied files (\`.env\`…), never into the main repo's;
- can run again without failing when the database already exists;
- exits with a non-zero code on failure: the task is then not created.

Make it executable, add \`setup: .factory/setup.sh\` to the config, and run it once by hand with test values to check it.

Then the local stack. At the human test, the agent starts the task's stack from its worktrees so the developer only has to open the app. Find how the project runs locally (package.json scripts, Makefile, docker-compose, Procfile…) and create \`.factory/stack.sh\` in the main repo, with the same variables. The script:

- starts every service of the stack from the worktrees in \`FACTORY_WORKTREES\`, never from the main repo, with the task's database;
- uses ports no other task uses (free ports, or ports derived from \`FACTORY_SLUG\`), so that two tasks can be tested at the same time;
- prints the URLs to open once the stack is ready, and keeps running in the foreground until it is stopped.

Make it executable, add \`stack: .factory/stack.sh\` to the config, and run it once by hand to check it.

## 7. Config

Write ${config}:

\`\`\`yaml
base_branch: ${info.baseBranch}
repos:
  - path: .
    copy: []        # bootstrap files
  # - path: ../api
  #   copy: []
  #   base_branch: develop   # only when this repo targets another branch
specs_dir: specs/
plans_dir: null     # folder of the implementation plans, when not with the specs
reports_dir: null   # null = reports stay local
max_failed_reviews: 15
setup: null        # .factory/setup.sh when worktrees need their own database
stack: null        # .factory/stack.sh, started by the agent for the human test
\`\`\`

Then run \`factory status\`: it must answer without error. Otherwise, fix the config.

## 8. Commit

Worktrees start from the base branch: the config and the control, setup and stack scripts must be committed there. Offer the developer to make this commit on the base branch ${info.baseBranch}, and make it if they agree.

## Done

The factory skills (\`factory\` and \`factory-spec-format\`) are ${info.skill} at user level, for Claude Code, OpenCode and Codex. Tell the developer they can start a task with \`/factory "<request>"\` (\`$factory "<request>"\` in Codex).`;
}
