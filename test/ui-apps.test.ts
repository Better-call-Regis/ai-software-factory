import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	installedApps,
	newSessionLink,
	openLink,
	openSession,
	terminalScript,
} from "../src/ui/apps";
import { writeTree } from "./helpers";

const folder = () => mkdtempSync(join(tmpdir(), "factory-apps-"));
const ids = (apps: { id: string }[]) => apps.map((a) => a.id);

/** A folder with these commands in it. */
function commands(...names: string[]): string {
	const dir = folder();
	for (const name of names) {
		writeTree(dir, { [name]: "#!/bin/sh\npwd -P\n" });
		chmodSync(join(dir, name), 0o755);
	}
	return dir;
}

describe("coding agents installed here", () => {
	test("on macOS, the desktop apps and the CLIs", () => {
		const system = folder();
		const user = folder();
		const on = { platform: "darwin", folders: [system, user], env: {} };
		expect(installedApps({ ...on, bins: [] })).toEqual([]);
		writeTree(system, {
			"Claude.app/Contents/Info.plist": "",
			"ChatGPT.app/Contents/Info.plist": "<string>codex</string>",
			"OpenCode.app/Contents/Info.plist": "",
		});
		writeTree(user, { "Claude Code URL Handler.app/Contents/Info.plist": "" });
		const all = installedApps({ ...on, bins: [commands("codex", "opencode")] });
		expect(all.map((a) => [a.id, a.agent, a.cli, a.command])).toEqual([
			["claude-desktop", "claude-code", false, "/factory"],
			["claude-code", "claude-code", true, "/factory"],
			["codex-desktop", "codex", false, "$factory"],
			["codex", "codex", true, "$factory"],
			["opencode-desktop", "opencode", false, "/factory"],
			["opencode", "opencode", true, "/factory"],
		]);
	});

	test("a ChatGPT app without Codex links is not offered", () => {
		const system = folder();
		writeTree(system, {
			"ChatGPT.app/Contents/Info.plist": "<string>chatgpt</string>",
		});
		expect(
			installedApps({
				platform: "darwin",
				folders: [system],
				bins: [],
				env: {},
			}),
		).toEqual([]);
	});

	test("on Linux, the links an app registered, and the CLIs when there is a terminal", () => {
		const bins = [commands("codex")];
		const handler = (scheme: string) =>
			scheme === "opencode" ? "opencode.desktop\n" : "";
		const on = { platform: "linux", handler, bins };
		expect(ids(installedApps({ ...on, env: {} }))).toEqual([
			"opencode-desktop",
		]);
		expect(ids(installedApps({ ...on, env: { TERMINAL: "kitty" } }))).toEqual([
			"codex",
			"opencode-desktop",
		]);
		const none = installedApps({
			platform: "linux",
			bins: [],
			env: {},
			handler: () => {
				throw new Error("no xdg-mime");
			},
		});
		expect(none).toEqual([]);
	});
});

describe("open a session", () => {
	test("a link carries the project's folder and the command, typed and not sent", () => {
		const read = (id: string, dir?: string) => {
			const url = new URL(newSessionLink(id, dir) ?? "");
			return [
				`${url.protocol}//${url.host}${url.pathname}`,
				Object.fromEntries(url.searchParams),
			];
		};
		const dir = "/work/my app & co";
		expect(read("claude-desktop", dir)).toEqual([
			"claude://code/new",
			{ folder: dir, q: "/factory " },
		]);
		expect(read("claude-code", dir)).toEqual([
			"claude-cli://open",
			{ cwd: dir, q: "/factory " },
		]);
		expect(read("codex-desktop", dir)).toEqual([
			"codex://new",
			{ path: dir, prompt: "$factory " },
		]);
		expect(read("opencode-desktop", dir)).toEqual([
			"opencode://new-session",
			{ directory: dir, prompt: "/factory " },
		]);
		expect(read("claude-code")).toEqual([
			"claude-cli://open",
			{ q: "/factory " },
		]);
		// a "+" would be read as a plus sign by some apps
		expect(newSessionLink("claude-code", dir)).not.toContain("+");
		expect(newSessionLink("codex")).toBeNull();
	});

	test("the terminal script starts the CLI in the project's folder, whatever its name", () => {
		const dir = join(folder(), "it's $HOME `x`");
		writeTree(dir, { "a.txt": "" });
		const bin = join(commands("codex"), "codex");
		const run = Bun.spawnSync(["/bin/sh", "-c", terminalScript(bin, dir)]);
		expect(run.stdout.toString().trim()).toBe(realpathSync(dir));
	});

	test("a CLI opens a script in the terminal", async () => {
		const home = folder();
		const project = folder();
		const bins = [commands("codex")];
		const opened: string[][] = [];
		const open = async (command: string[]) => void opened.push(command);
		const mac = { platform: "darwin", env: {}, bins, open };
		await openSession("codex", project, home, mac);
		const script = opened[0]?.[1] ?? "";
		expect(opened[0]?.[0]).toBe("open");
		expect(script.startsWith(home)).toBe(true);
		expect(script).toEndWith("codex.command");
		expect(Bun.spawnSync([script]).stdout.toString().trim()).toBe(
			realpathSync(project),
		);
		await openSession("codex", project, home, {
			...mac,
			platform: "linux",
			env: { TERMINAL: "kitty" },
		});
		expect(opened[1]).toEqual(["kitty", "-e", script]);
		await openSession("claude-desktop", project, home, mac);
		expect(opened[2]?.[1]).toStartWith("claude://code/new?folder=");
		await expect(openSession("nope", project, home, mac)).rejects.toThrow(
			"nope",
		);
	});

	test("what cannot open is an error", async () => {
		await expect(openLink(["false", "x"])).rejects.toThrow("cannot open x");
		await expect(openLink(["no-such-opener", "x"])).rejects.toThrow(
			"cannot open x",
		);
		await openLink(["true", "x"]);
	});
});
