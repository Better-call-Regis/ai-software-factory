import type { Process, Step } from "./process";

type Dir = "up" | "down" | "left" | "right";

const LINES: Record<string, string> = {
	"up,down": "│",
	"left,right": "─",
	"up,left": "┘",
	"up,right": "└",
	"down,left": "┐",
	"down,right": "┌",
	"up,down,left": "┤",
	"up,down,right": "├",
	"up,left,right": "┴",
	"down,left,right": "┬",
	"up,down,left,right": "┼",
	up: "│",
	down: "│",
	left: "─",
	right: "─",
};
const ORDER: Dir[] = ["up", "down", "left", "right"];

/** The way back (or forward) to a step, shared by every step that goes there. */
interface Lane {
	target: number;
	sources: number[];
	top: number;
	bottom: number;
	col: number;
}

const ROWS_PER_STEP = 4; // box top, box text, box bottom, arrow down
const top = (i: number) => i * ROWS_PER_STEP;
const mid = (i: number) => i * ROWS_PER_STEP + 1;

function label(step: Step): string {
	const parts: string[] = [];
	if (step.on_fail) parts.push(`on fail → ${step.on_fail}`);
	if (step.goto?.length) parts.push(`goto → ${step.goto.join(", ")}`);
	return parts.join("; ");
}

/**
 * ASCII drawing of a process: one box per step, top to bottom, and on the
 * right one line per step that others go to (on_fail, goto), with an arrow
 * into that step's box.
 */
export function processGraph(process: Process): string {
	const { steps } = process;
	const idWidth = Math.max(...steps.map((s) => s.id.length));
	const texts = steps.map(
		(s) => `${s.id.padEnd(idWidth)}  ${s.type} ${s.target}`,
	);
	const inner = Math.max(...texts.map((t) => t.length));
	const width = inner + 4;
	const center = Math.floor((width - 1) / 2);
	const index = new Map(steps.map((s, i) => [s.id, i]));

	// One lane per target step, the shortest ones closest to the boxes.
	const byTarget = new Map<number, number[]>();
	steps.forEach((s, i) => {
		for (const id of [s.on_fail, ...(s.goto ?? [])]) {
			const t = id === undefined ? undefined : index.get(id);
			if (t === undefined || t === i) continue;
			const sources = byTarget.get(t) ?? [];
			if (!sources.includes(i)) sources.push(i);
			byTarget.set(t, sources);
		}
	});
	const lanes: Lane[] = [...byTarget].map(([target, sources]) => {
		const rows = [top(target), ...sources.map(mid)];
		return {
			target,
			sources,
			top: Math.min(...rows),
			bottom: Math.max(...rows),
			col: 0,
		};
	});
	lanes.sort((a, b) => a.bottom - a.top - (b.bottom - b.top) || a.top - b.top);
	const used: Lane[][] = [];
	for (const lane of lanes) {
		let k = used.findIndex((ls) =>
			ls.every((l) => l.bottom < lane.top || lane.bottom < l.top),
		);
		if (k === -1) k = used.push([]) - 1;
		used[k]?.push(lane);
		lane.col = width + 3 + 3 * k;
	}

	const rows = steps.length * ROWS_PER_STEP + 1;
	const grid: string[][] = Array.from({ length: rows }, () => []);
	const put = (r: number, c: number, ch: string) => {
		const row = grid[r] as string[];
		while (row.length < c) row.push(" ");
		row[c] = ch;
	};
	const links = new Map<string, Set<Dir>>();
	const link = (r: number, c: number, ...dirs: Dir[]) => {
		const key = `${r},${c}`;
		const set = links.get(key) ?? new Set<Dir>();
		for (const d of dirs) set.add(d);
		links.set(key, set);
	};
	const horizontal = (r: number, from: number, to: number) => {
		for (let c = from; c < to; c++) link(r, c, "left", "right");
		link(r, to, "left");
	};

	steps.forEach((_, i) => {
		const text = (texts[i] as string).padEnd(inner);
		const bar = "─".repeat(width - 2);
		const rowsOf = [
			`┌${bar}┐`,
			`│ ${text} │`,
			`└${"─".repeat(center - 1)}┬${"─".repeat(width - center - 2)}┘`,
		];
		rowsOf.forEach((line, j) => {
			[...line].forEach((ch, c) => {
				put(top(i) + j, c, ch);
			});
		});
		put(top(i) + 3, center, "▼");
	});
	put(rows - 1, center - 1, "done");

	for (const lane of lanes) {
		for (let r = lane.top; r <= lane.bottom; r++) {
			if (r > lane.top) link(r, lane.col, "up");
			if (r < lane.bottom) link(r, lane.col, "down");
		}
		put(top(lane.target), width, "◄");
		horizontal(top(lane.target), width + 1, lane.col);
		for (const s of lane.sources) {
			put(mid(s), width - 1, "├");
			horizontal(mid(s), width, lane.col);
		}
	}
	for (const [key, dirs] of links) {
		const [r, c] = key.split(",").map(Number) as [number, number];
		put(r, c, LINES[ORDER.filter((d) => dirs.has(d)).join(",")] ?? "?");
	}

	const labelCol = Math.max(0, ...lanes.map((l) => l.col)) + 3;
	steps.forEach((s, i) => {
		const text = label(s);
		if (text) put(mid(i), labelCol, text);
	});
	return grid.map((row) => row.join("").trimEnd()).join("\n");
}
