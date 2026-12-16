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

/** Ajoute un preset (dossier local ou dépôt git) et le choisit dans la config du projet. */
export function addPreset(ctx: Ctx, source: string): string {
	const config = requireConfig(ctx.cwd);
	let dir: string;
	let value: string;
	let action = "ajouté";

	if (isGitUrl(source)) {
		const name = basename(source).replace(/\.git$/, "");
		dir = join(ctx.home, "presets", name);
		value = name;
		if (existsSync(dir)) {
			git(dir, ["pull", "-q", "--ff-only"]);
			action = "mis à jour";
		} else {
			git(ctx.home, ["clone", "-q", "--depth", "1", source, dir]);
		}
		try {
			validatePreset(dir, config.root, ctx.home);
		} catch (e) {
			if (action === "ajouté") rmSync(dir, { recursive: true, force: true });
			throw e;
		}
	} else {
		dir = resolve(ctx.cwd, source);
		if (!existsSync(dir) || !statSync(dir).isDirectory()) {
			throw new PresetError(
				`preset introuvable : ${source} (cherché dans ${dir})`,
			);
		}
		const rel = relative(config.root, dir);
		value = rel.startsWith("..") ? rel : `./${rel}`;
		validatePreset(dir, config.root, ctx.home);
	}

	setPresetInConfig(config.file, value);
	const files = listFiles(dir).map((f) =>
		existsSync(join(DEFAULT_PRESET_DIR, f))
			? `- ${f} (remplace celui du preset par défaut)`
			: `- ${f}`,
	);
	return render(
		{
			preset: basename(dir),
			source,
			config: relative(config.root, config.file),
		},
		[
			`# Preset ${basename(dir)} ${action}`,
			`Choisi dans ${relative(config.root, config.file)} : \`preset: ${value}\`.`,
			`## Fichiers du preset\n\n${files.join("\n")}`,
			"Le reste vient du preset par défaut.",
		].join("\n\n"),
	);
}

/** Vérifie la structure d'un preset et chacun de ses fichiers. */
export function validatePreset(
	dir: string,
	projectRoot: string,
	home: string,
): void {
	if (!MARKERS.some((m) => existsSync(join(dir, m)))) {
		throw new PresetError(
			`${dir} n'est pas un preset : aucun de process.yaml, reviews.yaml, agents/`,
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
					`${processFile} : étape ${step.id} : agent inconnu : ${step.target}`,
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
			`git ${args[0]} a échoué : ${proc.stderr.toString().trim()}`,
		);
	}
}
