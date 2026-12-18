import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { readAgent } from "../agent";
import { setPresetInConfig } from "../config";
import { render } from "../output";
import { DEFAULT_PRESET_DIR, PresetError, resolvePreset } from "../preset";
import { parseProcess } from "../process";
import { parseReviews } from "../reviews";
import { type Ctx, requireConfig } from "../task";

const MARKERS = ["process.yaml", "reviews.yaml", "agents"];

export function isGitUrl(value: string): boolean {
	return (
		/^(https?|ssh|git|file):\/\//.test(value) ||
		/^git@/.test(value) ||
		value.endsWith(".git")
	);
}

/** Adds a workflow (local folder or git repo) and selects it in the project config. */
export function addPreset(ctx: Ctx, source: string): string {
	const config = requireConfig(ctx.cwd);
	let dir: string;
	let value: string;
	let action = "added";

	if (isGitUrl(source)) {
		const name = basename(source).replace(/\.git$/, "");
		dir = join(ctx.home, "workflows", name);
		value = name;
		if (existsSync(dir)) {
			git(dir, ["pull", "-q", "--ff-only"]);
			action = "updated";
		} else {
			git(ctx.home, ["clone", "-q", "--depth", "1", source, dir]);
		}
		try {
			validatePreset(dir, config.root, ctx.home);
		} catch (e) {
			if (action === "added") rmSync(dir, { recursive: true, force: true });
			throw e;
		}
	} else {
		dir = resolve(ctx.cwd, source);
		if (!existsSync(dir) || !statSync(dir).isDirectory()) {
			throw new PresetError(`workflow not found: ${source} (looked in ${dir})`);
		}
		const rel = relative(config.root, dir);
		value = rel.startsWith("..") ? rel : `./${rel}`;
		validatePreset(dir, config.root, ctx.home);
	}

	setPresetInConfig(config.file, value);
	const files = listFiles(dir).map((f) =>
		existsSync(join(DEFAULT_PRESET_DIR, f))
			? `- ${f} (replaces the default workflow's)`
			: `- ${f}`,
	);
	return render(
		{
			workflow: basename(dir),
			source,
			config: relative(config.root, config.file),
		},
		[
			`# Workflow ${basename(dir)} ${action}`,
			`Selected in ${relative(config.root, config.file)}: \`workflow: ${value}\`.`,
			`## Workflow files\n\n${files.join("\n")}`,
			"Everything else comes from the default workflow.",
		].join("\n\n"),
	);
}

/** Checks a workflow's structure and each of its files. */
export function validatePreset(
	dir: string,
	projectRoot: string,
	home: string,
): void {
	if (!MARKERS.some((m) => existsSync(join(dir, m)))) {
		throw new PresetError(
			`${dir} is not a workflow: none of process.yaml, reviews.yaml, agents/`,
		);
	}
	const agentsDir = join(dir, "agents");
	if (existsSync(agentsDir)) {
		for (const file of readdirSync(agentsDir).filter((f) =>
			f.endsWith(".md"),
		)) {
			readAgent(join(agentsDir, file));
		}
	}
	const reviews = join(dir, "reviews.yaml");
	if (existsSync(reviews)) parseReviews(readFileSync(reviews, "utf8"), reviews);
	const processFile = join(dir, "process.yaml");
	if (existsSync(processFile)) {
		const process = parseProcess(
			readFileSync(processFile, "utf8"),
			processFile,
		);
		const preset = resolvePreset(dir, projectRoot, home);
		for (const step of process.steps) {
			if (step.type === "agent" && !preset.agents[step.target]) {
				throw new PresetError(
					`${processFile}: step ${step.id}: unknown agent: ${step.target}`,
				);
			}
		}
	}
}

function listFiles(dir: string, prefix = ""): string[] {
	return readdirSync(join(dir, prefix))
		.filter((name) => name !== ".git")
		.sort()
		.flatMap((name) => {
			const rel = prefix ? `${prefix}/${name}` : name;
			return statSync(join(dir, rel)).isDirectory()
				? listFiles(dir, rel)
				: [rel];
		});
}

function git(cwd: string, args: string[]): void {
	const proc = Bun.spawnSync(["git", ...args], { cwd });
	if (proc.exitCode !== 0) {
		throw new PresetError(
			`git ${args[0]} failed: ${proc.stderr.toString().trim()}`,
		);
	}
}
