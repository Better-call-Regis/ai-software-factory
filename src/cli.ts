#!/usr/bin/env bun
import { parseArgs } from "node:util";
import pkg from "../package.json";
import { done } from "./commands/done";
import { start } from "./commands/start";
import { status } from "./commands/status";
import { step } from "./commands/step";
import { loadConfig } from "./config";
import { factoryHome } from "./state";
import type { Ctx } from "./task";

const USAGE = `Usage :
  factory --init [--project]                      prépare le projet (J5)
  factory add-preset <dossier|git>                ajoute un preset (J5)
  factory start "<demande>" --branch <nom>        crée une tâche et son worktree
  factory step [--branch <nom>]                   renvoie l'étape à faire
  factory done [--branch <nom>]                   clôt l'étape et lance les scripts
  factory approve                                 valide l'étape humaine (J3)
  factory feedback "<retours>" [--goto build|spec] (J3)
  factory status                                  liste les tâches en cours
  factory --version`;

const PLANNED = ["--init", "add-preset", "approve", "feedback"];

function args(argv: string[]) {
	return parseArgs({
		args: argv,
		allowPositionals: true,
		options: { branch: { type: "string" } },
	});
}

export function main(argv: string[]): number {
	const [command, ...rest] = argv;
	const ctx: Ctx = { cwd: process.cwd(), home: factoryHome() };
	const print = (text: string) => {
		process.stdout.write(text);
		return 0;
	};
	try {
		switch (command) {
			case "--version":
			case "-v":
				console.log(pkg.version);
				return 0;
			case undefined:
			case "--help":
			case "-h":
				console.log(USAGE);
				return 0;
			case "status":
				return print(status(loadConfig(ctx.cwd), ctx.home));
			case "start": {
				const { values, positionals } = args(rest);
				return print(start(ctx, positionals.join(" "), values.branch));
			}
			case "step":
				return print(step(ctx, args(rest).values.branch));
			case "done":
				return print(done(ctx, args(rest).values.branch));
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
