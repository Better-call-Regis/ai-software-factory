import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CODING_AGENTS } from "../coding-agents";

type Env = Record<string, string | undefined>;

/** A coding agent the home page can open on a new session. */
export interface AgentApp {
	id: string;
	/** The coding agent, as in the config: claude-code, codex or opencode. */
	agent: string;
	name: string;
	/** Runs in a terminal. */
	cli: boolean;
	/** What starts a task in it. */
	command: string;
	/** Whether the command is already typed when it opens. */
	typed: boolean;
}

interface Link {
	/** Scheme registered with the system. */
	scheme: string;
	/** Its names in macOS's application folders. */
	bundles: string[];
	/** The bundle must declare the scheme: other apps have the same name. */
	declared?: boolean;
	url: string;
	/** Parameters that carry the project's folder and the text to type. */
	folder: string;
	prompt: string;
}

interface Launcher extends Omit<AgentApp, "typed"> {
	link?: Link;
}

/** The desktop apps open by link, with the command typed; so does Claude Code. */
const LAUNCHERS: Launcher[] = [
	{
		id: "claude-desktop",
		agent: "claude-code",
		name: "Claude desktop",
		cli: false,
		command: "/factory",
		link: {
			scheme: "claude",
			bundles: ["Claude.app"],
			// `folder` is not in Claude's docs, which only describe this link for SSH hosts
			url: "claude://code/new",
			folder: "folder",
			prompt: "q",
		},
	},
	{
		id: "claude-code",
		agent: "claude-code",
		name: "Claude Code",
		cli: true,
		command: "/factory",
		// https://code.claude.com/docs/en/deep-links
		link: {
			scheme: "claude-cli",
			// Claude Code installs it the first time it is used
			bundles: ["Claude Code URL Handler.app"],
			url: "claude-cli://open",
			folder: "cwd",
			prompt: "q",
		},
	},
	{
		id: "codex-desktop",
		agent: "codex",
		name: "Codex app",
		cli: false,
		command: "$factory",
		// https://learn.chatgpt.com/docs/reference/commands
		link: {
			scheme: "codex",
			bundles: ["Codex.app", "ChatGPT.app"],
			declared: true,
			url: "codex://new",
			folder: "path",
			prompt: "prompt",
		},
	},
	{
		id: "codex",
		agent: "codex",
		name: "Codex",
		cli: true,
		command: "$factory",
	},
	{
		id: "opencode-desktop",
		agent: "opencode",
		name: "OpenCode app",
		cli: false,
		command: "/factory",
		// Read in OpenCode's source (opencode-runtime/src/machines/deep_link.rs), not in its docs
		link: {
			scheme: "opencode",
			bundles: ["OpenCode.app"],
			url: "opencode://new-session",
			folder: "directory",
			prompt: "prompt",
		},
	},
	{
		id: "opencode",
		agent: "opencode",
		name: "OpenCode",
		cli: true,
		command: "/factory",
	},
];

/** The Linux app that opens a scheme's links; empty when there is none. */
const xdgHandler = (scheme: string): string =>
	Bun.spawnSync([
		"xdg-mime",
		"query",
		"default",
		`x-scheme-handler/${scheme}`,
	]).stdout.toString();

export interface Machine {
	platform?: string;
	/** macOS's application folders. */
	folders?: string[];
	/** Where the CLIs are. */
	bins?: string[];
	env?: Env;
	handler?: (scheme: string) => string;
	open?: (command: string[]) => Promise<void>;
}

/** The desktop app gets the system's short PATH: also look where the installers put the CLIs. */
const binFolders = (env: Env): string[] => [
	...(env.PATH ?? "").split(":").filter(Boolean),
	"/opt/homebrew/bin",
	"/usr/local/bin",
	...[".local/bin", ".opencode/bin", ".bun/bin", ".npm-global/bin"].map((d) =>
		join(homedir(), d),
	),
];

/** Path of a coding agent's CLI, or null when it is not installed. */
function cliPath(agent: string, on: Machine): string | null {
	const env = on.env ?? process.env;
	const bin = CODING_AGENTS[agent]?.bin(env);
	if (!bin) return null;
	return Bun.which(bin, { PATH: (on.bins ?? binFolders(env)).join(":") });
}

