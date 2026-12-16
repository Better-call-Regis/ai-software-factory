import { readFileSync } from "node:fs";

export interface Agent {
	name: string;
	role: string;
	meta: Record<string, unknown>;
	prompt: string;
}

export class AgentError extends Error {
	override name = "AgentError";
}

/** Reads an agent file: YAML header (name, role, …), then the Markdown prompt. */
export function readAgent(file: string): Agent {
	const text = readFileSync(file, "utf8");
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	if (!match) throw new AgentError(`${file}: missing YAML header`);
	let meta: Record<string, unknown>;
	try {
		meta = (Bun.YAML.parse(match[1] as string) ?? {}) as Record<
			string,
			unknown
		>;
	} catch (e) {
		throw new AgentError(
			`${file}: invalid YAML header (${(e as Error).message})`,
		);
	}
	for (const key of ["name", "role"]) {
		if (typeof meta[key] !== "string") {
			throw new AgentError(`${file}: ${key} is required in the header`);
		}
	}
	return {
		name: meta.name as string,
		role: meta.role as string,
		meta,
		prompt: (match[2] as string).trim(),
	};
}
