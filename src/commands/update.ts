import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
	appAsset,
	appLocation,
	installedApp,
	placeApp,
	recordApp,
} from "../desktop-app";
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
	/** The desktop app on this platform; null where there is none. */
	app: AppDeps | null;
};

export type AppDeps = {
	/** factory's home, where the installed app's version is recorded. */
	home: string;
	/** Release asset of the app for this platform. */
	asset: string;
	/** Where the app is installed. */
	path: string;
	/** Downloads a release asset into dir; null when the release does not have it. */
	download: (tag: string, name: string, dir: string) => string | null;
	/** Puts the downloaded asset in place at path. */
	place: (file: string, path: string) => void;
};

type AppStatus =
	| "updated"
	| "installed"
	| "up to date"
	| "not installed"
	| "not released"
	| "unsupported"
	| "unknown";

type CliStatus = "updated" | "up to date" | "from source" | "unknown";

/** Updates the CLI to the latest release, then the skills. */
export function update(
	deps: UpdateDeps,
	options: { skillsOnly?: boolean; app?: boolean } = {},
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
	const app = updateApp(deps, latest, options.app ?? false);
	const body = [
		cli === "updated" ||
		skills !== "up to date" ||
		app.status === "updated" ||
		app.status === "installed"
			? "# factory updated"
			: "# factory is up to date",
		"",
		cliLine,
		`- Skills: ${skills}, in ${join(deps.claudeDir, "skills")}`,
		...(app.line ? [app.line] : []),
		"",
		"Claude Code loads updated skills in its next session. Carry on with the current task: run `factory step`.",
	].join("\n");
	return render(
		{ type: "update", cli, version: latest, skills, app: app.status },
		body,
	);
}

/** Updates the desktop app if factory installed it, or installs it when asked. */
function updateApp(
	deps: UpdateDeps,
	latest: string | null,
	install: boolean,
): { status: AppStatus; line: string | null } {
	const app = deps.app;
	if (!app)
		return install
			? {
					status: "unsupported",
					line: "- Desktop app: none for this platform yet.",
				}
			: { status: "unsupported", line: null };
	const installed = installedApp(app.home);
	if (!installed && !install)
		return {
			status: "not installed",
			line: "- Desktop app: not installed; `factory update --app` installs it.",
		};
	if (latest === null)
		return {
			status: "unknown",
			line: "- Desktop app: could not check the latest release.",
		};
	if (installed && compareVersions(latest, installed.version) <= 0)
		return {
			status: "up to date",
			line: `- Desktop app: ${installed.version}, the latest release (${installed.path}).`,
		};
	const path = installed?.path ?? app.path;
	mkdirSync(dirname(path), { recursive: true });
	const dir = mkdtempSync(join(dirname(path), ".ai-factory-update-"));
	try {
		const file = app.download(`v${latest}`, app.asset, dir);
		if (!file)
			return {
				status: "not released",
				line: `- Desktop app: ${app.asset} is not in release v${latest} yet; run \`factory update --app\` again later.`,
			};
		app.place(file, path);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	recordApp(app.home, { version: latest, path });
	return installed
		? {
				status: "updated",
				line: `- Desktop app: ${installed.version} → ${latest} (${path}). Restart AI Factory if it is open.`,
			}
		: {
				status: "installed",
				line: `- Desktop app: ${latest} installed (${path}).`,
			};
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
	factoryHome: string,
): UpdateDeps {
	const name = `factory-${process.platform}-${process.arch}`;
	const asset = appAsset(process.platform, process.arch);
	const path = appLocation(process.platform, homedir());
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
		app:
			asset && path
				? {
						home: factoryHome,
						asset,
						path,
						download: ghDownloadAsset,
						place: (file, to) =>
							placeApp(process.platform, file, to, homedir()),
					}
				: null,
	};
}

/** Downloads a release asset with the GitHub CLI; null when the release does not have it. */
function ghDownloadAsset(
	tag: string,
	name: string,
	dir: string,
): string | null {
	const proc = Bun.spawnSync(
		[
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
		],
		{ stderr: "pipe" },
	);
	const err = proc.stderr.toString().trim();
	if (proc.exitCode === 0) return join(dir, name);
	if (/no assets? match/i.test(err)) return null;
	throw new Error(`cannot download ${name} ${tag} with the GitHub CLI: ${err}`);
}
