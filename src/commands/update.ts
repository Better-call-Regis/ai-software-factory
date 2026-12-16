import { chmodSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { render } from "../output";
import { installSkill, type SkillStatus } from "../skill";
import { compareVersions, REPO } from "../update";

export type UpdateDeps = {
	/** Version of the running CLI. */
	current: string;
	/** Latest released version, asked now (no cache); null when unknown. */
	latest: () => string | null;
	/** True for the compiled binary, false when run from source. */
	compiled: boolean;
	/** Path of the running binary. */
	execPath: string;
	claudeDir: string;
	/** Downloads the release binary for this platform into dir, returns its path. */
	download: (tag: string, dir: string) => string;
	run: (path: string, args: string[]) => { code: number; out: string };
};

type CliStatus = "updated" | "up to date" | "from source" | "unknown";

/** Updates the CLI to the latest release, then the skills. */
export function update(
	deps: UpdateDeps,
	options: { skillsOnly?: boolean } = {},
): string {
	if (options.skillsOnly) {
		const skills = installSkill(deps.claudeDir);
		return render({ type: "update", skills }, `# Skills ${skills}`);
	}
	const latest = deps.latest();
	const newer = latest !== null && compareVersions(latest, deps.current) > 0;
	let cli: CliStatus;
	let skills: SkillStatus | string;
	let cliLine: string;
	if (latest === null) {
		cli = "unknown";
		cliLine = `- CLI: ${deps.current}; could not check the latest release (it needs the GitHub CLI, signed in with access to ${REPO}).`;
	} else if (!newer) {
		cli = "up to date";
		cliLine = `- CLI: ${deps.current}, the latest release.`;
	} else if (!deps.compiled) {
		cli = "from source";
		cliLine = `- CLI: ${latest} is out; this CLI runs from source, update it with \`git pull\`.`;
	} else {
		replaceBinary(deps, latest);
		cli = "updated";
		cliLine = `- CLI: ${deps.current} → ${latest} (${deps.execPath})`;
	}
	if (cli === "updated") {
		// The new binary installs its own skills.
		const r = deps.run(deps.execPath, ["update", "--skills"]);
		skills = r.out.match(/^skills: (.+)$/m)?.[1] ?? "unknown";
	} else {
		skills = installSkill(deps.claudeDir);
	}
	const body = [
		cli === "updated" || skills !== "up to date"
			? "# factory updated"
			: "# factory is up to date",
		"",
		cliLine,
		`- Skills: ${skills}, in ${join(deps.claudeDir, "skills")}`,
		"",
		"Claude Code loads updated skills in its next session. Carry on with the current task: run `factory step`.",
	].join("\n");
	return render({ type: "update", cli, version: latest, skills }, body);
}

/** Downloads the release next to the running binary, checks its version, then swaps it in. */
function replaceBinary(deps: UpdateDeps, latest: string): void {
	const dir = mkdtempSync(join(dirname(deps.execPath), ".factory-update-"));
	try {
		const file = deps.download(`v${latest}`, dir);
		chmodSync(file, 0o755);
		const reported = deps.run(file, ["--version"]).out.trim();
		if (reported !== latest) {
			throw new Error(
				`the downloaded binary reports ${reported}, expected ${latest}: nothing was changed`,
			);
		}
		renameSync(file, deps.execPath);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Real dependencies: GitHub CLI for the download, the running process for the rest. */
export function realUpdateDeps(
	current: string,
	claudeDir: string,
	latest: () => string | null,
): UpdateDeps {
	const name = `factory-${process.platform}-${process.arch}`;
	return {
		current,
		latest,
		compiled: import.meta.dir.startsWith("/$bunfs"),
		execPath: process.execPath,
		claudeDir,
		download: (tag, dir) => {
			const proc = Bun.spawnSync([
				"gh",
				"release",
				"download",
				tag,
				"--repo",
				REPO,
				"--pattern",
				name,
				"--dir",
				dir,
			]);
			if (proc.exitCode !== 0) {
				throw new Error(
					`cannot download ${name} ${tag} with the GitHub CLI: ${proc.stderr.toString().trim()}`,
				);
			}
			return join(dir, name);
		},
		run: (path, args) => {
			const proc = Bun.spawnSync([path, ...args]);
			return { code: proc.exitCode ?? 1, out: proc.stdout.toString() };
		},
	};
}
