import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface RepoConfig {
	path: string;
	copy: string[];
}

export interface Config {
	/** Dossier du repo principal, qui contient la config. */
	root: string;
	/** Fichier de config lu. */
	file: string;
	/** Nom du projet : nom du dossier du repo principal. */
	project: string;
	preset: string | null;
	base_branch: string;
	repos: RepoConfig[];
	specs_dir: string;
	reports_dir: string | null;
	max_failed_reviews: number;
}

export class ConfigError extends Error {
	override name = "ConfigError";
}

export const CONFIG_FILES = [".factory/config.yaml", "factory.yaml"] as const;

const KEYS = [
	"preset",
	"base_branch",
	"repos",
	"specs_dir",
	"reports_dir",
	"max_failed_reviews",
];

/** Cherche la config à partir de `dir` puis dans ses parents. Renvoie null si aucune. */
export function loadConfig(dir: string): Config | null {
	for (let current = dir; ; current = dirname(current)) {
		const found = CONFIG_FILES.map((f) => join(current, f)).filter((f) =>
			existsSync(f),
		);
		if (found.length > 1) {
			throw new ConfigError(
				`deux fichiers de config dans ${current} : ${found.join(" et ")}. Gardez-en un seul.`,
			);
		}
		const [file] = found;
		if (file) return parseConfig(current, file, readFileSync(file, "utf8"));
		if (dirname(current) === current) return null;
	}
}

export function parseConfig(root: string, file: string, text: string): Config {
	const fail = (message: string): never => {
		throw new ConfigError(`${file} : ${message}`);
	};

	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text) ?? {};
	} catch (e) {
		return fail(`YAML invalide (${(e as Error).message})`);
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return fail("la config doit être un objet YAML");
	}
	const data = raw as Record<string, unknown>;

	for (const key of Object.keys(data)) {
		if (!KEYS.includes(key)) {
			fail(`clé inconnue : ${key}. Clés possibles : ${KEYS.join(", ")}`);
		}
	}

	const text_ = (key: string, fallback: string | null): string | null => {
		const value = data[key];
		if (value === undefined || value === null) return fallback;
		if (typeof value !== "string") return fail(`${key} doit être un texte`);
		return value;
	};

	const max = data.max_failed_reviews ?? 15;
	if (typeof max !== "number" || !Number.isInteger(max) || max < 1) {
		fail("max_failed_reviews doit être un entier positif");
	}

	return {
		root,
		file,
		project: basename(root),
		preset: text_("preset", null),
		base_branch: text_("base_branch", "main") as string,
		repos: parseRepos(data.repos, fail),
		specs_dir: text_("specs_dir", "specs/") as string,
		reports_dir: text_("reports_dir", null),
		max_failed_reviews: max as number,
	};
}

function parseRepos(
	value: unknown,
	fail: (message: string) => never,
): RepoConfig[] {
	if (value === undefined || value === null) return [{ path: ".", copy: [] }];
	if (!Array.isArray(value)) return fail("repos doit être une liste");
	if (value.length === 0) return fail("repos doit contenir au moins un repo");
	return value.map((repo, i) => {
		if (typeof repo !== "object" || repo === null) {
			return fail(`repos[${i}] doit être un objet avec path`);
		}
		const { path, copy = [], ...rest } = repo as Record<string, unknown>;
		const extra = Object.keys(rest);
		if (extra.length > 0) fail(`repos[${i}] : clé inconnue : ${extra[0]}`);
		if (typeof path !== "string" || path === "") {
			fail(`repos[${i}].path est obligatoire`);
		}
		if (
			!Array.isArray(copy) ||
			!copy.every((c): c is string => typeof c === "string")
		) {
			fail(`repos[${i}].copy doit être une liste de chemins`);
		}
		return { path: path as string, copy: copy as string[] };
	});
}

/** Choisit le preset dans le fichier de config, en gardant le reste du fichier tel quel. */
export function setPresetInConfig(file: string, value: string): void {
	const text = readFileSync(file, "utf8");
	const line = `preset: ${value}`;
	const next = /^preset:.*$/m.test(text)
		? text.replace(/^preset:.*$/m, line)
		: `${line}\n${text}`;
	writeFileSync(file, next);
}
