import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import pkg from "../package.json";
import { materializePreset } from "./embedded";
import { factoryHome } from "./state";

const SOURCE_PRESET_DIR = resolve(import.meta.dir, "../presets/default");

/**
 * Dossier du preset par défaut : celui du repo quand factory tourne depuis ses sources,
 * sinon le preset embarqué dans le binaire, écrit dans un cache propre à la version.
 */
export function defaultPresetDir(source: string, cache: string): string {
	return existsSync(join(source, "process.yaml"))
		? source
		: materializePreset(cache);
}

export const DEFAULT_PRESET_DIR = defaultPresetDir(
	SOURCE_PRESET_DIR,
	join(factoryHome(), "cache", `default-preset-${pkg.version}`),
);

export interface Preset {
	name: string;
	/** Dossier du preset choisi (celui par défaut si aucun). */
	dir: string;
	process: string;
	reviews: string;
	/** Nom de l'agent → chemin de son fichier Markdown. */
	agents: Record<string, string>;
}

export class PresetError extends Error {
	override name = "PresetError";
}

/**
 * Résout le preset de la config. `value` est un chemin (relatif au repo principal)
 * ou le nom d'un preset ajouté par add-preset, rangé dans `<home>/presets/<nom>`.
 * Chaque fichier absent du preset vient du preset par défaut.
 */
export function resolvePreset(
	value: string | null,
	projectRoot: string,
	home: string,
): Preset {
	if (value === null) return load("default", DEFAULT_PRESET_DIR);

	const isPath =
		isAbsolute(value) || value.startsWith(".") || value.includes("/");
	const dir = isPath
		? resolve(projectRoot, value)
		: join(home, "presets", value);
	if (!existsSync(dir) || !statSync(dir).isDirectory()) {
		throw new PresetError(
			isPath
				? `preset introuvable : ${value} (cherché dans ${dir})`
				: `preset introuvable : ${value}. Ajoutez-le avec factory add-preset, ou donnez un chemin.`,
		);
	}
	return load(basename(dir), dir);
}

function load(name: string, dir: string): Preset {
	const pick = (rel: string): string => {
		const own = join(dir, rel);
		return existsSync(own) ? own : join(DEFAULT_PRESET_DIR, rel);
	};
	const agents: Record<string, string> = {};
	for (const base of new Set([DEFAULT_PRESET_DIR, dir])) {
		const agentsDir = join(base, "agents");
		if (!existsSync(agentsDir)) continue;
		for (const file of readdirSync(agentsDir)) {
			if (file.endsWith(".md"))
				agents[file.slice(0, -3)] = join(agentsDir, file);
		}
	}
	return {
		name,
		dir,
		process: pick("process.yaml"),
		reviews: pick("reviews.yaml"),
		agents,
	};
}

/** Fichier `rel` du preset, ou du preset par défaut s'il en est absent. */
export function presetFile(preset: Preset, rel: string): string {
	const own = join(preset.dir, rel);
	return existsSync(own) ? own : join(DEFAULT_PRESET_DIR, rel);
}
