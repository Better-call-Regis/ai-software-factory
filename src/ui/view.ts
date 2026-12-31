// What the dashboard shows, as HTML strings: served to the browser by `factory ui` as /view.js.
// Pure functions of the server's data, so the tests call them directly; page.html holds the styles and the events.

import type { DefaultResult } from "../defaults";
import type { MarketplaceEntry } from "../marketplace";
import type { MarketplaceList } from "../marketplace-cache";
import type { WorkflowRow, WorkflowsData } from "../workflows-list";
import type {
	Report,
	StepInfo,
	TaskDetail,
	TaskSummary,
	UiState,
} from "./data";
import { logo } from "./logos.js";
import { esc, markdown } from "./markdown.js";
import { type DefaultTarget, defaultTargets, targetKey } from "./targets.js";

/** What the developer opened in a session; null: the tab and the step that fit where the task is. */
export interface View {
	tab: string | null;
	step: string | null;
}

// ---------- Words ----------
function ago(iso: string): string {
	const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
	if (s < 60) return "just now";
	if (s < 3600) return `${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
	return `${Math.floor(s / 86400)} d ago`;
}

function duration(iso: string): string {
	const m = Math.max(
		0,
		Math.floor((Date.now() - new Date(iso).getTime()) / 60000),
	);
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const time = (iso: string) =>
	new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const day = (iso: string) =>
	new Date(iso).toLocaleDateString([], {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
const date = (iso: string) =>
	new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
const money = (v: number) =>
	v > 0 && v < 0.01 ? "< $0.01" : `$${v.toFixed(2)}`;
const tokens = (v: number) =>
	v >= 1e6
		? `${(v / 1e6).toFixed(1)}M`
		: v >= 1e3
			? `${Math.round(v / 1e3)}k`
			: String(v);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** A pull request link; only http(s) addresses become links. */
function prLink(url: string, label: string): string {
	return /^https?:\/\//.test(url)
		? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`
		: esc(url);
}

/** Whether the task waits for the developer. */
const yours = (t: TaskSummary) => t.waiting !== "agent" && t.waiting !== "done";

function status(t: TaskSummary): { text: string; tone: string } {
	switch (t.waiting) {
		case "done":
			return { text: "✓ done", tone: "ok" };
		case "human":
			return { text: `● your turn: ${t.step}`, tone: "yours" };
		case "blocked":
			return { text: "● your turn: continue or stop", tone: "yours" };
		case "question":
			return { text: "● your turn: answer a question", tone: "yours" };
		case "claude":
			return { text: "● your turn: answer in Claude Code", tone: "yours" };
		default:
			return { text: `● ${t.step}`, tone: "work" };
	}
}

/** What a session's card asks of the developer, under its step. */
const EXPECTED: Partial<Record<TaskSummary["waiting"], string>> = {
	human: "your turn",
	blocked: "continue or stop",
	question: "answer a question",
	claude: "answer in Claude Code",
};

/** Sessions that wait for the developer first, then the most recently active. */
const byTurn = (tasks: TaskSummary[]) =>
	[...tasks].sort(
		(a, b) =>
			Number(yours(b)) - Number(yours(a)) ||
			b.updated_at.localeCompare(a.updated_at),
	);

/** The sentence at the top of the window. */
export function headline(tasks: TaskSummary[]): string {
	const n = tasks.filter(yours).length;
	if (n > 0) return `${plural(n, "session")} ${n === 1 ? "needs" : "need"} you`;
	return tasks.length > 0 ? "Nothing to do: the factory works" : "";
}

// ---------- The tree of steps ----------
export interface Loop {
	/** Index of the step a failure goes back to, and of the furthest step that sends it there. */
	to: number;
	from: number;
	name: string;
	/** Steps whose failure takes this way back. */
	steps: string[];
}

/** The ways back drawn under the tree: one per destination. */
export function loops(steps: StepInfo[]): Loop[] {
	const out: Loop[] = [];
	steps.forEach((s, from) => {
		const to = steps.findIndex((t) => t.id === s.on_fail);
		if (to === -1 || to >= from) return;
		const known = out.find((l) => l.to === to);
		if (known) {
			known.from = from;
			known.steps.push(s.id);
		} else out.push({ to, from, name: steps[to]?.id ?? "", steps: [s.id] });
	});
	return out;
}

/** Steps whose last run failed: they stay marked until they run again. */
function failedSteps(d: TaskDetail): Set<string> {
	const last = new Map(d.history.map((h) => [h.step, h.outcome]));
	return new Set(
		[...last].filter(([, outcome]) => outcome === "fail").map(([id]) => id),
	);
}

/** Position of the current step; past the last one once the task is done. */
const position = (d: TaskDetail) =>
	d.waiting === "done" ? d.steps.length : d.step_index - 1;

/** The document a human step is about: the one of the agent step before it, once written. */
export function stepDocument(d: TaskDetail, id: string): string | null {
	const index = d.steps.findIndex((s) => s.id === id);
	if (d.steps[index]?.type !== "human") return null;
	if (id === d.step && d.review_document) return d.review_document;
	const before = d.steps.slice(0, index).findLast((s) => s.type === "agent");
	const name = `${before?.id}.md`;
	return d.documents.some((x) => x.name === name) ? name : null;
}

const TONES: Record<string, string> = {
	"Claude Code": "claude",
	Codex: "codex",
	OpenCode: "opencode",
	script: "script",
	you: "you",
};

function runsNote(d: TaskDetail, s: StepInfo): string {
	const r = d.runs[s.id];
	if (!r) return "";
	if (s.type === "reviews")
		return `${plural(r.count, "round")}${r.failed ? `, ${r.failed} failed` : ""}`;
	return r.count > 1 ? `×${r.count}` : "";
}

