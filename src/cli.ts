#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import pkg from "../package.json";
import { inCodexSandbox, insideAgent, openingCommand } from "./agent-session";
import { ghPrState } from "./cleanup";
import { answer } from "./commands/answer";
import { approve } from "./commands/approve";
import { ask as askDeveloper } from "./commands/ask";
import { clean } from "./commands/clean";
import { done } from "./commands/done";
import { feedback } from "./commands/feedback";
import { graph } from "./commands/graph";
import { init } from "./commands/init";
import { log } from "./commands/log";
import { run } from "./commands/run";
import { signal } from "./commands/signal";
import { start } from "./commands/start";
import { status } from "./commands/status";
import { step } from "./commands/step";
import { realUpdateDeps, update } from "./commands/update";
import { wait } from "./commands/wait";
import { uninstall, workflow } from "./commands/workflow";
import { loadConfig } from "./config";
import { installedApp } from "./desktop-app";
import type { Ask } from "./find-workflow";
import { render } from "./output";
import { claudeDir } from "./skill";
import { factoryHome, listTasks } from "./state";
import { type Ctx, isInside } from "./task";
import { installedApps, openSession } from "./ui/apps";
import { startUi } from "./ui/server";
import {
	latestSource,
	latestVersion,
	outdatedSkills,
	updateNotice,
} from "./update";

const USAGE = `Usage:
  factory --init [--project]                     sets up the project (runs by itself when no config is found)
  factory start "<request>" --branch <name> --title "<title>"
                                                 creates a task and its worktrees
  factory workflow <name|folder|git URL> "<request>" --branch <name> --title "<title>"
                                                 the same with another workflow, downloaded from the marketplace when it is not on this machine
  factory workflow <name|folder|git URL> [--default] [--global]
                                                 finds and checks a workflow without starting a task (--default: makes it the project's workflow, --global: the machine's, in <FACTORY_HOME>/config.yaml; run inside a project)
             [--update|--no-update]              a downloaded workflow with a newer version: updates it, or keeps the installed one (asked when missing)
  factory workflow <name> --uninstall             deletes an installed workflow, unless a default or an open task uses it
  factory step [--branch <name>]                 returns the step to do now
  factory done [--branch <name>] [--pr <url>…]   closes the step, runs scripts and reviews
  factory wait [--branch <name>]                 waits for the developer's answer (in factory ui), then returns the next step
  factory approve [--branch <name>]              approves the human step, or continues a blocked task
  factory feedback "<text>" [--goto <step>] [--branch <name>]
                                                 passes on the developer's feedback, at any time: while a step is running, it is kept
                                                 and goes to the agent step --goto names (required then) once that step ends
  factory run [--branch <name>] [--once]         runs the steps headless, each agent step in a subagent (claude -p, codex exec, opencode run), until the developer is needed
  factory log [--branch <name>] [--lines <n>]    shows the latest subagent's log
  factory ask "<question>" [--branch <name>]     a subagent asks the developer; waits for the answer and prints it
  factory answer "<answer>" [--id <n>]           answers a subagent's pending question
  factory status                                 lists open tasks
  factory clean [<branch>…]                      lists the worktrees to clean up, or removes those of the given branches; branches and tasks stay
  factory graph [process.yaml] [--default]       draws a process: the file, the default workflow's, or the project's
  factory ui [--port <n>] [--no-open]            opens the local dashboard in the browser
             [--exit-on-stdin-close]             stops when stdin closes (for the desktop app)
  factory update [--app]                         updates the CLI, the skills and the desktop app (--app installs it)
  factory --version`;

/** Commands that start the init when no config is found. */
const NEED_CONFIG = [
	undefined,
	"start",
	"step",
	"done",
	"approve",
	"feedback",
	"wait",
	"ask",
	"answer",
	"run",
	"log",
	"workflow",
	"clean",
];

function args(argv: string[]) {
	return parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			branch: { type: "string" },
			title: { type: "string" },
			workflow: { type: "string" },
			goto: { type: "string" },
			id: { type: "string" },
			once: { type: "boolean" },
			lines: { type: "string" },
			pr: { type: "string", multiple: true },
			project: { type: "boolean" },
			skills: { type: "boolean" },
			app: { type: "boolean" },
			port: { type: "string" },
			"no-open": { type: "boolean" },
			"exit-on-stdin-close": { type: "boolean" },
			default: { type: "boolean" },
			global: { type: "boolean" },
			uninstall: { type: "boolean" },
			update: { type: "boolean" },
			"no-update": { type: "boolean" },
		},
	});
}

function needsInit(ctx: Ctx): boolean {
	if (loadConfig(ctx.cwd)) return false;
	return !listTasks(ctx.home).some((t) => isInside(ctx.cwd, t.task_dir));
}

