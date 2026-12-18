#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import pkg from "../package.json";
import { addWorkflow } from "./commands/add-workflow";
import { approve } from "./commands/approve";
import { done } from "./commands/done";
import { feedback } from "./commands/feedback";
import { graph } from "./commands/graph";
import { init } from "./commands/init";
import { signal } from "./commands/signal";
import { start } from "./commands/start";
import { status } from "./commands/status";
import { step } from "./commands/step";
import { realUpdateDeps, update } from "./commands/update";
import { wait } from "./commands/wait";
import { loadConfig } from "./config";
import { installedApp } from "./desktop-app";
import { render } from "./output";
import { claudeDir } from "./skill";
import { factoryHome, listTasks } from "./state";
import { type Ctx, isInside } from "./task";
import { startUi } from "./ui/server";
import {
	latestSource,
	latestVersion,
	outdatedSkills,
	updateNotice,
} from "./update";

const USAGE = `Usage:
  factory --init [--project]                     sets up the project (runs by itself when no config is found)
  factory add-workflow <folder|git URL>          adds a workflow and selects it for the project
  factory start "<request>" --branch <name> --title "<title>" [--workflow <name>]
                                                 creates a task and its worktrees (--workflow: an installed workflow instead of the project's)
  factory step [--branch <name>]                 returns the step to do now
  factory done [--branch <name>] [--pr <url>…]   closes the step, runs scripts and reviews
  factory wait [--branch <name>]                 waits for the developer's answer (in factory ui), then returns the next step
  factory approve [--branch <name>]              approves the human step, or continues a blocked task
  factory feedback "<text>" [--goto <step>]      passes on the developer's feedback
  factory status                                 lists open tasks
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
	"add-workflow",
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
			pr: { type: "string", multiple: true },
			project: { type: "boolean" },
			skills: { type: "boolean" },
			app: { type: "boolean" },
			port: { type: "string" },
			"no-open": { type: "boolean" },
			"exit-on-stdin-close": { type: "boolean" },
			default: { type: "boolean" },
		},
	});
}

function needsInit(ctx: Ctx): boolean {
	if (loadConfig(ctx.cwd)) return false;
	return !listTasks(ctx.home).some((t) => isInside(ctx.cwd, t.task_dir));
}

/** Runs the init: prompt returned to the agent inside Claude Code, otherwise a new Claude Code session. */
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
			`cannot start Claude Code (${bin}): ${(e as Error).message}`,
		);
	}
}

/** Commands that print no update notice. */
const NO_NOTICE = ["--version", "-v", "update", "ui", "signal"];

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
export function main(argv: string[]): number | null {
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
		if (command === "--init")
			return runInit(ctx, args(rest).values.project ?? false);
		if (NEED_CONFIG.includes(command) && needsInit(ctx)) {
			return runInit(ctx, false, "no factory config found");
		}
		switch (command) {
			case undefined:
				console.log(USAGE);
				return 0;
			case "add-workflow": {
				const [source] = args(rest).positionals;
				if (!source)
					throw new Error(
						"give the workflow: factory add-workflow <folder or git URL>",
					);
				return print(addWorkflow(ctx, source));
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
				return print(
					start(
						ctx,
						positionals.join(" "),
						values.branch,
						values.title,
						values.workflow,
					),
				);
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
	const code = main(Bun.argv.slice(2));
	if (code !== null) process.exit(code);
}