function tree(d: TaskDetail, shown: string): string {
	const at = position(d);
	const failed = failedSteps(d);
	const lanes = d.steps.map((s, i) => {
		const now = i === at;
		const state = now
			? `now${yours(d) ? " yours" : ""}`
			: failed.has(s.id) && i > at
				? "fail"
				: i < at
					? "done"
					: "todo";
		const mark =
			state === "done"
				? '<span class="mark">✓</span>'
				: state === "fail"
					? '<span class="mark">×</span>'
					: "";
		const note = runsNote(d, s);
		return `<li class="step ${state}${s.type === "human" ? " human" : ""}" data-id="${esc(s.id)}"><span class="twig" aria-hidden="true">${now && !yours(d) ? '<span class="ball"></span>' : ""}</span>
<button type="button" data-step="${esc(s.id)}"${now ? ' aria-current="step"' : ""} aria-pressed="${s.id === shown}"><span class="name">${esc(s.id).replaceAll("-", "-<wbr>")}</span>${note ? `<span class="runs">${note}</span>` : ""}<span class="who t-${TONES[s.who] ?? "other"}">${esc(s.who)}</span>${mark}</button></li>`;
	});
	const ways = loops(d.steps);
	const arcs = ways.map((l, i) => {
		const on = l.steps.some((id) => failed.has(id)) && at < l.from;
		return `<div class="loop${on ? " on" : ""}" style="--to:${l.to};--from:${l.from};--depth:${i}"><span>fail: back to ${esc(l.name)}</span></div>`;
	});
	return `<div class="tree" data-keep="tree"><div class="tree-in" style="--n:${d.steps.length}">
<div class="branch" aria-hidden="true"></div>
<ol class="steps" aria-label="Steps">${lanes.join("\n")}</ol>
<div class="loops" style="--loops:${ways.length}">${arcs.join("")}</div></div></div>`;
}

// ---------- The YOU card ----------
/** Approve or send back: in the YOU card, and under the document in its popup. */
function decision(d: TaskDetail, where: "card" | "popup"): string {
	if (!d.human) return "";
	const isTest = d.human.kind === "test";
	const label = isTest ? "What is wrong?" : "What should change?";
	return `<div class="act"><textarea data-draft id="fb-${where}" rows="1" aria-label="${label}" placeholder="${label}"></textarea>
<button type="button" class="btn" data-act="feedback">${isTest ? "Report a bug" : "Send back"}</button>
<button type="button" class="btn primary" data-act="approve">${esc(d.human.approve)}</button></div>`;
}

const EXCERPT = 140;

/** A text on one line, cut after a word when it is long, with a button that opens it in full. */
function excerpt(text: string, name: string): string {
	const line = text.trim().replace(/\s+/g, " ");
	if (line.length <= EXCERPT) return esc(line);
	const cut = line.slice(0, EXCERPT).replace(/\s+\S*$/, "");
	return `${esc(cut)}… <button type="button" class="link more" data-doc="${esc(name)}">Read it all</button>`;
}

function youCard(d: TaskDetail): string {
	const say = (html: string) =>
		`<div class="say"><span class="bullet" aria-hidden="true">●</span> ${html}</div>`;
	const note = (text: string) => `<div class="note">${text}</div>`;
	let pill = "nothing to do: the factory works";
	let body = "";
	if (d.waiting === "done") {
		pill = d.prs.length ? "done: PR opened" : "done";
		body = d.prs.length
			? say("The work is done: review the pull request and merge it.") +
				d.prs.map((p) => `<div class="pr">${prLink(p, p)}</div>`).join("")
			: say("All steps are done. No pull request recorded.");
	} else if (d.waiting === "question" && d.question) {
		pill = "your turn: answer a question";
		body = `${say(`${esc(d.question.agent ?? d.question.step)} asks: ${esc(d.question.text)}`)}
<div class="act"><textarea data-draft id="ans" rows="1" aria-label="Your answer" placeholder="Your answer"></textarea>
<button type="button" class="btn primary" data-act="answer">Send the answer</button></div>
${note(`Asked ${ago(d.question.asked_at)}. The subagent resumes by itself.`)}`;
	} else if (d.waiting === "claude" && d.claude) {
		pill = "your turn: answer in Claude Code";
		body =
			say(esc(d.claude.text)) +
			note(
				`Asked ${ago(d.claude.at)}, in the Claude Code session that runs this task: answer there.`,
			);
	} else if (d.waiting === "blocked") {
		pill = "your turn: continue or stop";
		body = `${say(`${d.failed_reviews} failed reviews in a row (maximum: ${d.max_failed_reviews}).`)}
${note("Continue sends the task back to work with the last report. To stop, leave it here and finish by hand in its worktrees.")}
<div class="act"><button type="button" class="btn primary" data-act="approve">Continue: ${d.max_failed_reviews} more rounds</button></div>`;
	} else if (d.waiting === "human" && d.human) {
		pill = `your turn: ${lowerFirst(d.human.title)}`;
		const doc = d.review_document;
		const read = doc
			? `<button type="button" class="btn read" data-doc="${esc(doc)}">Read ${esc(doc)}</button>`
			: "";
		const text =
			d.human.kind === "test"
				? "Test the feature, then say how it went."
				: doc
					? `${esc(doc)} is ready. Approve it, or say what to change.`
					: "Approve this step, or say what to change.";
		body = say(text) + read + decision(d, "card");
	} else {
		if (d.feedback)
			body += note(
				`Your feedback at ${esc(d.feedback.step)}, passed on to this step: ${excerpt(d.feedback.text, "feedback")}`,
			);
		if (d.current.target === "spec")
			body += note(
				"The agent may ask you questions while it writes the spec: this card turns orange when it does.",
			);
	}
	return `<section class="you${yours(d) ? " turn" : ""}" aria-label="You">
<div class="you-head"><strong>YOU</strong><span class="pill" role="status">${esc(pill)}</span></div>
<h1 title="${esc(d.request)}"><span class="ps">&gt;</span> /factory "${esc(d.title)}"</h1>
${body}</section>
<div class="trunk" aria-hidden="true">${yours(d) ? '<span class="ball up"></span>' : ""}</div>`;
}