/** Runs the init: prompt returned to the coding agent that runs the command, otherwise a new session of the first one installed. */
function runInit(ctx: Ctx, project: boolean, reason?: string): number {
	const result = init(ctx, {
		project,
		claudeDir: claudeDir(),
		insideAgent: insideAgent(),
		reason,
	});
	if (result.mode === "print") {
		process.stdout.write(result.output);
		return 0;
	}
	const { command, binVar } = openingCommand(result.output);
	try {
		const proc = Bun.spawnSync(command, {
			cwd: ctx.cwd,
			stdio: ["inherit", "inherit", "inherit"],
		});
		return proc.exitCode ?? 1;
	} catch (e) {
		throw new Error(
			`cannot start the coding agent ${command[0]} (${binVar} names another one): ${(e as Error).message}`,
		);
	}
}

const WORKFLOW_USAGE = "factory workflow <name, folder or git URL>";

/** In a terminal, asks the developer; a coding agent asks them itself. */
const ask: Ask | undefined =
	process.stdin.isTTY && process.stdout.isTTY && !insideAgent()
		? (question) => prompt(question)
		: undefined;

/** Commands that write factory's state, use the network or start other agents. */
const NEED_ACCESS = [
	"--init",
	"start",
	"workflow",
	"done",
	"run",
	"approve",
	"feedback",
	"answer",
	"clean",
	"update",
	"ui",
];

/** Commands that print no update notice. */
const NO_NOTICE = ["--version", "-v", "update", "ui", "signal", "ask"];

/** Prints the update notice, if any, as the first line of the output. */
function printUpdateNotice(home: string): void {
	try {
		const source = latestSource();
		const notice = updateNotice({
			current: pkg.version,
			latest: source ? latestVersion(home, source) : null,
			skills: outdatedSkills(claudeDir()),
			app: installedApp(home)?.version ?? null,
		});
		if (notice) process.stdout.write(`${notice}\n\n`);
	} catch {
		// an update check never blocks a command
	}
}

/** Starts `factory ui`; the server keeps the process alive. */
function runUi(home: string, rest: string[]): null {
	const { values } = args(rest);
	const raw = values.port ?? "4317";
	const port = Number(raw);
	if (!/^\d+$/.test(raw) || port > 65535)
		throw new Error(`invalid port: "${raw}" (a number from 0 to 65535)`);
	const server = startUi(
		{
			home,
			version: pkg.version,
			claudeDir: claudeDir(),
			latest: latestSource(),
			apps: installedApps(),
			open: (app, folder) => openSession(app, folder, home),
		},
		port,
	);
	const url = `http://127.0.0.1:${server.port}`;
	process.stdout.write(
		render(
			{ type: "ui", url },
			`# factory ui\n\nDashboard served on ${url}, on this machine only. Ctrl+C stops it.`,
		),
	);
	if (values["exit-on-stdin-close"]) {
		// The desktop app holds our stdin: when it quits or crashes, the pipe closes and the server stops.
		process.stdin.on("end", () => process.exit(0));
		process.stdin.resume();
	}
	if (!values["no-open"]) {
		const opener = process.platform === "darwin" ? "open" : "xdg-open";
		try {
			Bun.spawn([opener, url], { stdio: ["ignore", "ignore", "ignore"] });
		} catch {
			// no browser to open: the address is printed
		}
	}
	return null;
}

