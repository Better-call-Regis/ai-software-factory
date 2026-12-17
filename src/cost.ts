import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Task } from "./state";

/**
 * Anthropic API list prices in $ per million tokens, from the pricing page
 * (November 2026). Cache writes cost 1.25x input for 5 minutes, 2x for 1 hour.
 * On a Claude subscription nothing is billed per token: the cost is then what
 * the same work would cost on the API.
 */
const PRICES: Record<string, { input: number; output: number; read: number }> =
	{
		"claude-fable-5-2": { input: 8, output: 40, read: 0.2 },
		"claude-mythos-5-2": { input: 8, output: 40, read: 0.2 },
		"claude-fable-5-1": { input: 10, output: 50, read: 0.25 },
		"claude-mythos-5-1": { input: 10, output: 50, read: 0.25 },
		"claude-fable-5": { input: 10, output: 50, read: 1 },
		"claude-opus-5-5": { input: 4, output: 20, read: 0.2 },
		"claude-opus-5": { input: 5, output: 25, read: 0.5 },
		"claude-opus-4-8": { input: 5, output: 25, read: 0.5 },
		"claude-opus-4-7": { input: 5, output: 25, read: 0.5 },
		"claude-opus-4-6": { input: 5, output: 25, read: 0.5 },
		"claude-sonnet-5-5": { input: 2, output: 10, read: 0.1 },
		"claude-sonnet-5": { input: 2, output: 10, read: 0.2 },
		"claude-sonnet-4-6": { input: 3, output: 15, read: 0.3 },
		"claude-haiku-5-5": { input: 0.1, output: 0.5, read: 0.01 },
		"claude-haiku-4-5": { input: 1, output: 5, read: 0.1 },
	};

export interface Usage {
	input_tokens?: number;
	output_tokens?: number;
	cache_read_input_tokens?: number;
	cache_creation_input_tokens?: number;
	cache_creation?: {
		ephemeral_5m_input_tokens?: number;
		ephemeral_1h_input_tokens?: number;
	};
	speed?: string;
}

export interface Tokens {
	input: number;
	output: number;
	cache_read: number;
	cache_write: number;
}

export interface StepCost {
	step: string;
	cost: number;
	tokens: Tokens;
}

export interface TaskCost {
	/** In US dollars, at API list prices. */
	total: number;
	/** In the order the steps first ran. */
	steps: StepCost[];
	/** Responses from a model with no known price, left out of the total. */
	unpriced: number;
	/** Claude Code sessions that worked on the task. */
	sessions: number;
}

const n = (v: number | undefined) => (typeof v === "number" ? v : 0);

function writes(u: Usage) {
	const m5 = n(u.cache_creation?.ephemeral_5m_input_tokens);
	const h1 = n(u.cache_creation?.ephemeral_1h_input_tokens);
	// Older transcripts only have the total, written for 5 minutes.
	const rest = Math.max(0, n(u.cache_creation_input_tokens) - m5 - h1);
	return { m5: m5 + rest, h1 };
}

/** Cost of one response in dollars, or null for a model with no known price. */
export function messageCost(model: string, u: Usage): number | null {
	// Older model ids carry a date: claude-haiku-4-5-20251001.
	const price = PRICES[model.replace(/-\d{8}$/, "")];
	if (!price) return null;
	const w = writes(u);
	const dollars =
		(n(u.input_tokens) * price.input +
			n(u.output_tokens) * price.output +
			n(u.cache_read_input_tokens) * price.read +
			w.m5 * price.input * 1.25 +
			w.h1 * price.input * 2) /
		1_000_000;
	return u.speed === "fast" ? dollars * 2 : dollars;
}

/** Folder where Claude Code keeps the transcripts of sessions started in `path`. */
export function projectDir(claude: string, path: string): string {
	return join(claude, "projects", path.replace(/[^a-zA-Z0-9]/g, "-"));
}

interface Entry {
	at: string;
	model: string;
	usage: Usage;
}

interface Session {
	text: string;
	entries: Map<string, Entry>;
}

const cache = new Map<string, { key: string; session: Session }>();

/** Reads a transcript once per change; the dashboard asks again every few seconds. */
function readSession(file: string): Session {
	const stat = statSync(file);
	const key = `${stat.mtimeMs}:${stat.size}`;
	const hit = cache.get(file);
	if (hit && hit.key === key) return hit.session;
	const text = readFileSync(file, "utf8");
	const entries = new Map<string, Entry>();
	for (const raw of text.split("\n")) {
		if (!raw.includes('"usage"')) continue;
		try {
			const d = JSON.parse(raw);
			const m = d.message;
			if (
				d.type !== "assistant" ||
				!m?.usage ||
				typeof d.timestamp !== "string"
			)
				continue;
			const id = `${m.id ?? ""}:${d.requestId ?? ""}`;
			// A response is written once per content block: keep its last usage.
			entries.set(id, {
				at: d.timestamp,
				model: m.model ?? "",
				usage: m.usage,
			});
		} catch {
			// a line being written, or not JSON
		}
	}
	const session = { text, entries };
	cache.set(file, { key, session });
	return session;
}

const jsonl = (dir: string) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((f) => f.endsWith(".jsonl"))
				.map((f) => join(dir, f))
		: [];

/**
 * API cost of a task, from the Claude Code transcripts of the sessions that
 * worked on it (those that name its branch, with their subagents), split by
 * step from the task's history.
 */
export function taskCost(claude: string, task: Task): TaskCost {
	const folders = new Set(
		[
			task.project_root,
			task.task_dir,
			...task.worktrees.map((w) => w.path),
		].map((p) => projectDir(claude, p)),
	);
	const entries: Entry[] = [];
	let sessions = 0;
	for (const dir of folders) {
		for (const file of jsonl(dir)) {
			const main = readSession(file);
			if (!main.text.includes(task.branch)) continue;
			sessions++;
			entries.push(...main.entries.values());
			const subagents = join(file.slice(0, -".jsonl".length), "subagents");
			for (const sub of jsonl(subagents))
				entries.push(...readSession(sub).entries.values());
		}
	}

	// Step windows: each history entry closes the step it names.
	const windows: { from: string; to: string; step: string }[] = [];
	let from = task.created_at;
	for (const h of task.history) {
		windows.push({ from, to: h.at, step: h.step });
		from = h.at;
	}
	if (task.progress.status !== "done")
		windows.push({ from, to: "9999", step: task.progress.step });

	const steps = new Map<string, StepCost>();
	let unpriced = 0;
	for (const e of entries) {
		const w = windows.find((x) => e.at > x.from && e.at <= x.to);
		if (!w) continue;
		const cost = messageCost(e.model, e.usage);
		if (cost === null) {
			unpriced++;
			continue;
		}
		const s = steps.get(w.step) ?? {
			step: w.step,
			cost: 0,
			tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
		};
		const wr = writes(e.usage);
		s.cost += cost;
		s.tokens.input += n(e.usage.input_tokens);
		s.tokens.output += n(e.usage.output_tokens);
		s.tokens.cache_read += n(e.usage.cache_read_input_tokens);
		s.tokens.cache_write += wr.m5 + wr.h1;
		steps.set(w.step, s);
	}
	const order = [...new Set(windows.map((w) => w.step))];
	const list = order.flatMap((id) => {
		const s = steps.get(id);
		return s ? [s] : [];
	});
	return {
		total: list.reduce((t, s) => t + s.cost, 0),
		steps: list,
		unpriced,
		sessions,
	};
}
