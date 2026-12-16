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

/** Lit un fichier d'agent : en-tête YAML (name, role, …) puis le prompt en Markdown. */
export function readAgent(file: string): Agent {
	const text = readFileSync(file, "utf8");
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	if (!match) throw new AgentError(`${file} : en-tête YAML manquant`);
	let meta: Record<string, unknown>;
	try {
		meta = (Bun.YAML.parse(match[1] as string) ?? {}) as Record<
			string,
			unknown
		>;
	} catch (e) {
		throw new AgentError(
			`${file} : en-tête YAML invalide (${(e as Error).message})`,
		);
	}
	for (const key of ["name", "role"]) {
		if (typeof meta[key] !== "string") {
			throw new AgentError(`${file} : ${key} est obligatoire dans l'en-tête`);
		}
	}
	return {
		name: meta.name as string,
		role: meta.role as string,
		meta,
		prompt: (match[2] as string).trim(),
	};
}