/** Command that opens a script in a terminal, or null when none is known. */
function terminal(script: string, on: Machine): string[] | null {
	if ((on.platform ?? process.platform) === "darwin") return ["open", script];
	const env = on.env ?? process.env;
	const app =
		env.TERMINAL ||
		Bun.which("x-terminal-emulator", {
			PATH: (on.bins ?? binFolders(env)).join(":"),
		});
	return app ? [app, "-e", script] : null;
}

/** Whether a bundle declares a link scheme, in an XML or a binary Info.plist. */
function declares(bundle: string, scheme: string): boolean {
	const plist = readFileSync(join(bundle, "Contents/Info.plist"), "latin1");
	// a binary plist writes a short string after a byte that holds its length
	const binary = String.fromCharCode(0x50 + scheme.length) + scheme;
	return plist.includes(`<string>${scheme}</string>`) || plist.includes(binary);
}

function linkWorks(link: Link, on: Machine): boolean {
	try {
		if ((on.platform ?? process.platform) !== "darwin")
			return (on.handler ?? xdgHandler)(link.scheme).trim() !== "";
		const folders = on.folders ?? [
			"/Applications",
			join(homedir(), "Applications"),
		];
		return folders
			.flatMap((dir) => link.bundles.map((b) => join(dir, b)))
			.some(
				(b) => existsSync(b) && (!link.declared || declares(b, link.scheme)),
			);
	} catch {
		return false; // no xdg-mime, or an app that cannot be read
	}
}

/** The coding agents installed on this machine. */
export function installedApps(on: Machine = {}): AgentApp[] {
	return LAUNCHERS.filter((l) =>
		l.link
			? linkWorks(l.link, on)
			: cliPath(l.agent, on) !== null && terminal("", on) !== null,
	).map(({ link, ...app }) => ({ ...app, typed: link !== undefined }));
}

/** Link to a new session in a folder, with the command typed and not sent; null when the agent has none. */
export function newSessionLink(id: string, folder?: string): string | null {
	const app = LAUNCHERS.find((l) => l.id === id);
	if (!app?.link) return null;
	const { url, folder: key, prompt } = app.link;
	const params = [`${prompt}=${encodeURIComponent(`${app.command} `)}`];
	if (folder) params.unshift(`${key}=${encodeURIComponent(folder)}`);
	return `${url}?${params.join("&")}`;
}

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** Starts a CLI in a folder. No prompt: Codex and OpenCode would send it at once. */
export const terminalScript = (bin: string, folder: string): string =>
	`#!/bin/sh\ncd ${quote(folder)} && exec ${quote(bin)}\n`;

/** Runs the system's opener; one still running after 3 seconds has done its job. */
export async function openLink(command: string[]): Promise<void> {
	let code: number;
	try {
		const run = Bun.spawn(command, { stdio: ["ignore", "ignore", "ignore"] });
		code = await Promise.race([run.exited, Bun.sleep(3000).then(() => 0)]);
	} catch {
		code = 1;
	}
	if (code !== 0) throw new Error(`cannot open ${command.at(-1)}`);
}

/** Opens a coding agent on a new session in a folder, the developer's home by default. */
export async function openSession(
	id: string,
	folder: string | undefined,
	home: string,
	on: Machine = {},
): Promise<void> {
	const open = on.open ?? openLink;
	const mac = (on.platform ?? process.platform) === "darwin";
	const link = newSessionLink(id, folder);
	if (link) return open([mac ? "open" : "xdg-open", link]);
	const agent = LAUNCHERS.find((l) => l.id === id)?.agent;
	const bin = agent && cliPath(agent, on);
	// macOS opens a .command file in the terminal
	const script = join(home, "open", `${id}.command`);
	const command = terminal(script, on);
	if (!bin || !command) throw new Error(`cannot open ${id}: not installed`);
	mkdirSync(join(home, "open"), { recursive: true });
	writeFileSync(script, terminalScript(bin, folder ?? homedir()));
	chmodSync(script, 0o700);
	return open(command);
}