/** Exit code, or null when the command keeps running (factory ui). */
export async function main(argv: string[]): Promise<number | null> {
	const [command, ...rest] = argv;
	const ctx: Ctx = { cwd: process.cwd(), home: factoryHome() };
	if (!NO_NOTICE.includes(command ?? "")) printUpdateNotice(ctx.home);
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
		if (NEED_ACCESS.includes(command ?? "") && inCodexSandbox())
			throw new Error(
				`factory ${command} cannot work in Codex's sandbox: it writes in ${ctx.home} and may start other coding agents. Run the same command again outside the sandbox, with the developer's approval.`,
			);
		if (command === "ask" && insideAgent() && !process.env.FACTORY_HEADLESS)
			throw new Error(
				"factory ask is for the subagents of `factory run`: start `factory run`, and its subagent asks the question itself. To ask the developer something of your own, ask them here.",
			);
		if (command === "--init")
			return runInit(ctx, args(rest).values.project ?? false);
		// Uninstalling a workflow needs no project.
		const uninstalling = command === "workflow" && rest.includes("--uninstall");
		if (NEED_CONFIG.includes(command) && !uninstalling && needsInit(ctx)) {
			return runInit(ctx, false, "no factory config found");
		}
		switch (command) {
			case undefined:
				console.log(USAGE);
				return 0;
			case "add-workflow":
				throw new Error(`add-workflow is now ${WORKFLOW_USAGE}`);
			case "workflow": {
				const { values, positionals } = args(rest);
				const [value, ...request] = positionals;
				if (!value) throw new Error(`give the workflow: ${WORKFLOW_USAGE}`);
				if (values.uninstall) {
					const clash = [
						values.default && "--default",
						values.global && "--global",
						(values.update || values["no-update"]) &&
							(values.update ? "--update" : "--no-update"),
						request.length > 0 && "a request",
						values.branch && "--branch",
						values.title && "--title",
					].find(Boolean);
					if (clash)
						throw new Error(
							`--uninstall does not go with ${clash}: run factory workflow <name> --uninstall alone`,
						);
					return print(uninstall(ctx, value));
				}
				if (values.update && values["no-update"])
					throw new Error("--update and --no-update do not go together");
				const update = values["no-update"] ? false : values.update;
				if (request.length === 0 && !values.branch && !values.title)
					return print(
						workflow(ctx, value, {
							makeDefault: values.default ?? false,
							makeGlobal: values.global ?? false,
							ask,
							update,
						}),
					);
				for (const flag of ["default", "global"] as const)
					if (values[flag])
						throw new Error(
							`--${flag} does not go with a request: run ${WORKFLOW_USAGE} --${flag} first`,
						);
				return print(
					start(ctx, request.join(" "), values.branch, values.title, value, {
						ask,
						update,
						prState: ghPrState(process.env),
					}),
				);
			}
			case "update":
				return print(
					update(
						realUpdateDeps(
							pkg.version,
							claudeDir(),
							latestSource() ?? (() => null),
							ctx.home,
						),
						{
							skillsOnly: args(rest).values.skills ?? false,
							app: args(rest).values.app ?? false,
						},
					),
				);
			case "signal": {
				// Called by the Claude Code hooks: silent, never fails.
				let input = "";
				try {
					input = readFileSync(0, "utf8");
				} catch {
					input = "";
				}
				signal(ctx.home, rest[0] ?? "", input);
				return 0;
			}
			case "ui":
				return runUi(ctx.home, rest);
			case "status":
				return print(status(loadConfig(ctx.cwd), ctx.home));
			case "graph": {
				const { values, positionals } = args(rest);
				return print(
					graph(ctx, positionals[0], {
						defaultWorkflow: values.default ?? false,
					}),
				);
			}
			case "start": {
				const { values, positionals } = args(rest);
				if (values.workflow !== undefined)
					throw new Error(
						`start --workflow is now ${WORKFLOW_USAGE} "<request>" --branch <name> --title "<title>"`,
					);
				return print(
					start(
						ctx,
						positionals.join(" "),
						values.branch,
						values.title,
						undefined,
						{ ask, prState: ghPrState(process.env) },
					),
				);
			}
			case "clean": {
				// AC-9b: git refuses branch names starting with `-`, so any is an option.
				const option = rest.find((a) => a.startsWith("-"));
				if (option)
					throw new Error(
						`factory clean takes no option ${option.split("=")[0]}: name the branches as arguments, e.g. factory clean feat/x`,
					);
				const r = clean(ctx, rest, {
					prState: ghPrState(process.env),
				});
				process.stdout.write(r.text);
				return r.code;
			}
			case "step":
				return print(step(ctx, args(rest).values.branch));
			case "done": {
				const { values } = args(rest);
				return print(done(ctx, values.branch, values.pr ?? []));
			}
			case "wait":
				return print(wait(ctx, args(rest).values.branch));
			case "approve":
				return print(approve(ctx, args(rest).values.branch));
			case "run": {
				const { values } = args(rest);
				return print(
					await run(ctx, values.branch, { once: values.once ?? false }),
				);
			}
			case "log": {
				const { values } = args(rest);
				const lines = Number(values.lines ?? "40");
				if (!Number.isInteger(lines) || lines < 1)
					throw new Error(
						`invalid --lines: "${values.lines}" (a positive number)`,
					);
				return print(log(ctx, values.branch, lines));
			}
			case "ask": {
				const { values, positionals } = args(rest);
				return print(askDeveloper(ctx, positionals.join(" "), values.branch));
			}
			case "answer": {
				const { values, positionals } = args(rest);
				const id = values.id === undefined ? undefined : Number(values.id);
				if (id !== undefined && !Number.isInteger(id))
					throw new Error(`invalid question id: "${values.id}" (a number)`);
				return print(answer(ctx, positionals.join(" "), id, values.branch));
			}
			case "feedback": {
				const { values, positionals } = args(rest);
				return print(
					feedback(ctx, positionals.join(" "), values.goto, values.branch),
				);
			}
		}
		console.error(`unknown command: ${command}\n\n${USAGE}`);
		return 2;
	} catch (e) {
		console.error(`factory: ${(e as Error).message}`);
		return 1;
	}
}

if (import.meta.main) {
	const code = await main(Bun.argv.slice(2));
	if (code !== null) process.exit(code);
}
