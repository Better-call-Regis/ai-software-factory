#!/usr/bin/env bun
import { parseArgs } from "node:util";
import pkg from "../package.json";
import { addPreset } from "./commands/add-preset";
import { approve } from "./commands/approve";
import { done } from "./commands/done";
import { feedback } from "./commands/feedback";
import { init } from "./commands/init";
import { start } from "./commands/start";
import { status } from "./commands/status";
import { step } from "./commands/step";
import { loadConfig } from "./config";
import { claudeDir } from "./skill";
import { factoryHome, listTasks } from "./state";
import { type Ctx, isInside } from "./task";

const USAGE = `Usage :
  factory --init [--project]                      prépare le projet (lancé tout seul sans config)
  factory add-preset <dossier|URL git>            ajoute un preset et le choisit pour le projet
  factory start "<demande>" --branch <nom>        crée une tâche et ses worktrees
  factory step [--branch <nom>]                   renvoie l'étape à faire
  factory done [--branch <nom>] [--pr <adresse>…] clôt l'étape, lance scripts et reviews
  factory approve [--branch <nom>]                valide l'étape humaine, ou continue une tâche bloquée
  factory feedback "<retours>" [--goto <étape>]   transmet les retours du développeur
  factory status                                  liste les tâches en cours
  factory --version`;

/** Commandes qui démarrent l'init quand aucune config n'est trouvée. */
const NEED_CONFIG = [
	undefined,
	"start",
	"step",
	"done",
	"approve",
	"feedback",
	"add-preset",
];

function args(argv: string[]) {
	return parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			branch: { type: "string" },
			goto: { type: "string" },
			pr: { type: "string", multiple: true },
			project: { type: "boolean" },
		},
	});
}

function needsInit(ctx: Ctx): boolean {
	if (loadConfig(ctx.cwd)) return false;
	return !listTasks(ctx.home).some((t) => isInside(ctx.cwd, t.task_dir));
}

/** Lance l'init : prompt renvoyé à l'agent dans Claude Code, session Claude Code ouverte sinon. */
function runInit(ctx: Ctx, project: boolean, reason?: string): number {
	const result = init(ctx, {
		project,
		claudeDir: claudeDir(),
		insideClaude: process.env.CLAUDECODE === "1",
		reason,
	});
	if (result.mode === "print") {
		process.stdout.write(result.output);
		return 0;
	}
	const bin = process.env.FACTORY_CLAUDE_BIN || "claude";
	try {
		const proc = Bun.spawnSync([bin, result.output], {
			cwd: ctx.cwd,
			stdio: ["inherit", "inherit", "inherit"],
		});
		return proc.exitCode ?? 1;
	} catch (e) {
		throw new Error(
			`impossible de lancer Claude Code (${bin}) : ${(e as Error).message}`,
		);
	}
}

export function main(argv: string[]): number {
	const [command, ...rest] = argv;
	const ctx: Ctx = { cwd: process.cwd(), home: factoryHome() };
	const print = (text: string) => {
		process.stdout.write(text);
		return 0;
	};
	try {
		if (command === "--version" || command === "-v") {
			console.log(pkg.version);
			return 0;
		}
		if (command === "--help" || command === "-h") {
			console.log(USAGE);
			return 0;
		}
		if (command === "--init")
			return runInit(ctx, args(rest).values.project ?? false);
		if (NEED_CONFIG.includes(command) && needsInit(ctx)) {
			return runInit(ctx, false, "aucune config factory trouvée");
		}
		switch (command) {
			case undefined:
				console.log(USAGE);
				return 0;
			case "add-preset": {
				const [source] = args(rest).positionals;
				if (!source)
					throw new Error(
						"précisez le preset : factory add-preset <dossier ou URL git>",
					);
				return print(addPreset(ctx, source));
			}
			case "status":
				return print(status(loadConfig(ctx.cwd), ctx.home));
			case "start": {
				const { values, positionals } = args(rest);
				return print(start(ctx, positionals.join(" "), values.branch));
			}
			case "step":
				return print(step(ctx, args(rest).values.branch));
			case "done": {
				const { values } = args(rest);
				return print(done(ctx, values.branch, values.pr ?? []));
			}
			case "approve":
				return print(approve(ctx, args(rest).values.branch));
			case "feedback": {
				const { values, positionals } = args(rest);
				return print(
					feedback(ctx, positionals.join(" "), values.goto, values.branch),
				);
			}
		}
		console.error(`commande inconnue : ${command}\n\n${USAGE}`);
		return 2;
	} catch (e) {
		console.error(`factory : ${(e as Error).message}`);
		return 1;
	}
}

if (import.meta.main) process.exit(main(Bun.argv.slice(2)));