// ---------- Details, under the tree ----------
const row = (left: string, right = "", cls = "") =>
	`<div class="row${cls ? ` ${cls}` : ""}"><span>${left}</span><span>${right}</span></div>`;

/** A text that opens a report of the task in the popup. */
const reportButton = (name: string, text: string) =>
	`<button type="button" class="link report" data-doc="report:${esc(name)}" aria-haspopup="dialog">${esc(text)}</button>`;

function historyRows(d: TaskDetail, step?: string): string {
	const shown = d.history.filter((h) => !step || h.step === step);
	const days = new Set(shown.map((h) => new Date(h.at).toDateString()));
	const when = (at: string) =>
		days.size > 1 ? `${date(at)}, ${time(at)}` : time(at);
	const detail = (text: string) => {
		const report = d.reports.find((r) => r.path === text);
		return report ? reportButton(report.name, text) : esc(text);
	};
	return d.history
		.map((h, i) => ({
			...h,
			said:
				h.outcome === "feedback"
					? excerpt(h.detail ?? "", `feedback:${i}`)
					: detail(h.detail ?? ""),
		}))
		.filter((h) => !step || h.step === step)
		.reverse()
		.map((h) =>
			row(
				`<b>${esc(h.step)}</b> ${esc(h.outcome)}${h.said ? `: ${h.said}` : ""}`,
				when(h.at),
				h.outcome === "fail" ? "bad" : "",
			),
		)
		.join("");
}

function reviewRows(d: TaskDetail): string {
	const words = {
		pass: "✓ pass",
		fail: "✗ fail",
		pending: "running",
		"at-done": "runs at factory done",
	};
	return (
		d.reviews
			.map((r) =>
				row(
					r.report ? reportButton(r.report, r.id) : esc(r.id),
					words[r.state],
					r.state === "fail" ? "bad" : "",
				),
			)
			.join("") +
		row(
			"failed rounds in a row",
			`${d.failed_reviews} of ${d.max_failed_reviews}`,
			"soft",
		)
	);
}

/** Minutes without news after which a subagent at work is shown as blocked. */
const BLOCKED_AFTER = 10;

type AgentRunView = TaskDetail["agent_runs"][number];

function runState(run: AgentRunView): string {
	if (run.running) return "running";
	if (run.exit_code === 0) return "✓ finished";
	return run.exit_code === undefined ? "stopped" : `✗ exit ${run.exit_code}`;
}

function pulse(run: AgentRunView): string {
	if (!run.running) return "";
	return run.silent > BLOCKED_AFTER
		? ` <span class="pulse blocked" title="no news for ${run.silent} min">blocked</span>`
		: ' <span class="pulse">live</span>';
}

function stepPanel(d: TaskDetail, id: string): string {
	const index = d.steps.findIndex((s) => s.id === id);
	const at = position(d);
	const past = historyRows(d, id);
	if (index !== at)
		return (
			past ||
			`<div class="soft">${esc(id)} ${index > at ? "has not started yet" : "left no history"}</div>`
		);
	const since = `${duration(d.step_since)} on this step`;
	const head = (run: AgentRunView | null) =>
		row(
			esc(
				[
					run?.who ?? d.steps[index]?.who ?? "",
					run?.model ?? "",
					run && run.agent !== id ? run.agent : "",
					run ? runState(run) : "",
				]
					.filter(Boolean)
					.join(" · "),
			),
			`${since}${run ? pulse(run) : ""}`,
			"soft",
		);
	const log = (run: AgentRunView) =>
		`<div class="path">${esc(run.log)}</div><pre>${run.lines.length ? esc(run.lines.join("\n")) : "Nothing logged yet."}</pre>`;
	const reviews = d.current.type === "reviews" ? reviewRows(d) : "";
	const runs = d.agent_runs.filter((r) => r.step === id);
	const [only] = runs;
	if (runs.length > 1)
		return reviews + runs.map((r) => head(r) + log(r)).join("");
	return head(only ?? null) + reviews + (only ? log(only) : "");
}

function documentRows(d: TaskDetail): string {
	const change = { added: "new", modified: "modified" };
	const written = d.documents.map((doc) => {
		const wanted = d.waiting === "human" && doc.name === d.review_document;
		const text = wanted
			? d.human?.kind === "test"
				? "to follow"
				: "to approve"
			: doc.change
				? change[doc.change]
				: "";
		return `<button type="button" class="doc-row${wanted ? " wanted" : ""}" data-doc="${esc(doc.name)}" aria-haspopup="dialog" title="${esc(doc.rel)}"><b>${esc(doc.name)}</b><span>${text}</span></button>`;
	});
	const missing = d.expected_documents.map(
		(name) =>
			`<div class="doc-row missing"><span>${esc(name)}</span><span>not yet</span></div>`,
	);
	return (
		[...written, ...missing].join("") ||
		'<div class="soft">No spec file changed yet</div>'
	);
}

