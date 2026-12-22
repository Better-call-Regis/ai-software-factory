import { existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Config } from "./config";
import { gitDirs } from "./git";
import type { Task } from "./state";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export interface Limits {
	/** Folders the command may write in; everything else is read-only. */
	writable: string[];
	/** Files and folders that stay read-only inside the writable ones. */
	readOnly: string[];
}

/** What coding agents and package managers keep in the developer's home. */
const HOME_WRITABLE = [
	".claude",
	".codex",
	".opencode",
	".config/opencode",
	".local/share",
	".local/state",
	".cache",
	"Library/Caches",
	"Library/pnpm",
	".npm",
	".bun",
	".cargo",
	".rustup",
	"go",
	".gradle",
	".m2",
	".nuget",
	".pub-cache",
	".docker",
];

/** Instructions and settings the developer's next sessions would follow. */
const HOME_READ_ONLY = [
	".claude/settings.json",
	".claude/settings.local.json",
	".claude/CLAUDE.md",
	".claude/skills",
	".claude/agents",
	".claude/commands",
	".claude/hooks",
];

/** The path sandbox-exec sees: symbolic links resolved (/tmp, /var…). */
const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);

/**
 * What a subagent of this task may write: the task's worktrees, their repos' git
 * folders (a commit writes there), factory's own state, temporary folders, and
 * the coding agents' and package managers' folders. Other tasks' worktrees stay
 * read-only.
 */
export function taskLimits(home: string, config: Config, task: Task): Limits {
	const user = homedir();
	const extra = config.run.writable.map((p) =>
		p === "~" || p.startsWith("~/")
			? join(user, p.slice(1))
			: resolve(config.root, p),
	);
	return {
		writable: [
			"/dev",
			"/private/tmp",
			"/private/var/folders",
			tmpdir(),
			home,
			...HOME_WRITABLE.map((p) => join(user, p)),
			...taskGitDirs(task),
			...extra,
		],
		readOnly: [
			...HOME_READ_ONLY.map((p) => join(user, p)),
			join(home, "worktrees"),
			join(home, "workflows"),
		],
	};
}

/**
 * Git folders of the task's repos, in the original repos. A worktree's own one is
 * inside the shared one, but Codex keeps it read-only unless it is named.
 */
export function taskGitDirs(task: Task): string[] {
	return task.worktrees.flatMap((w) => gitDirs(w.path));
}

/**
 * The command, run by macOS's sandbox-exec with these limits: they hold for every
 * tool of the coding agent and every program it starts. `last` folders are
 * writable whatever `readOnly` says. Other platforms: the command as it is.
 */
export function confine(
	command: string[],
	limits: Limits,
	platform: string = process.platform,
	last: string[] = [],
): string[] {
	if (platform !== "darwin" || !existsSync(SANDBOX_EXEC)) return command;
	const quote = (s: string) =>
		`"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
	const paths = (list: string[]) =>
		list.map((p) => `(subpath ${quote(real(p))})`).join(" ");
	const rule = (effect: string, list: string[]) =>
		list.length > 0 ? [`(${effect} file-write* ${paths(list)})`] : [];
	// Claude Code replaces ~/.claude.json through temporary files next to it.
	const claudeJson = `^${homedir().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\.claude\\.json`;
	// The last matching rule wins.
	const profile = [
		"(version 1)",
		"(allow default)",
		"(deny file-write*)",
		`(allow file-write* (regex #"${claudeJson}"))`,
		...rule("allow", limits.writable),
		...rule("deny", limits.readOnly),
		...rule("allow", last),
	].join("\n");
	return [SANDBOX_EXEC, "-p", profile, ...command];
}
