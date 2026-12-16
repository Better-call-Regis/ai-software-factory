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

/** Racine du repo git qui contient `dir` (dossier qui a un `.git`), ou null. */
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

/** Fichiers ignorés par git qui comptent pour lancer le projet (.env, config locale…). */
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
	// Un dossier listé avec des fichiers dedans : on garde les fichiers, plus précis.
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

/** Prompt que suit l'agent pour préparer le projet. */
export function initPrompt(info: InitInfo): string {
	const config = `\`${info.configFile}\``;
	const intro = info.existingConfig
		? `Une config existe déjà (${config}) : complète-la sans écraser les valeurs que le développeur a choisies, et ne recrée pas un fichier qui existe.`
		: `Tu vas créer la config ${config}.`;
	const specs =
		info.specs.length > 0
			? `Specs existantes détectées : ${list(info.specs)}. Regarde leur modèle : factory le suivra. Fais confirmer le dossier au développeur.`
			: "Aucune spec détectée : propose `specs/` dans le repo principal et demande confirmation.";
	const siblings =
		info.siblings.length > 0
			? `Repos voisins détectés : ${list(info.siblings)}.`
			: "Aucun repo voisin détecté.";
	const bootstrap =
		info.bootstrap.length > 0
			? `Fichiers ignorés détectés : ${list(info.bootstrap)}.`
			: "Aucun fichier ignoré détecté dans le repo principal.";

	return `# Initialisation de factory

Projet : ${info.root}

Tu prépares ce projet pour factory, en posant au développeur les questions nécessaires, une à la fois, avec ta proposition à chaque fois. ${intro}

## 1. Les repos de la stack

${siblings} Demande quels repos font partie de la stack, en plus du repo principal (\`.\`). Les chemins sont relatifs au repo principal.

## 2. La branche d'origine des PR

Branche détectée : ${info.baseBranch}. Fais-la confirmer.

## 3. Le script de contrôle

Crée \`.factory/control.sh\` dans le repo principal. S'il existe déjà, garde-le et vérifie seulement qu'il accepte \`--all\` et qu'il passe. Il lance le linter, le formateur (en vérification) et les tests du projet, et sort avec un code non nul au moindre échec. Repère les commandes dans le projet (package.json, Makefile, pyproject…) et fais-les valider. Si les tests sont longs, demande s'il faut tous les lancer ou seulement certains ; avec l'option \`--all\`, le script lance toujours tous les tests (les reviews l'utilisent). Rends-le exécutable : \`chmod +x .factory/control.sh\`. Lance-le une fois pour vérifier qu'il passe.

## 4. Les specs

${specs}

## 5. Le bootstrap

${bootstrap} Pour chaque repo de la stack, propose la liste des fichiers ignorés par git à copier dans les worktrees (\`.env\`, config locale…), et fais-la valider.

## 6. La config

Écris ${config} :

\`\`\`yaml
base_branch: ${info.baseBranch}
repos:
  - path: .
    copy: []        # fichiers du bootstrap
specs_dir: specs/
reports_dir: null   # null = rapports en local seulement
max_failed_reviews: 15
\`\`\`

Puis lance \`factory status\` : il doit répondre sans erreur. Sinon, corrige la config.

## 7. Le commit

Les worktrees partent de la branche d'origine : la config et le script de contrôle doivent y être commités. Propose au développeur de faire ce commit sur la branche d'origine ${info.baseBranch}, et fais-le s'il accepte.

## Fin

Le skill factory est ${info.skill} au niveau utilisateur de Claude Code. Dis au développeur qu'il peut lancer une tâche avec \`/factory "<demande>"\`.`;
}
