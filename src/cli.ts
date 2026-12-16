#!/usr/bin/env bun
import pkg from "../package.json";
import { status } from "./commands/status";
import { loadConfig } from "./config";
import { factoryHome } from "./state";

const USAGE = `Usage :
  factory --init [--project]       prépare le projet (J5)
  factory add-preset <dossier|git> ajoute un preset (J5)
  factory start "<demande>"        crée une tâche (J2)
  factory step                     renvoie l'étape à faire (J2)
  factory done                     clôt l'étape courante (J2)
  factory approve                  valide l'étape humaine (J3)
  factory feedback "<retours>" [--goto build|spec]   (J3)
  factory status                   liste les tâches en cours
  factory --version`;

const PLANNED = [
	"--init",
	"add-preset",
	"start",
	"step",
	"done",
	"approve",
	"feedback",
];

export function main(argv: string[]): number {
	const [command] = argv;
	try {
		if (command === "--version" || command === "-v") {
			console.log(pkg.version);
			return 0;
		}
		if (command === undefined || command === "--help" || command === "-h") {
			console.log(USAGE);
			return 0;
		}
		if (command === "status") {
			process.stdout.write(status(loadConfig(process.cwd()), factoryHome()));
			return 0;
		}
		if (PLANNED.includes(command)) {
			console.error(
				`factory ${command} n'est pas encore disponible dans cette version.`,
			);
			return 2;
		}
		console.error(`commande inconnue : ${command}\n\n${USAGE}`);
		return 2;
	} catch (e) {
		console.error(`factory : ${(e as Error).message}`);
		return 1;
	}
}

if (import.meta.main) process.exit(main(Bun.argv.slice(2)));
