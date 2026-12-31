// The machine config, `<FACTORY_HOME>/config.yaml`: the machine's default workflow.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError } from "./config";

/** What the machine config holds; `workflow` is null when it is not set. */
export interface MachineConfig {
	file: string;
	workflow: string | null;
}

const KEYS = ["workflow"];

/** Path of the machine config. */
export function machineConfigFile(home: string): string {
	return join(home, "config.yaml");
}

/** Reads the machine config; a missing file means nothing set. Throws ConfigError naming the file. */
export function readMachineConfig(home: string): MachineConfig {
	const file = machineConfigFile(home);
	if (!existsSync(file)) return { file, workflow: null };
	return parseMachineConfig(file, readFileSync(file, "utf8"));
}

function parseMachineConfig(file: string, text: string): MachineConfig {
	const fail = (message: string): never => {
		throw new ConfigError(`${file}: ${message}`);
	};
	let raw: unknown;
	try {
		raw = Bun.YAML.parse(text) ?? {};
	} catch (e) {
		return fail(`invalid YAML (${(e as Error).message})`);
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw))
		return fail("the machine config must be a YAML object");
	const data = raw as Record<string, unknown>;
	for (const key of Object.keys(data)) {
		if (!KEYS.includes(key))
			fail(`unknown key: ${key}. Allowed keys: ${KEYS.join(", ")}`);
	}
	const workflow = data.workflow ?? null;
	if (workflow !== null && (typeof workflow !== "string" || workflow === ""))
		fail("workflow must be a string");
	return { file, workflow: workflow as string | null };
}

/** Sets the machine's default workflow, or clears it with null. */
export function setMachineWorkflow(home: string, value: string | null): void {
	const file = machineConfigFile(home);
	const text = existsSync(file) ? readFileSync(file, "utf8") : "";
	parseMachineConfig(file, text);
	const current = /^workflow:.*(\r?\n|$)/m;
	let next: string;
	if (value === null) next = text.replace(current, "");
	else {
		const line = `workflow: ${value}\n`;
		next = current.test(text) ? text.replace(current, line) : line + text;
	}
	try {
		mkdirSync(home, { recursive: true });
		writeFileSync(file, next);
	} catch (e) {
		throw new ConfigError(`${file}: cannot write (${(e as Error).message})`);
	}
}
