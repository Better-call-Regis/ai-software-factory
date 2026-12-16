import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import pkg from "../package.json";
import { materializePreset } from "./embedded";
import { factoryHome } from "./state";

const SOURCE_PRESET_DIR = resolve(import.meta.dir, "../presets/default");

/**
 * Default preset folder: the repo's own when factory runs from source,
 * otherwise the preset embedded in the binary, written to a per-version cache.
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
	/** Folder of the chosen preset (the default one if none). */
	dir: string;
	process: string;
	reviews: string;
	/** Agent name → path of its Markdown file. */
	agents: Record<string, string>;
}

export class PresetError extends Error {
	override name = "PresetError";
}

/**
 * Resolves the config's preset. `value` is a path (relative to the main repo)
 * or the name of a preset added with add-preset, stored in `<home>/presets/<name>`.
 * Any file missing from the preset comes from the default preset.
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
				? `preset not found: ${value} (looked in ${dir})`
				: `preset not found: ${value}. Add it with factory add-preset, or give a path.`,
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

/** File `rel` of the preset, or of the default preset when the preset lacks it. */
export function presetFile(preset: Preset, rel: string): string {
	const own = join(preset.dir, rel);
	return existsSync(own) ? own : join(DEFAULT_PRESET_DIR, rel);
}