function costRows(d: TaskDetail): string {
	const c = d.cost;
	if (!c || c.steps.length === 0)
		return '<div class="soft">No Claude Code session found for this task yet.</div>';
	return `${row("<b>Total</b>", `<b>${money(c.total)}</b>`)}${c.steps
		.map((s) =>
			row(
				`<span title="Input ${tokens(s.tokens.input)} · output ${tokens(s.tokens.output)} · cache read ${tokens(s.tokens.cache_read)} · cache write ${tokens(s.tokens.cache_write)}">${esc(s.step)}</span>`,
				money(s.cost),
			),
		)
		.join(
			"",
		)}<div class="soft">At API list prices, from ${plural(c.sessions, "Claude Code session")} and their subagents. On a Claude subscription, this is what the same work would cost on the API.${c.unpriced ? ` ${plural(c.unpriced, "response")} from a model with no known price left out.` : ""}</div>`;
}

function changeRows(d: TaskDetail): string {
	return d.worktrees
		.map(
			(w) =>
				`${row(
					`<b>${esc(w.repo)}</b> from ${esc(w.base_branch)}`,
					w.files
						? `${plural(w.files, "file")} · +${w.added} −${w.removed}`
						: "no changes yet",
				)}<div class="path">${esc(w.path)}</div>`,
		)
		.join("");
}

function planRows(d: TaskDetail): string {
	return d.plan_tasks
		.map((t) =>
			row(
				`<b>${esc(t.id)}</b> ${esc(t.text)}`,
				t.done ? "✓ done" : "to do",
				t.done ? "" : "soft",
			),
		)
		.join("");
}

function details(d: TaskDetail, view: View): string {
	const shown = d.steps.find((s) => s.id === (view.step ?? d.step));
	// A human step has no log: nothing opens until the developer picks a tab.
	const log = shown && shown.type !== "human" ? shown : null;
	const wanted = d.waiting === "human" && d.review_document !== null;
	const tabs: { id: string; label: string; body: () => string }[] = [];
	if (log)
		tabs.push({
			id: "step",
			label: log.id === d.step ? `${log.id} log` : log.id,
			body: () => stepPanel(d, log.id),
		});
	tabs.push({
		id: "Documents",
		label: wanted
			? `Documents: 1 to ${d.human?.kind === "test" ? "follow" : "approve"}`
			: "Documents",
		body: () => documentRows(d),
	});
	if (d.plan_tasks.length)
		tabs.push({
			id: "Plan",
			label: `Plan: ${d.plan_tasks.filter((t) => t.done).length} of ${d.plan_tasks.length}`,
			body: () => planRows(d),
		});
	tabs.push(
		{ id: "Changes", label: "Changes", body: () => changeRows(d) },
		{ id: "Cost", label: "Cost", body: () => costRows(d) },
		{
			id: "History",
			label: "History",
			body: () =>
				(historyRows(d) ||
					`<div class="soft">Started ${ago(d.created_at)}</div>`) +
				d.reports
					.map((r) => `<div class="path">${reportButton(r.name, r.path)}</div>`)
					.join(""),
		},
	);
	const open =
		tabs.find((t) => t.id === view.tab) ?? (log ? tabs[0] : undefined);
	return `<section class="details${open ? "" : " closed"}" aria-label="Details"><div class="tabs">${tabs
		.map(
			(t) =>
				`<button type="button" data-tab="${t.id}" aria-pressed="${t === open}"${wanted && t.id === "Documents" ? ' class="wanted"' : ""}>${esc(t.label)}</button>`,
		)
		.join(
			"",
		)}</div>${open ? `<div class="panel" data-keep="panel">${open.body()}</div>` : ""}</section>`;
}

// ---------- Views ----------
const target = (t: TaskSummary) =>
	`data-project="${esc(t.project)}" data-branch="${esc(t.branch)}"`;

function dock(tasks: TaskSummary[]): string {
	if (!tasks.length) return "";
	return `<nav class="dock" data-keep="dock" aria-label="Other sessions">${byTurn(
		tasks,
	)
		.map((t) => {
			const s = status(t);
			return `<button type="button" class="bar ${s.tone}" ${target(t)} title="${esc(t.project)} / ${esc(t.branch)}"><span>/factory "${esc(t.title)}"</span><span class="state">${esc(s.text)}</span></button>`;
		})
		.join("")}</nav>`;
}

/** One session: the YOU card, the tree of steps, the details, and the other sessions under it. */
export function sessionView(
	d: TaskDetail,
	view: View,
	tasks: TaskSummary[],
): string {
	const others = tasks.filter(
		(t) => t.project !== d.project || t.branch !== d.branch,
	);
	return `<section class="session"><div class="session-bar"><span><b>${esc(d.project)} / ${esc(d.branch)}</b> · from ${esc(d.base_branch)} · started ${ago(d.created_at)} · <strong>${esc(d.workflow)}</strong> workflow</span><button type="button" data-view="">All sessions ×</button></div>
<div class="scene" data-keep="scene">${youCard(d)}
${tree(d, view.step ?? d.step)}
${details(d, view)}</div></section>
${dock(others)}`;
}

/** A feedback of the developer: `feedback` is the one the current step works on, `feedback:<n>` the history's. */
function feedbackText(d: TaskDetail, name: string) {
	if (name === "feedback") return d.feedback;
	const h = d.history[Number(name.match(/^feedback:(\d+)$/)?.[1] ?? -1)];
	return h?.outcome === "feedback"
		? { step: h.step, text: h.detail ?? "" }
		: null;
}

function popup(title: string, path: string, content: string): string {
	return `<div class="doc-head"><div><h2 id="doc-title">${esc(title)}</h2>${path ? `<div class="path">${esc(path)}</div>` : ""}</div><button type="button" class="btn" data-close>Close ×</button></div>
<article class="doc" data-keep="doc">${markdown(content)}</article>`;
}

