import type { Post } from "./content";
import type { WorkflowEntry } from "./marketplace";

export const INSTALL =
	"curl -fsSL https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/install.sh | sh";
const PUBLISH = "/factory-process publish my workflow to the marketplace";
const REPO = "https://github.com/Better-call-Regis/ai-software-factory";
/** The GitHub mark, beside the label of the menu's GitHub link: decorative. */
const GITHUB_MARK =
	'<svg class="gh-mark" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>';

export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}
const e = escapeHtml;

/**
 * The graph of `factory graph`, escaped, with the three box lines of each step
 * colored by its type: four lines per step (box top, text, bottom, arrow).
 */
export function coloredGraph(
	graph: string,
	types: WorkflowEntry["types"],
): string {
	return graph
		.split("\n")
		.map((line, i) => {
			const type = types[Math.floor(i / 4)];
			const colored = i % 4 < 3 && type && type !== "agent";
			return colored ? `<span class="g-${type}">${e(line)}</span>` : e(line);
		})
		.join("\n");
}

const AUTHOR = "Bettercallregis";

type Section = "home" | "docs" | "marketplace" | "blog";

/** A full page. `root` leads from the page's folder to the site root: "", "../"… */
export function layout(p: {
	title: string;
	description: string;
	root: string;
	current: Section;
	hero?: string;
	body: string;
	/** Structured data for search and answer engines, as JSON-LD. */
	jsonLd?: object;
}): string {
	const link = (href: string, label: string, section: Section) =>
		`<a href="${p.root}${href}"${p.current === section ? ' aria-current="page"' : ""}>${label}</a>`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(p.title)}</title>
