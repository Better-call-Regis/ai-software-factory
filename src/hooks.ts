import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface HookGroup {
	matcher?: string;
	hooks: { type: "command"; command: string; timeout?: number }[];
}

const command = (cmd: string) => ({
	type: "command" as const,
	command: cmd,
	timeout: 5,
});

/**
 * Claude Code hooks that tell factory when Claude waits for the developer
 * (a question, a permission, the end of its turn) and when the developer answers.
 * `factory signal` does nothing outside a factory task.
 */
export const HOOKS: Record<string, HookGroup> = {
	PreToolUse: {
		matcher: "AskUserQuestion",
		hooks: [command("factory signal question")],
	},
	PostToolUse: {
		matcher: "AskUserQuestion",
		hooks: [command("factory signal clear")],
	},
	Notification: { hooks: [command("factory signal notification")] },
	Stop: { hooks: [command("factory signal stop")] },
	UserPromptSubmit: { hooks: [command("factory signal clear")] },
};

type Settings = { hooks?: Record<string, HookGroup[]> } & Record<
	string,
	unknown
>;

function read(claude: string): Settings | null {
	const file = join(claude, "settings.json");
	if (!existsSync(file)) return {};
	try {
		const data = JSON.parse(readFileSync(file, "utf8"));
		return typeof data === "object" && data !== null && !Array.isArray(data)
			? data
			: null;
	} catch {
		return null;
	}
}

function has(settings: Settings, event: string, group: HookGroup): boolean {
	const wanted = group.hooks[0]?.command;
	return (settings.hooks?.[event] ?? []).some(
		(g) =>
			(g.matcher ?? "") === (group.matcher ?? "") &&
			g.hooks?.some((h) => h.command === wanted),
	);
}

export function hooksInstalled(claude: string): boolean {
	const settings = read(claude);
	return (
		settings !== null &&
		Object.entries(HOOKS).every(([event, group]) => has(settings, event, group))
	);
}

/**
 * Adds factory's hooks to `<claude>/settings.json`, keeping everything else.
 * "skipped" when the file cannot be read as JSON: it is left untouched.
 */
export function installHooks(
	claude: string,
): "installed" | "updated" | "up to date" | "skipped" {
	const settings = read(claude);
	if (settings === null) return "skipped";
	const missing = Object.entries(HOOKS).filter(
		([event, group]) => !has(settings, event, group),
	);
	if (missing.length === 0) return "up to date";
	const hadAny = missing.length < Object.keys(HOOKS).length;
	const hooks = { ...(settings.hooks ?? {}) };
	for (const [event, group] of missing) {
		hooks[event] = [...(hooks[event] ?? []), group];
	}
	mkdirSync(claude, { recursive: true });
	writeFileSync(
		join(claude, "settings.json"),
		`${JSON.stringify({ ...settings, hooks }, null, 2)}\n`,
	);
	return hadAny || Object.keys(settings).length > 0 ? "updated" : "installed";
}