/** The popup of a document, of a feedback or of the `report` read for it; empty when the task has none by that name. */
export function documentView(
	d: TaskDetail,
	name: string,
	report: Report | null = null,
): string {
	if (name.startsWith("report:"))
		return report && name === `report:${report.name}`
			? popup(report.name, report.path, report.content)
			: "";
	const said = feedbackText(d, name);
	if (said) return popup(`Your feedback at ${said.step}`, "", said.text);
	const doc = d.documents.find((x) => x.name === name);
	if (!doc) return "";
	const wanted = d.waiting === "human" && name === d.review_document;
	return `${popup(doc.name, doc.rel, doc.content)}
${wanted ? decision(d, "popup") : ""}`;
}

function finishedRows(tasks: TaskSummary[]): string {
	return `<div class="finished">${tasks
		.map((t) => {
			const prs = t.prs
				.map((p, i) => prLink(p, t.prs.length > 1 ? `PR ${i + 1}` : "PR"))
				.join(" ");
			const facts = [
				day(t.updated_at),
				t.total_cost === undefined ? "" : money(t.total_cost),
				prs,
			].filter(Boolean);
			return `<div class="past"><button type="button" class="link" ${target(t)} title="${esc(t.request)}">/factory "${esc(t.title)}"</button><span>${esc(t.project)} / ${esc(t.branch)} · ${facts.join(" · ")}</span></div>`;
		})
		.join("")}</div>`;
}

const inProject = (tasks: TaskSummary[], project: string) =>
	project ? tasks.filter((t) => t.project === project) : tasks;

/** Where a new session starts: the project on screen, else the last one used. */
function lastProject(state: UiState, project: string): string {
	if (project) return project;
	const [last] = [...state.tasks, ...state.recent].sort((a, b) =>
		b.updated_at.localeCompare(a.updated_at),
	);
	return last?.project ?? "";
}

/** The command to type, and a button for each coding agent that can open on it. */
function startCard(state: UiState, project: string): string {
	const from = lastProject(state, project);
	const buttons = state.apps
		.map(
			(a) =>
				`<button type="button" class="btn" data-open="${esc(a.id)}" data-project="${esc(from)}" title="Open ${esc(a.name)}${a.cli ? " in a terminal" : ""}${a.typed ? "" : `, then type ${esc(a.command)}`}">${logo(a.agent)}${esc(a.name)}${a.cli ? '<span class="cli">CLI</span>' : ""}</button>`,
		)
		.join("");
	const where =
		buttons && from ? `from <b>${esc(from)}</b>` : "from your project";
	return `<section class="you" aria-label="Start a session"><div class="you-head"><strong>YOU</strong><span class="note">start one in your coding agent, ${where}</span></div>
<div class="ask"><span class="ps">&gt;</span> /factory "your request"<span class="caret" aria-hidden="true"></span></div>${buttons ? `<div class="open">${buttons}</div>` : ""}</section>`;
}

/** What the developer confirms before a session leaves the list. */
export function removeView(t: TaskSummary): string {
	return `<h2 id="confirm-title">Remove this session?</h2>
<p><b>/factory "${esc(t.title)}"</b><br><span class="small">${esc(t.project)} / ${esc(t.branch)}</span></p>
<p>factory forgets this task and its history: this cannot be undone. Its branch and its worktrees stay on your disk.</p>
<div class="choices"><button type="button" class="btn" data-close autofocus>Cancel</button><button type="button" class="btn danger" data-confirm>Remove</button></div>`;
}

/** Every open session, and the last finished ones. */
export function homeView(state: UiState, project: string): string {
	const tasks = byTurn(inProject(state.tasks, project));
	const recent = inProject(state.recent, project);
	const bars = tasks.map((t) => {
		const s = status(t);
		const expected = EXPECTED[t.waiting];
		const segs = Array.from({ length: t.step_count }, (_, i) => {
			const cls =
				i < t.step_index - 1 ? " done" : i === t.step_index - 1 ? " now" : "";
			return `<span class="seg${cls}"></span>`;
		}).join("");
		return `<div class="card"><button type="button" class="bar big ${s.tone}" ${target(t)} title="${esc(t.project)} / ${esc(t.branch)}"><span class="at"><b>${esc(t.step)}</b>${expected ? `<span>${expected}</span>` : ""}</span>
<span class="about"><b title="${esc(t.request)}">${esc(t.title)}</b><span class="segs" aria-hidden="true">${segs}</span></span></button>
<button type="button" class="remove" data-remove="${esc(t.project)}/${esc(t.branch)}" ${target(t)} aria-label="Remove ${esc(t.title)}" title="Remove this session" aria-haspopup="dialog">×</button></div>`;
	});
	const problems = (state.problems ?? [])
		.map(
			(p) =>
				`<div class="alert error" role="alert"><p>Cannot show this session: ${esc(p.project)} ${esc(p.branch)}: ${esc(p.error)}</p><button type="button" class="btn" data-remove="${esc(p.project)}/${esc(p.branch)}" data-project="${esc(p.project)}" data-branch="${esc(p.branch)}" aria-haspopup="dialog">Remove this session</button></div>`,
		)
		.join("\n");
	return `<div class="home"><h1>Your sessions</h1>
${problems}
${startCard(state, project)}
${bars.join("\n") || '<p class="empty">No open session</p>'}
${recent.length ? `<h2>Finished</h2>${finishedRows(recent)}` : ""}
${state.finished ? `<button type="button" class="link all" data-view="history">See all ${plural(state.finished, "finished task")} →</button>` : ""}</div>`;
}

