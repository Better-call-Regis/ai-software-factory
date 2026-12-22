import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

type Env = Record<string, string | undefined>;

/** Lock file of `npx skills`: the skills a workflow needs, each pinned to a commit. */
const LOCK = "skills-lock.json";
/** Pinned: a new version of the installer must not change what a workflow gets. */
const INSTALLER = "skills@1.12.2";
/** Copy of the lock file the installed skills come from. */
const STAMP = ".agents/.factory-lock.json";

/** A skill the workflow needs, installed in the workflow's own folder. */
export interface WorkflowSkill {
	name: string;
	source: string;
	/** Its SKILL.md. */
	file: string;
	installed: boolean;
}

export class SkillsError extends Error {
	override name = "SkillsError";
}

/** Skills listed in the workflow's skills-lock.json; none without that file. */
export function workflowSkills(dir: string): WorkflowSkill[] {
	const lock = join(dir, LOCK);
	if (!existsSync(lock)) return [];
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(lock, "utf8"));
	} catch (e) {
		throw new SkillsError(`${lock}: invalid JSON (${(e as Error).message})`);
	}
	const skills = (raw as { skills?: unknown } | null)?.skills;
	if (typeof skills !== "object" || skills === null || Array.isArray(skills))
		throw new SkillsError(`${lock}: the file must contain skills`);
	return Object.entries(skills).map(([name, entry]) => {
		if (!/^\w[\w.-]*$/.test(name))
			throw new SkillsError(`${lock}: invalid skill name: ${name}`);
		const source = (entry as { source?: unknown } | null)?.source;
		const file = join(dir, ".agents/skills", name, "SKILL.md");
		return {
			name,
			source: typeof source === "string" ? source : "unknown source",
			file,
			installed: existsSync(file),
		};
	});
}

/**
 * Installs the workflow's missing or outdated skills in its `.agents/skills` folder,
 * with `npx skills install`. Skills the folder already holds are kept as they are.
 */
export function installSkills(
	dir: string,
	env: Env = process.env,
): WorkflowSkill[] {
	const skills = workflowSkills(dir);
	if (skills.length === 0) return [];
	const lock = join(dir, LOCK);
	const locked = readFileSync(lock, "utf8");
	const stamp = join(dir, STAMP);
	const outdated = existsSync(stamp) && readFileSync(stamp, "utf8") !== locked;
	if (!outdated && skills.every((s) => s.installed)) return skills;

	const folder = join(dir, ".agents");
	if (!existsSync(folder)) {
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, ".gitignore"), "*\n");
	}
	const { ok, output } = npx(["-y", INSTALLER, "install"], dir, env);
	// The installer accepts content that differs from the lock file, and rewrites the file.
	if (readFileSync(lock, "utf8") !== locked) {
		writeFileSync(lock, locked);
		for (const s of skills)
			rmSync(join(s.file, ".."), { recursive: true, force: true });
		throw new SkillsError(
			`${lock}: what was downloaded does not match this file; nothing was kept. If the skills changed on purpose, add them again with npx skills add`,
		);
	}
	const now = workflowSkills(dir);
	const missing = now.filter((s) => !s.installed).map((s) => s.name);
	if (!ok || missing.length > 0)
		throw new SkillsError(
			`${lock}: npx skills install failed${missing.length > 0 ? ` (missing: ${missing.join(", ")})` : ""}\n\n${output}`,
		);
	writeFileSync(stamp, locked);
	return now;
}

function npx(
	args: string[],
	cwd: string,
	env: Env,
): { ok: boolean; output: string } {
	const bin = env.FACTORY_NPX_BIN || "npx";
	try {
		const proc = Bun.spawnSync([bin, ...args], {
			cwd,
			// No telemetry, and no password prompt for a private source.
			env: { ...env, DISABLE_TELEMETRY: "1", GIT_TERMINAL_PROMPT: "0" },
			stdin: "ignore",
			stderr: "pipe",
		});
		return {
			ok: proc.exitCode === 0,
			output: Bun.stripANSI(`${proc.stdout}${proc.stderr}`).trim(),
		};
	} catch {
		throw new SkillsError(
			`npx not found (${bin}): install Node.js, which the skills in ${join(cwd, LOCK)} need`,
		);
	}
}

/** Tells a coding agent where the workflow's skills are: any of them can read a file. */
export function skillsSection(dir: string): string | null {
	const skills = workflowSkills(dir);
	if (skills.length === 0) return null;
	const lines = skills.map(
		(s) =>
			`- ${s.name}: ${s.file}${s.installed ? "" : " (not installed: `factory run` installs it)"}`,
	);
	return `## Skills\n\nThese skills come with the workflow. To use one, read its file and follow it; the paths it gives are relative to its folder.\n\n${lines.join("\n")}`;
}

/** Folder a coding agent reads the workflow's skills in; none when it needs none. */
export function skillsFolder(dir: string): string[] {
	return workflowSkills(dir).length > 0 ? [join(dir, ".agents")] : [];
}