<meta name="description" content="${e(p.description)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700;800&family=Nunito:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${p.root}site.css">
<script src="${p.root}site.js" defer></script>
${p.jsonLd ? `<script type="application/ld+json">${JSON.stringify(p.jsonLd).replace(/</g, "\\u003c")}</script>\n` : ""}</head>
<body>
<header class="masthead">
<nav class="nav">
<a href="${p.root}" class="logo m"><span class="accent">&gt;</span><span class="roll" aria-hidden="true"><span class="roll-in"><span>AI</span><span>Open</span><span>Agnostic</span><span>Augmented</span><span>Local</span><span>AI</span></span></span><span class="sr">AI</span><span>Software factory</span><span class="cur caret"></span></a>
<div class="links">${link("marketplace/", "Workflow marketplace", "marketplace")}${link("docs/", "Docs", "docs")}${link("blog/", "Blog", "blog")}<a href="${REPO}" class="gh">${GITHUB_MARK}GitHub</a></div>
<a href="${p.root}#install" class="btn-install"><span class="long">Install the best open-source software factory</span><span class="short">Install</span></a>
</nav>
</header>
<div class="top">
${p.hero ?? ""}
</div>
<main>
${p.body}
</main>
<footer class="footer"><div class="wrap">
<span class="m logo-foot"><span>&gt;</span> AI Software factory</span>
<span><a href="${REPO}">GitHub</a> · Apache-2.0 · by ${AUTHOR}</span>
</div></footer>
</body>
</html>
`;
}

function copyBox(text: string, extra = ""): string {
	return `<div class="copy m ${extra}"><span class="prompt">$</span><span class="txt">${e(text)}</span><button type="button" data-copy="${e(text)}">Copy</button></div>`;
}

/** A Claude Code session: its transcript, then the prompt box with what is being typed. */
const term = (cwd: string, lines: string, input = "") =>
	`<figure class="win term cc m"><div class="bar dark"><i class="r"></i><i class="y"></i><i class="g"></i><span class="cc-name">✻ Claude Code</span><span class="cc-cwd">${cwd}</span></div><div class="tx">${lines}</div><div class="cc-box"><div class="cc-input"><span class="cc-caret">&gt;</span> ${input}<span class="cur">_</span></div><div class="cc-foot">? for shortcuts</div></div></figure>`;

/** The arrow at the bottom of a screen, to the next one. */
const arrow = (id: string, label: string, cls = "") =>
	`<a class="scroll-down${cls ? ` ${cls}` : ""}" href="#${id}" aria-label="Scroll down to ${label}"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`;
const tl = (html: string, cls = "") =>
	`<p class="tl${cls ? ` ${cls}` : ""}">${html}</p>`;
const dot = '<span class="dot">⏺</span>';

function moment(p: {
	n: string;
	tone: "g" | "o";
	kicker: string;
	title: string;
	text: string;
	list?: string[];
	stage: string;
}): string {
	const list = p.list
		? `<ul class="mo-list">${p.list.map((li) => `<li>${li}</li>`).join("")}</ul>`
		: "";
	return `<div class="mo ${p.tone}"><div class="mo-head"><span class="kick"><span class="num m">${p.n}</span><span class="m kicker">${p.kicker}</span></span><h3 class="m">${p.title}</h3><p>${p.text}</p>${list}</div><div class="stage">${p.stage}</div></div>`;
}

/** The coding agents the hero text lets the visitor pick; site.js reads the same ids. */
const AGENTS: Record<string, string> = {
	claude: "Claude Code",
	codex: "Codex",
	opencode: "OpenCode",
	all: "together",
};

/** A link in the hero text that puts this agent (Claude Code by default, or all together) in the scene. */
function pick(id: string): string {
	const current = id === "claude" ? ' aria-current="true"' : "";
	return `<a href="#" class="pick-agent t-${id}" data-agent="${id}"${current}>${AGENTS[id]}</a>`;
}

const FLOW = [
	{
		step: "spec",
		tone: "t-opencode",
		tool: "OpenCode",
		does: "writes the spec",
	},
	{
		step: "build",
		tone: "t-codex",
		tool: "Codex",
		does: "makes the tests pass",
	},
	{
		step: "review",
		tone: "t-claude",
		tool: "Claude Code",
		does: "reviews the code",
	},
];

/** The hero scene: Claude Code orchestrates one feature, each step runs in a subagent of another coding agent, and a script opens the PR. site.js plays it. */
function scene(): string {
	const chips = FLOW.map(
		(f) => `<li class="${f.tone}" data-step="${f.step}">${f.step}</li>`,
	).join("");
	const orch = `<div class="lane orch t-claude"><div class="lane-head"><span class="cmd">the workflow</span></div><ol class="steps">${chips}<li class="t-script" data-step="pr">PR</li></ol><div class="say" aria-hidden="true">factory run</div></div>`;
	const subs = FLOW.map(
		(f) =>
			`<div class="lane sub ${f.tone}" data-step="${f.step}"><div class="lane-head"><span class="task">${f.step}</span><span class="cmd">${f.tool}</span><span class="mark" aria-hidden="true"></span></div><div class="does">${f.does}</div></div>`,
	).join("\n");
	const pr = `<div class="lane script t-script" data-step="pr"><div class="lane-head"><span class="task">PR</span><span class="cmd">script</span><span class="mark" aria-hidden="true"></span></div><div class="does">opens the PR</div></div>`;
	const you = `<div class="you"><div class="you-head"><span class="who">You</span><span class="you-note" data-you-status>1 command, then nothing</span></div><div class="chat"><div class="prompt"><span class="ps">&gt;</span> <span class="typed" data-text='/factory "add a PDF export"'></span><span class="caret"></span></div><div class="reply" hidden><span class="from">⏺</span> PR opened: your turn to test it</div></div></div>`;
	return `<div class="scene" role="img" aria-label="You type one command. The workflow takes the feature and hands each step to a subagent, one after the other: spec, build, review. A failed review sends the task back to build. A script opens the PR."><div class="win-head"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span data-win-title>session 1</span></div><div class="tree" data-play="spec build review:fail build review pr">\n${you}\n${orch}\n<div class="kids">\n${subs}\n${pr}\n<div class="loop">fail: back to build</div>\n</div>\n<span class="dot"></span>\n</div></div>`;
}

/** The features of the hero story: the first runs in front, the others are sent to the background one after the other. */
const FEATURES = [
	"add a PDF export",
	"dark mode on the dashboard",
	"fix the login redirect",
	"import contacts from CSV",
];

/** The background sessions, under the open one: just their prompt and where they are. site.js fills it. */
function dock(): string {
	return `<div class="dock" aria-hidden="true" data-features='${JSON.stringify(FEATURES.map((f) => `/factory "${f}"`))}'></div>`;
}

/** The kinds of request shown after "Just ask.": class suffix, then the words. */
export const ASKS: [string, string][] = [
	["feature", "a feature"],
	["audit", "an audit"],
	["fix", "a bug fix"],
];

/** "Just ask." then the kinds of request, and an empty SVG where site.js draws the curves from "ask" to each. The hidden punctuation makes the title read as a sentence. */
function askRow(): string {
	const words = ASKS.map(
		([k, w], i) =>
			`<span class="ask-kind w-${k}">${w}</span><span class="sr">${i === ASKS.length - 1 ? ". " : ", "}</span>`,
	).join("");
	return `<span class="ask-row"><span class="first">Just <span class="ask-from">ask</span>.</span><span class="sr"> </span><span class="asks">${words}</span><svg class="ask-links" aria-hidden="true" focusable="false"></svg></span>`;
}

/** The home page. */
export function homePage(): string {
	const hero = `<div class="waves" aria-hidden="true"></div>