/** Every finished task, newest first. */
export function historyView(past: TaskSummary[], project: string): string {
	const tasks = inProject(past, project);
	return `<div class="home"><button type="button" class="link" data-view="">← All sessions</button><h1>Finished tasks</h1>
${tasks.length ? finishedRows(tasks) : '<p class="empty">No finished task yet</p>'}</div>`;
}

// ---------- Workflows ----------

/** What the developer has open in the Workflows view. */
export interface WorkflowsUi {
	tab: "defaults" | "installed" | "marketplace";
	/** Text of the marketplace filter. */
	filter: string;
	/** Workflow row name, or marketplace owner/repo, whose drawing is shown. */
	open: string | null;
	/** The process of the opened marketplace workflow, once fetched. */
	process: {
		repo: string;
		graph: string | null;
		types: string[];
		error: string | null;
	} | null;
	/** owner/repo being installed. */
	installing: string | null;
}

/** The marketplace list as GET /api/marketplace answers it. */
export type MarketView = MarketplaceList & { installed: string[] };

/** The marketplace's page on the website. */
export const MARKETPLACE_SITE =
	"https://augmented-software-factory.com/marketplace/";

const WORKFLOW_TABS: [WorkflowsUi["tab"], string][] = [
	["defaults", "Defaults"],
	["installed", "Installed"],
	["marketplace", "Marketplace"],
];

/** An ISO date as 2026-12-29 10:00, the same wherever the page runs. */
const isoMinute = (iso: string) => esc(iso.slice(0, 16).replace("T", " "));

/** The Workflows view: tabs Defaults, Installed, Marketplace. */
export function workflowsView(
	data: WorkflowsData | null,
	market: MarketView | null,
	ui: WorkflowsUi,
): string {
	const tabs = WORKFLOW_TABS.map(
		([id, label]) =>
			`<button type="button" role="tab" data-wtab="${id}" aria-selected="${ui.tab === id}">${label}</button>`,
	).join("");
	const loading = '<p class="empty">Loading the workflows…</p>';
	const section =
		ui.tab === "marketplace"
			? marketplaceSection(market, ui)
			: !data
				? loading
				: ui.tab === "installed"
					? installedSection(data, ui)
					: defaultsSection(data);
	return `<div class="home workflows"><button type="button" class="link" data-view="">← All sessions</button><h1>Workflows</h1>
<div class="tabs wtabs" role="tablist">${tabs}</div>
<section class="wsection" role="tabpanel">${section}</section></div>`;
}

/** The line shown in place of the project parts when the factory knows no project yet. */
function noProject(): string {
	return '<p class="note">Start a task in a project to set its default here: the factory lists the projects it has a task for.</p>';
}

/** How a target is named to the developer. */
const targetLabel = (t: Pick<DefaultTarget, "scope" | "target">) =>
	t.scope === "machine" ? "This machine" : esc(t.target);

/** Key of a row for its drawing: a project's own workflow can share its name with an installed one. */
const rowKey = (r: WorkflowRow) =>
	r.project === undefined ? r.name : `${r.project}:${r.name}`;

/**
 * The Change menu of a default: the workflows that target can take (defaultTargets read
 * the other way), and Not set. A project's own workflow carries its owner.
 */
function changeMenu(
	data: WorkflowsData,
	scope: "machine" | "project",
	target: string,
): string {
	const options = data.rows
		.filter(
			(r) =>
				r.error === null &&
				defaultTargets(data, { name: r.name, project: r.project }).some(
					(t) =>
						t.scope === scope && t.target === target && t.state !== "disabled",
				),
		)
		.map(
			(r) =>
				`<option value="${esc(r.name)}"${r.project === undefined ? "" : ` data-owner="${esc(r.project)}"`}>${esc(r.short)}${r.short === r.name ? "" : ` (${esc(r.name)})`} · ${r.kind}</option>`,
		)
		.join("");
	const attrs =
		scope === "machine"
			? 'data-default="machine" aria-label="Change the machine default"'
			: `data-default="project" data-project="${esc(target)}" aria-label="Change the default of ${esc(target)}"`;
	return `<select ${attrs}><option value="" selected disabled>Change…</option><option value="-">Not set</option>${options}</select>`;
}

const USES_DEFAULT = "not set: uses <code>default</code>";

/** The machine default, then one card per known project with its default and effective workflow (spec AC-3). */
export function defaultsSection(data: WorkflowsData): string {
	const { machine, projects } = data;
	const machineValue = machine.error
		? `<span class="alert error">${esc(machine.error)}</span>`
		: machine.value !== null
			? `<code>${esc(machine.value)}</code>${machine.missing ? ' <span class="warn">not found on this machine: change it or install it</span>' : ""}`
			: USES_DEFAULT;
	const parts = [
		`<div class="wcard"><div class="line"><b>Default of this machine</b>${changeMenu(data, "machine", "machine")}</div>
<div>${machineValue}</div><div class="path">${esc(machine.file)}</div><div class="note">Used by every project without a workflow of its own.</div></div>`,
	];
	if (projects.length === 0) parts.push(noProject());
	for (const project of projects) {
		const name = esc(project.name);
		if (project.error !== null) {
			parts.push(
				`<div class="wcard"><div class="line"><b>Default of ${name}</b></div><div class="alert error">${esc(project.error)}</div></div>`,
			);
			continue;
		}
		const value =
			project.value !== null
				? `<code>${esc(project.value)}</code>`
				: machine.value !== null && machine.error === null
					? "not set: uses the machine default"
					: USES_DEFAULT;
		const effective = project.effective;
		let outcome = "";
		if (effective) {
			const from =
				effective.from === "built-in"
					? "the built-in workflow"
					: `the ${effective.from} default`;
			outcome = `<div>Effective: <code>${esc(effective.name)}</code> <span class="badge">${effective.from}</span> <span class="note">from ${from}</span></div>${
				effective.missing
					? `<div class="alert error">${esc(effective.name)} is not found on this machine: new tasks of ${name} cannot start until it is installed or the default is changed.</div>`
					: `<div class="note">New tasks of ${name} start with it; tasks already started keep theirs.</div>`
			}`;
		}
		parts.push(`<div class="wcard"><div class="line"><b>Default of ${name}</b>${changeMenu(data, "project", project.name)}</div>
<div>${value}</div>${project.file ? `<div class="path">${esc(project.file)}</div>` : ""}${outcome}</div>`);
	}
	return parts.join("\n");
}

