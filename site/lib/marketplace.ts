import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { processGraph } from "../../src/graph";
import { TOPIC, workflowTitle } from "../../src/marketplace";
import { type Process, parseProcess } from "../../src/process";

/** One workflow of the marketplace. Every text comes from its repo: escape it. */
export interface WorkflowEntry {
	title: string;
	/** owner/name */
	repo: string;
	url: string;
	description: string;
	stars: number;
	/** Last push, ISO date. */
	updated: string;
	steps: number;
	graph: string;
	/** Step types, one per step, to color the graph. */
	types: Process["steps"][number]["type"][];
	files: string[];
	readme: string;
	/** The command that gets it; null for the default workflow, built in. */
	command: string | null;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const API = "https://api.github.com";
const FILES = ["process.yaml", "reviews.yaml", "agents"];

/** The first paragraph of a README, as plain text, at most 300 characters. */
export function readmeExcerpt(markdown: string): string {
	const lines: string[] = [];
	let fence = false;
	for (const raw of markdown.split("\n")) {
		const line = raw.trim();
		if (line.startsWith("```")) {
			fence = !fence;
			if (lines.length) break;
			continue;
		}
		if (fence) continue;
		const skip =
			!line ||
			line.startsWith("#") ||
			line.startsWith("![") ||
			line.startsWith("[![") ||
			line.startsWith("<") ||
			line.startsWith("|");
		if (skip) {
			if (lines.length) break;
			continue;
		}
		lines.push(line);
	}
	const text = lines
		.join(" ")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_`]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return text.length > 300 ? `${text.slice(0, 299).trimEnd()}…` : text;
}

function entryFrom(
	process: Process,
	fields: Omit<WorkflowEntry, "steps" | "graph" | "types">,
): WorkflowEntry {
	return {
		...fields,
		steps: process.steps.length,
		graph: processGraph(process),
		types: process.steps.map((s) => s.type),
	};
}

/** The workflow factory ships with, read from the repo. */
export function defaultEntry(dir: string): WorkflowEntry {
	const file = join(dir, "process.yaml");
	const agents = existsSync(join(dir, "agents"))
		? readdirSync(join(dir, "agents")).filter((f) => f.endsWith(".md")).length
		: 0;
	return entryFrom(parseProcess(readFileSync(file, "utf8"), file), {
		title: "default",
		repo: "Better-call-Regis/ai-software-factory",
		url: "https://github.com/Better-call-Regis/ai-software-factory/tree/main/workflows/default",
		description:
			"The workflow factory ships with: spec and plan you approve, tests first, your checks and /code-review, a test by hand, one PR per repo.",
		stars: 0,
		updated: "",
		files: [
			"process.yaml",
			"reviews.yaml",
			...(agents ? [`agents/ (${agents})`] : []),
		],
		readme:
			"Projects without a workflow of their own use it. Copy its folder to start yours.",
		command: null,
	});
}

interface SearchItem {
	full_name: string;
	name: string;
	html_url: string;
	clone_url: string;
	description: string | null;
	stargazers_count: number;
	pushed_at: string;
	archived: boolean;
}

/**
 * Lists the public GitHub repos with the marketplace topic whose process.yaml
 * factory reads. A repo that does not qualify is skipped, with the reason.
 */
export async function findWorkflows(
	fetcher: Fetcher,
	token?: string,
): Promise<{
	entries: WorkflowEntry[];
	skipped: { repo: string; reason: string }[];
}> {
	const headers: Record<string, string> = {
		accept: "application/vnd.github+json",
		"x-github-api-version": "2022-11-28",
		"user-agent": "factory-site",
	};
	if (token) headers.authorization = `Bearer ${token}`;
	const raw = { ...headers, accept: "application/vnd.github.raw+json" };

	const items: SearchItem[] = [];
	for (let page = 1; page <= 10; page++) {
		const url = new URL(`${API}/search/repositories`);
		url.searchParams.set("q", `topic:${TOPIC}`);
		url.searchParams.set("sort", "stars");
		url.searchParams.set("per_page", "100");
		url.searchParams.set("page", String(page));
		const res = await fetcher(url.toString(), { headers });
		if (!res.ok) {
			throw new Error(
				`GitHub search failed: ${res.status} ${await res.text()}`,
			);
		}
		const found = ((await res.json()) as { items: SearchItem[] }).items;
		items.push(...found);
		if (found.length < 100) break;
	}

	const titles = items
		.filter((i) => !i.archived)
		.map((i) => workflowTitle(i.name).toLowerCase());
	// The name is enough unless another repo, or the built-in workflow, has it too.
	const unique = (item: SearchItem) => {
		const title = workflowTitle(item.name).toLowerCase();
		return title !== "default" && titles.filter((t) => t === title).length < 2;
	};
	const entries: WorkflowEntry[] = [];
	const skipped: { repo: string; reason: string }[] = [];
	for (const item of items) {
		const repo = item.full_name;
		if (item.archived) {
			skipped.push({ repo, reason: "archived" });
			continue;
		}
		const base = `${API}/repos/${repo}`;
		const proc = await fetcher(`${base}/contents/process.yaml`, {
			headers: raw,
		});
		if (!proc.ok) {
			skipped.push({ repo, reason: "no process.yaml at the root" });
			continue;
		}
		let process: Process;
		try {
			process = parseProcess(await proc.text(), `${repo}/process.yaml`);
		} catch (e) {
			skipped.push({ repo, reason: (e as Error).message });
			continue;
		}
		const readme = await fetcher(`${base}/readme`, { headers: raw });
		const excerpt = readme.ok ? readmeExcerpt(await readme.text()) : "";
		const list = await fetcher(`${base}/contents/`, { headers });
		const names = list.ok
			? ((await list.json()) as { name: string; type: string }[])
			: [];
		const files = FILES.filter((f) => names.some((n) => n.name === f)).map(
			(f) => (f === "agents" ? "agents/" : f),
		);
		entries.push(
			entryFrom(process, {
				title: workflowTitle(item.name),
				repo,
				url: item.html_url,
				description: item.description ?? "",
				stars: item.stargazers_count,
				updated: item.pushed_at,
				files,
				readme: excerpt || item.description || "",
				command: `factory workflow ${unique(item) ? workflowTitle(item.name) : item.clone_url}`,
			}),
		);
	}
	return { entries, skipped };
}