<section class="hero wrap home">
<div class="hero-text">
<h1 class="m">${askRow()}The factory builds&nbsp;it.</h1>
<p class="sub"><b>Model-agnostic:</b><br>${pick("claude")}, ${pick("codex")} or ${pick("opencode")}, alone or ${pick("all")}.</p>
<p class="sub">The best product builders’ agents and workflows are on the <a href="marketplace/">community marketplace</a>.</p>
</div>
<figure class="hero-3d m"><div class="hero-stage">${scene()}${dock()}</div></figure>
${arrow("how", "how it works")}
</section>`;

	const ask = moment({
		n: "01",
		tone: "g",
		kicker: "What you do",
		title: "Ask for a feature. That's all.",
		text: 'One sentence after <span class="m sm">/factory</span>. No spec to write first, no branch to create, no prompt to tune.',
		stage: term(
			"~/code/demo",
			tl(
				'<span class="dim">&gt; /factory "add a PDF export to the reports page"</span>',
			) +
				tl(`${dot} Bash(factory start "add a PDF export to the reports page"`) +
				tl('       --branch feat/pdf-export --title "PDF export")') +
				tl("  ⎿ task: demo · feat/pdf-export", "dim") +
				tl("    next: spec", "dim") +
				tl(`${dot} Writing the spec`) +
				tl('<span class="spin">✻ Writing… (esc to interrupt)</span>'),
		),
	});

	const works = moment({
		n: "02",
		tone: "o",
		kicker: "What the factory does",
		title: "It builds the feature, and calls you only when it should",
		text: "From your one sentence to a pull request:",
		list: [
			'It works in a clean worktree of its own: a branch per repo, your <span class="m sm">.env</span> copied, your setup script run. Your checkout stays untouched.',
			"It follows the workflow, step by step: spec, plan, tests, build, checks, reviews. A failed check or review sends it back to build, by itself.",
			"It asks you a question, or for your approval, only where the workflow says so.",
		],
		stage:
			term(
				"~/code/demo · feat/pdf-export",
				tl(`${dot} Write(specs/feat-pdf-export/spec.md)`) +
					tl(`${dot} Bash(factory done)`) +
					tl("  ⎿ next: spec-validation · human approve", "dim") +
					tl(
						`${dot} The spec is ready. Approve it, or tell me what to change.`,
					),
				"approve",
			) +
			term(
				"~/code/demo · feat/pdf-export",
				tl(`${dot} Bash(factory done)`) +
					tl(
						'  ⎿ reviews: <span class="bad">fail</span> · 1 finding → build',
						"dim",
					) +
					tl(`${dot} Bash(factory done)`) +
					tl(
						'  ⎿ reviews: <span class="good">pass</span> · next: test-plan',
						"dim",
					),
			),
	});

	const which = moment({
		n: "03",
		tone: "g",
		kicker: "Which workflow",
		title: "Ours, one from the marketplace, or yours",
		text: "The workflow is the list of steps the factory follows, and where it stops for you.",
		list: [
			"A default workflow comes built in: spec, plan, tests, build, checks, reviews, your test, PR.",
			'Or name one from the <a href="marketplace/">workflow marketplace</a>: the factory downloads it and starts.',
			'Or create your own with <span class="m sm">/factory-process</span>: Claude asks you questions and draws the workflow as you go.',
		],
		stage: term(
			"~/code/demo",
			tl('<span class="bang">!</span> factory --init') +
				tl("  ⎿ the default workflow, ready", "dim") +
				tl(
					'<span class="bang">&gt;</span> /factory workflow web "add a pricing page"',
				) +
				tl("  ⎿ downloaded from the marketplace, task started", "dim"),
			"/factory-process",
		),
	});

	const body = `<section class="band"><div class="wrap col">
<div class="screen" id="how"><p class="eyebrow">How it works</p>
<h2 class="m h2">You ask. The factory does the rest.</h2>
${ask}
${arrow("does", "what the factory does", "on-light")}</div>
<div class="screen" id="does">${works}
${arrow("workflow", "which workflow", "on-light")}</div>
<div class="screen" id="workflow">${which}
${arrow("install", "install", "on-light")}</div>
</div></section>

<section id="install" class="wrap section screen">
<div class="install">
<h2 class="m h2">Install</h2>
<p>The CLI, the Claude Code skills and the AI Factory app, with no admin rights. macOS and Linux, no GitHub account needed. To open pull requests, the default workflow uses the GitHub CLI.</p>
${copyBox(INSTALL, "dark-box")}
<p class="muted">Then, in your project: <span class="m ink">factory --init</span> · <a href="docs/#install-by-hand">Install by hand</a></p>
</div>
</section>`;

	return layout({
		title: "factory: your workflow, run by your coding agents",
		description:
			"A feature request goes in, pull requests come out. factory runs your workflow from Claude Code, each step in a subagent of Claude Code, OpenCode or Codex: spec, plan, tests, build, checks, reviews, your test, PRs.",
		root: "",
		current: "home",
		hero,
		body,
	});
}

function utc(date: Date): string {
	const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
	const p = (n: number) => String(n).padStart(2, "0");
	return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${p(date.getUTCHours())}:${p(date.getUTCMinutes())} UTC`;
}