/** The built-in workflow, each project's own, then the installed ones (spec AC-8 to AC-11). */
export function installedSection(data: WorkflowsData, ui: WorkflowsUi): string {
	const rows = data.rows.map((r) => {
		const key = rowKey(r);
		const badges = [
			`<span class="badge">${r.kind === "project" ? `project · ${esc(r.project ?? "")}` : r.kind}</span>`,
			...r.default_of.map(
				(p) => `<span class="badge on">default of ${esc(p)}</span>`,
			),
			r.machine_default ? '<span class="badge on">machine default</span>' : "",
		].join("");
		const info =
			r.error !== null
				? `<div class="alert error">${esc(r.error)}</div>`
				: `<div class="small">${plural(r.steps ?? 0, "step")}</div>`;
		const shadow =
			r.shadowed_in.length > 0
				? `<div class="note">Shadowed in ${r.shadowed_in.map(esc).join(", ")} by a folder of the same name in the project: it cannot be the default there</div>`
				: "";
		const open = ui.open === key && r.graph !== null;
		const actions = [
			r.graph !== null
				? `<button type="button" class="btn small-btn" data-graph="${esc(key)}" aria-expanded="${open}">${open ? "Hide the drawing" : "Drawing"}</button>`
				: "",
			r.error === null
				? `<button type="button" class="btn small-btn" data-use-default="${esc(r.name)}"${r.project === undefined ? "" : ` data-project="${esc(r.project)}"`}>Use as default…</button>`
				: "",
			r.kind === "installed"
				? `<button type="button" class="btn small-btn danger-line" data-uninstall="${esc(r.name)}">Uninstall</button>`
				: "",
		].join("");
		return `<li class="wrow" data-row="${esc(key)}"><div class="line"><b>${esc(r.name)}</b><span>${badges}</span></div>
<div class="path">${esc(r.source)}</div>${info}${shadow}
<div class="wactions">${actions}</div>${open ? `<pre class="wgraph">${esc(r.graph)}</pre>` : ""}</li>`;
	});
	return `${data.projects.length > 0 ? "" : noProject()}<ul class="wlist">${rows.join("\n")}</ul>`;
}

export function marketplaceSection(
	market: MarketView | null,
	ui: WorkflowsUi,
): string {
	const site = `<a href="${MARKETPLACE_SITE}" target="_blank" rel="noopener">the marketplace website</a>`;
	const tools = `<div class="wtools"><input type="search" id="wfilter" data-filter value="${esc(ui.filter)}" placeholder="Filter by name or description" aria-label="Filter the marketplace"><button type="button" class="btn small-btn" data-refresh>Refresh</button>${market?.fetched_at ? `<span class="small">list of ${isoMinute(market.fetched_at)}</span>` : ""}</div>`;
	if (!market) return `${tools}<p class="empty">Loading the marketplace…</p>`;
	const error = !market.error
		? ""
		: market.partial
			? `<div class="alert error" role="alert">Only the first ${market.entries.length} workflows could be fetched: ${esc(market.error)}. See ${site}.</div>`
			: `<div class="alert error" role="alert">The marketplace cannot be reached: ${esc(market.error)}${market.fetched_at ? `<br>Showing the list of ${isoMinute(market.fetched_at)}.` : ""} See ${site}.</div>`;
	const words = ui.filter.trim().toLowerCase();
	const entries = market.entries.filter(
		(e) =>
			!words ||
			`${e.title} ${e.repo} ${e.description}`.toLowerCase().includes(words),
	);
	const busy = ui.installing !== null;
	const rows = entries.map((e) => {
		const installed = market.installed.includes(e.title);
		const open = ui.open === e.repo;
		const repo = esc(e.repo);
		const disabled = busy ? " disabled" : "";
		const install = installed
			? '<span class="badge on">Installed</span>'
			: `<button type="button" class="btn small-btn primary" data-install="${repo}"${disabled}>${ui.installing === e.repo ? "Installing…" : "Install"}</button><button type="button" class="btn small-btn" data-install-use="${repo}"${disabled}>Install and use as default…</button>`;
		let drawing = "";
		if (open) {
			const p = ui.process?.repo === e.repo ? ui.process : null;
			drawing = !p
				? '<p class="note">Reading its steps…</p>'
				: p.graph !== null
					? `<pre class="wgraph">${esc(p.graph)}</pre>`
					: `<p class="note">Its steps could not be read${p.error ? `: ${esc(p.error)}` : ""}. See <a href="${esc(e.url)}" target="_blank" rel="noopener">its repo</a>.</p>`;
		}
		return `<li class="wrow" data-entry="${repo}"><div class="line"><b>${esc(e.title)}</b><span class="small">★ ${esc(e.stars)} · ${e.updated ? `updated ${isoMinute(e.updated).slice(0, 10)}` : ""}</span></div>
<div class="path"><a href="${esc(e.url)}" target="_blank" rel="noopener">${repo}</a></div>${e.description ? `<div>${esc(e.description)}</div>` : ""}
<div class="wactions"><button type="button" class="btn small-btn" data-graph="${repo}" aria-expanded="${open}">${open ? "Hide the steps" : "Steps"}</button>${install}</div>${drawing}</li>`;
	});
	const list =
		rows.length > 0
			? `<ul class="wlist">${rows.join("\n")}</ul>`
			: `<p class="empty">${market.entries.length ? "No workflow matches the filter." : `No workflow found. See ${site}.`}</p>`;
	return `${tools}${error}${list}`;
}

/** What the developer confirms before a default changes. */
export function confirmDefaultView(choice: {
	scope: "project" | "machine";
	/** null: Not set. */
	name: string | null;
	file: string;
	project?: string;
}): string {
	const whose =
		choice.scope === "project"
			? `the default of ${esc(choice.project ?? "this project")}`
			: "the machine default";
	const what =
		choice.name === null
			? `<b>Not set</b>: removes the <code>workflow:</code> line from`
			: `Sets the default to <b>${esc(choice.name)}</b> in`;
	return `<h2 id="confirm-title">Change ${whose}?</h2>
<p>${what} <span class="path">${esc(choice.file)}</span></p>
<p>Tasks already started keep their workflow.</p>
<div class="choices"><button type="button" class="btn" data-close autofocus>Cancel</button><button type="button" class="btn primary" data-confirm>Change</button></div>`;
}

/** The warning shown before a marketplace workflow is installed. */
const INSTALL_WARNING =
	"A workflow holds instructions and scripts that run on your machine, and anyone can publish one. Look at its repo before you install it.";

/** The targets of a default, each with its file. */
function targetList(targets: DefaultTarget[]): string {
	return `<ul class="wtargets">${targets
		.map(
			(t) =>
				`<li><b>${targetLabel(t)}</b>${t.file ? ` <span class="path">${esc(t.file)}</span>` : ""}</li>`,
		)
		.join("")}</ul>`;
}

/** What the developer confirms before a marketplace workflow is installed; with targets, it is then made their default. */
export function confirmInstallView(
	entry: MarketplaceEntry,
	targets: DefaultTarget[] | null,
): string {
	const use = targets !== null && targets.length > 0;
	return `<h2 id="confirm-title">Install ${esc(entry.title)}${use ? " and use it as the default of…" : "?"}</h2>
${use ? targetList(targets) : ""}<p><a href="${esc(entry.url)}" target="_blank" rel="noopener">${esc(entry.repo)}</a></p>
<p class="alert error">${INSTALL_WARNING}</p>
<div class="choices"><button type="button" class="btn" data-close autofocus>Cancel</button><button type="button" class="btn primary" data-confirm>Install</button></div>`;
}

/** What the developer confirms before an installed workflow is deleted. */
export function confirmUninstallView(row: WorkflowRow): string {
	return `<h2 id="confirm-title">Uninstall ${esc(row.name)}?</h2>
<p>Deletes <span class="path">${esc(row.dir)}</span> and everything in it, its skills included. This cannot be undone.</p>
<div class="choices"><button type="button" class="btn" data-close autofocus>Cancel</button><button type="button" class="btn danger" data-confirm>Uninstall</button></div>`;
}

/** The popup "Use <name> as the default of…": the machine and every known project, to tick (spec AC-4b). */
export function useAsDefaultView(
	name: string,
	targets: DefaultTarget[],
	ticked: string[],
): string {
	const chosen = targets.filter(
		(t) => t.state === "available" && ticked.includes(targetKey(t)),
	);
	const items = targets.map((t) => {
		const checked =
			t.state === "already" ||
			(t.state === "available" && ticked.includes(targetKey(t)));
		const current =
			t.current === null ? "not set" : `now <code>${esc(t.current)}</code>`;
		const note =
			t.state === "already"
				? '<span class="note">already its default</span>'
				: t.state === "disabled"
					? `<span class="note">${esc(t.reason ?? "cannot take it")}</span>`
					: "";
		return `<li><label><input type="checkbox" data-target="${esc(targetKey(t))}"${checked ? " checked" : ""}${t.state === "available" ? "" : " disabled"}> <b>${targetLabel(t)}</b> <span class="small">${current}</span></label>${t.file ? `<div class="path">${esc(t.file)}</div>` : ""}${note}</li>`;
	});
	const n = chosen.length;
	return `<h2 id="confirm-title">Use <b>${esc(name)}</b> as the default of…</h2>
<ul class="wtargets">${items.join("")}</ul>
<p>Tasks already started keep their workflow.</p>
<div class="choices"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-confirm${n === 0 ? " disabled" : ""}>${n === 0 ? "Use as the default of…" : `Use as the default of ${n}`}</button></div>`;
}

/** What happened to each ticked target (spec AC-4c). Each outcome is one element: a row stacks its children. */
export function defaultResultsView(results: DefaultResult[]): string {
	const items = results.map((r) => {
		const outcome = r.written
			? `<span><span class="ok">written</span>${r.ref === null ? ": Not set" : `: <code>${esc(r.ref)}</code>`}</span>`
			: r.error === "already its default"
				? '<span class="note">already its default, unchanged</span>'
				: `<span class="alert error">not written: ${esc(r.error ?? "unknown error")}</span>`;
		return `<li><b>${targetLabel(r)}</b>${r.file ? ` <span class="path">${esc(r.file)}</span>` : ""} ${outcome}</li>`;
	});
	const failed = results.some(
		(r) => !r.written && r.error !== "already its default",
	);
	return `<h2 id="confirm-title">${failed ? "Some defaults could not be changed" : "Defaults changed"}</h2>
<ul class="wtargets">${items.join("")}</ul>
<p>Tasks already started keep their workflow.</p>
<div class="choices"><button type="button" class="btn primary" data-close autofocus>OK</button></div>`;
}