/** The GitHub stars of a workflow's repo. */
function starCount(w: WorkflowEntry): string {
	const label = `${w.stars} ${w.stars === 1 ? "star" : "stars"} on GitHub`;
	return `<span class="stars" role="img" aria-label="${label}" title="${label}"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2L5.8 21 7 14.2 2 9.3l6.9-1z"></path></svg>${w.stars}</span>`;
}

/** The marketplace page: one card per workflow, the details in a dialog. */
export function marketplacePage(entries: WorkflowEntry[], now: Date): string {
	const hero = `<section class="hero wrap market-hero">
<div class="hero-text"><h1 class="m">Workflow marketplace</h1>
<p class="lead">Workflows shared on GitHub by teams who use factory. Pick one and run it by its name, there is nothing to install, or start from it to write yours.</p></div>
<div class="facts"><span><b class="m count">${entries.length}</b> workflows</span>
<span>Found on GitHub by the topic <span class="m accent">software-factory-workflow</span></span>
<span>Refreshed twice a day · last refresh ${utc(now)}</span></div>
</section>`;

	const cards = entries
		.map((w, i) => {
			const search = [w.title, w.repo, w.description, w.readme]
				.join(" ")
				.toLowerCase();
			return `<article class="card" data-index="${i}" data-stars="${w.stars}" data-updated="${e(w.updated)}" data-search="${e(search)}">
<h2 class="m card-title"><button type="button" data-open="${i}">${e(w.title)}</button></h2>
<span class="m repo">${e(w.repo)}</span>
<p class="desc">${e(w.description || w.readme)}</p>
<div class="meta muted small-text"><span>${w.steps} steps</span>${starCount(w)}</div>
${copyBox(w.command, "small")}
</article>`;
		})
		.join("\n");

	const data = JSON.stringify(
		entries.map((w) => ({
			title: w.title,
			repo: w.repo,
			url: w.url,
			readme: w.readme,
			files: w.files.join(" · "),
			steps: w.steps,
			command: w.command,
			graph: coloredGraph(w.graph, w.types),
		})),
	).replace(/</g, "\\u003c");

	const body = `<section class="wrap market">
<aside class="filters">
<label class="search"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-4-4"></path></svg><input type="search" id="q" placeholder="Search workflows" aria-label="Search workflows"></label>
<fieldset class="fl"><legend class="label">Sort</legend>
<label><input type="radio" name="sort" value="stars" checked> Most stars</label>
<label><input type="radio" name="sort" value="updated"> Recently updated</label></fieldset>
</aside>
<div class="cards" id="cards">
${cards}
<p class="empty muted" id="empty" hidden>No workflow matches your search.</p>
</div>
</section>

<dialog id="wf" aria-label="Workflow details">
<button type="button" class="close" data-close aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
<div class="dlg-text">
<h2 class="m" data-f="title"></h2>
<span class="m repo" data-f="repo"></span>
<p data-f="readme"></p>
<div class="fl"><span class="label">Files</span><span class="m small-text" data-f="files"></span></div>
<span class="muted small-text"><span data-f="steps"></span> steps</span>
<div class="copy m small" data-f="command-box"><span class="prompt">$</span><span class="txt" data-f="command"></span><button type="button" data-copy="">Copy</button></div>
<a data-f="url" href="#" class="strong-link">View on GitHub</a>
</div>
<figure class="dlg-graph"><p class="m prompt-line">$ factory graph process.yaml</p><pre class="m graph" data-f="graph"></pre></figure>
</dialog>
<script type="application/json" id="workflows">${data}</script>

<section class="wrap section">
<div class="share">
<div class="share-text"><h2 class="m">Share your workflow</h2>
<p>Ask Claude Code. It checks your workflow, puts it in a public GitHub repo of its own with a README, and adds the topic <span class="m white">software-factory-workflow</span>. Nothing goes public before you say yes.</p>
<p class="small-text">Your workflow shows up here at the next refresh, within 12 hours. Push to the repo to update it.</p></div>
<div class="share-cmd"><span class="label light">In Claude Code</span>
<div class="prompt-box m"><span class="accent">&gt;</span><span class="txt">${PUBLISH}</span><button type="button" data-copy="${PUBLISH}">Copy</button></div>
<span class="small-text">No workflow yet? <span class="m white">/factory-process</span> builds one with you, step by step.</span></div>
</div>
</section>`;

	return layout({
		title: "Workflow marketplace · factory",
		description: "Workflows for factory shared on GitHub: run one by its name.",
		root: "../",
		current: "marketplace",
		hero,
		body,
	});
}

/** The docs page: the README's sections with a table of contents. */
export function docsPage(docs: {
	toc: { id: string; title: string }[];
	html: string;
}): string {
	const toc = docs.toc
		.map((t) => `<li><a href="#${e(t.id)}">${e(t.title)}</a></li>`)
		.join("");
	const hero = `<section class="hero wrap slim"><div class="hero-text"><h1 class="m">Docs</h1>
<p class="lead">Install factory, run your first task, write your workflow.</p></div></section>`;
	return layout({
		title: "Docs · factory",
		description:
			"How to install factory, use it from Claude Code, configure a project and write a workflow.",
		root: "../",
		current: "docs",
		hero,
		body: `<div class="wrap docs"><nav class="toc" aria-label="On this page"><p class="label">On this page</p><ul>${toc}</ul></nav><article class="prose">${docs.html}</article></div>`,
	});
}

/** The blog index, newest post first. */
export function blogIndexPage(posts: Post[]): string {
	const items = posts
		.map(
			(p) =>
				`<article class="post-item"><time class="muted small-text" datetime="${e(p.date)}">${e(p.date)}</time><h2 class="m"><a href="${e(p.slug)}/">${e(p.title)}</a></h2><p>${e(p.summary)}</p></article>`,
		)
		.join("\n");
	const hero = `<section class="hero wrap slim"><div class="hero-text"><h1 class="m">Blog</h1>
<p class="lead">What changes in factory, and why.</p></div></section>`;
	return layout({
		title: "Blog · factory",
		description: "What changes in factory, and why.",
		root: "../",
		current: "blog",
		hero,
		body: `<div class="wrap narrow posts">${items}</div>`,
	});
}

/** One blog post. */
export function blogPostPage(post: Post, html: string): string {
	const hero = `<section class="hero wrap slim"><div class="hero-text"><p class="m back"><a href="../">← Blog</a></p><h1 class="m">${e(post.title)}</h1>
<p class="lead"><time datetime="${e(post.date)}">${e(post.date)}</time></p></div></section>`;
	return layout({
		title: `${post.title} · factory`,
		description: post.summary,
		root: "../../",
		current: "blog",
		hero,
		body: `<div class="wrap narrow"><article class="prose">${html}</article></div>`,
		jsonLd: {
			"@context": "https://schema.org",
			"@type": "Article",
			headline: post.title,
			description: post.summary,
			datePublished: post.date,
			author: { "@type": "Organization", name: AUTHOR },
			publisher: { "@type": "Organization", name: AUTHOR },
		},
	});
}
