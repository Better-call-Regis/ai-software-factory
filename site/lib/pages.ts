import type { Post } from "./content";
import type { WorkflowEntry } from "./marketplace";

export const INSTALL =
	"gh release download --repo Better-call-Regis/ai-software-factory --pattern install.sh --output - | sh";
const PUBLISH = "/factory-process publish my workflow to the marketplace";
const REPO = "https://github.com/Better-call-Regis/ai-software-factory";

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
<div class="top">
<nav class="nav">
<a href="${p.root}" class="logo m"><span class="accent">&gt;</span><span>Your</span><span class="roll" aria-hidden="true"><span class="roll-in"><span>AI</span><span>Claude Code</span><span>Codex</span><span>Devin</span><span>Cursor</span><span>pi2</span><span>Gemini CLI</span><span>opencode</span><span>Claude Code</span><span>Codex</span><span>Devin</span><span>Cursor</span><span>pi2</span><span>Gemini CLI</span><span>opencode</span><span>AI</span></span></span><span class="sr">AI</span><span>Software factory</span><span class="cur caret"></span></a>
<div class="links">${link("marketplace/", "Workflow marketplace", "marketplace")}${link("docs/", "Docs", "docs")}${link("blog/", "Blog", "blog")}</div>
<a href="${p.root}#install" class="btn-install">Install</a>
</nav>
${p.hero ?? ""}
</div>
<main>
${p.body}
</main>
<footer class="footer"><div class="wrap">
<span class="m logo-foot"><span>&gt;</span> Your AI Software factory</span>
<span><a href="${REPO}">GitHub</a> · Apache-2.0 · by ${AUTHOR}</span>
</div></footer>
</body>
</html>
`;
}

function copyBox(text: string, extra = ""): string {
	return `<div class="copy m ${extra}"><span class="prompt">$</span><span class="txt">${e(text)}</span><button type="button" data-copy="${e(text)}">Copy</button></div>`;
}

const term = (title: string, lines: string) =>
	`<figure class="win term m"><div class="bar dark"><i class="r"></i><i class="y"></i><i class="g"></i><span>${title}</span></div><div class="tx">${lines}</div></figure>`;
const app = (right: string, inner: string, style = "") =>
	`<figure class="win app"${style ? ` style="${style}"` : ""}><div class="bar"><span class="m appname"><b>&gt;</b> AI Factory</span><span class="muted">optional</span><span class="muted right">${right}</span></div>${inner}</figure>`;
const tl = (html: string, cls = "") =>
	`<p class="tl${cls ? ` ${cls}` : ""}">${html}</p>`;
const dot = '<span class="dot">⏺</span>';

function moment(p: {
	n: string;
	tone: "g" | "o";
	kicker: string;
	title: string;
	text: string;
	stage: string;
}): string {
	return `<div class="mo ${p.tone}"><div class="mo-head"><span class="kick"><span class="num m">${p.n}</span><span class="m kicker">${p.kicker}</span></span><h3 class="m">${p.title}</h3><p>${p.text}</p></div><div class="stage">${p.stage}</div></div>`;
}

/** The home page. */
export function homePage(graphHtml: string): string {
	const hero = `<section class="hero wrap">
<div class="hero-text">
<h1 class="m">Your workflow, run by your coding agents.</h1>
<p class="lead">A feature request goes in, pull requests come out.<br>In between, a workflow: ours, yours, or one from the marketplace.</p>
<p class="sub">Claude Code orchestrates and talks to you; each step goes to a subagent of the coding agent you pick: Claude Code, OpenCode or Codex. Follow along in AI Factory, the optional desktop app. Every loop on the right is real: a failed check sends the task back to build, your test can send it back to the spec.</p>
<div class="ctas"><a href="#install" class="cta">Install factory →</a><a href="docs/" class="ghost">Read the docs</a></div>
</div>
<figure class="hero-graph"><p class="m prompt-line">$ factory graph --default</p><pre class="m graph">${graphHtml}</pre></figure>
</section>`;

	const m1 = moment({
		n: "01",
		tone: "g",
		kicker: "You ask",
		title: "One line, one dev environment per feature",
		text: 'factory creates a dev environment per feature: a branch and a git worktree for each repo of your stack, your <span class="m sm">.env</span> copied, your setup script run (a database of its own, for example). Run several features at once, with no conflicts; your own checkouts stay untouched.',
		stage:
			term(
				"claude · ~/code/demo",
				tl(
					'<span class="accent">&gt;</span> /factory "add a PDF export to the reports page"',
				) +
					tl(
						`${dot} Bash(factory start "add a PDF export to the reports page"`,
					) +
					tl('       --branch feat/pdf-export --title "PDF export")') +
					tl("  ⎿ task: demo · feat/pdf-export", "dim") +
					tl(
						"    worktrees: ~/.factory/worktrees/demo/feat-pdf-export/",
						"dim",
					) +
					tl("      web  api", "dim") +
					tl("    next: spec · agent spec", "dim") +
					tl(
						`${dot} Reading specs/ to follow your spec format<span class="cur">_</span>`,
					),
			) +
			app(
				"demo",
				`<div class="pad list"><p class="label">Open tasks</p>
<div class="row"><span class="m strong">PDF export</span><span class="badge ok"><i class="cur"></i>Agent working</span></div>
<div class="row"><span class="m">Dark mode</span><span class="badge wait"><i></i>Waiting for you</span></div>
<div class="row"><span class="m">CSV import</span><span class="badge neutral">reviews · round 2</span></div></div>`,
			),
	});

	const m2 = moment({
		n: "02",
		tone: "o",
		kicker: "You approve",
		title: "Check what you want. The agent gets the freedom you give it.",
		text: "The spec? The plan? The code? Your workflow says where you step in: approve every document, or only test the result, and leave the rest to the agent. Claude shows you each deliverable in Claude Code; with the AI Factory app it is rendered in full, the panel blinks orange and a notification calls you. Approve, or give feedback: Claude reworks it and resumes by itself.",
		stage:
			term(
				"claude · ~/code/demo",
				tl(`${dot} Write(specs/feat-pdf-export/spec.md)`) +
					tl("  ⎿ problem, goals, AC-1 … AC-7", "dim") +
					tl(`${dot} Bash(factory done)`) +
					tl("  ⎿ next: spec-validation · human approve", "dim") +
					tl(
						`${dot} Bash(factory wait) <span class="dim">in background</span>`,
					) +
					tl(
						'  ⎿ waiting for your answer in factory ui<span class="cur">_</span>',
						"dim",
					),
			) +
			app(
				"demo · PDF export",
				`<div class="pad stack"><div class="needs ask">
<svg width="30" height="40" viewBox="0 0 48 64" aria-hidden="true"><g fill="none" stroke="#ff6032" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="24" cy="12" r="8"></circle><path d="M24 20v22M24 42l-9 18M24 42l9 18M24 27l-11 11M24 27l9-3l5-13"></path></g></svg>
<div class="grow"><p class="label warn">Waiting for you</p><p class="m strong">Approve the spec</p></div>
<span class="mini primary">Approve</span><span class="mini soft">Feedback</span></div>
<div class="doc"><span class="m strong">spec.md</span><span><b>Problem.</b> Users copy report tables by hand into slides.</span><span><b>AC-1.</b> An Export PDF button on the reports page downloads the current view.</span><span><b>AC-2.</b> The PDF keeps the filters shown on screen.</span><span class="muted">AC-3 … AC-7 · edge cases · open questions</span></div></div>`,
				"flex-grow:1.3",
			) +
			`<div role="note" class="toast"><span class="m toast-icon">&gt;_</span><span><b>AI Factory</b><br>PDF export waits for you: spec-validation</span></div>`,
	});

	const m3 = moment({
		n: "03",
		tone: "g",
		kicker: "Claude builds, your checks decide",
		title: "It fails, it fixes, it passes. Without you.",
		text: "Failing tests first, then the code. After each build, your control script and the code reviews run; a fail sends the task back to build with the report, round after round, by itself. You are not called until the result passes your checks, or after too many failed rounds in a row.",
		stage:
			term(
				"claude · feat-pdf-export",
				tl(`${dot} Bash(bun test)`) +
					tl(
						'  ⎿ <span class="bad">7 fail</span> · 0 pass  tests written, no code yet',
						"dim",
					) +
					tl(`${dot} Update(web/src/reports/export-pdf.ts)`) +
					tl(`${dot} Bash(factory done)`) +
					tl(
						'  ⎿ control: <span class="bad">fail</span> · 2 lint errors → build',
						"dim",
					) +
					tl(`${dot} Bash(factory done)`) +
					tl(
						'  ⎿ control: <span class="good">pass</span> · reviews: round 1, high',
						"dim",
					) +
					tl(
						'  ⎿ reviews: <span class="good">pass</span> · next: test-plan<span class="cur">_</span>',
						"dim",
					),
			) +
			app(
				"demo · PDF export",
				`<div class="pad grid2">
<div class="doc"><span class="strong">Plan · 6/6</span><span><b class="ok-mark">✓</b> PDF renderer</span><span><b class="ok-mark">✓</b> Export button</span><span><b class="ok-mark">✓</b> Filters in the PDF</span><span class="muted">+ 3 more</span></div>
<div class="doc"><span class="strong">Reviews · round 1</span><span class="row"><span class="m">full tests</span><b class="ok-mark">pass</b></span><span class="row"><span class="m">/code-review high</span><b class="ok-mark">pass</b></span><span class="row"><span class="m">control</span><b class="ok-mark">pass · run 2</b></span></div>
<div class="doc span2 row"><span><b class="strong">Changes</b> · web +214 −12 · api +88 −3</span><span>Tokens and API cost, per step</span></div></div>`,
				"flex-grow:1.2",
			),
	});

	const m4 = moment({
		n: "04",
		tone: "o",
		kicker: "You test, PRs open",
		title: "A test plan, a running stack, one PR per repo",
		text: "Claude starts the task's own stack from the worktrees and hands you a test plan. Report a bug and it goes back to build or to the spec; approve and the PRs open, each linking to the others.",
		stage:
			app(
				"demo · PDF export",
				`<div class="pad stack"><div class="doc"><span class="m strong">test-plan.md</span>
<span><b class="ok-mark">✓</b> <b>TP-1</b> Open Reports, click Export PDF: the file holds the current view (AC-1)</span>
<span><b class="ok-mark">✓</b> <b>TP-2</b> Filter by month, then export: the PDF shows the filter (AC-2)</span>
<span class="muted">☐ TP-3 … TP-6</span>
<span class="muted">Stack: <span class="m link">http://localhost:5181</span></span></div>
<div class="btns"><span class="mini primary">Approve</span><span class="mini soft">Report a bug</span></div></div>`,
				"flex-grow:1.2",
			) +
			term(
				"claude · feat-pdf-export",
				tl(`${dot} You approved the human test.`) +
					tl(`${dot} Bash(gh pr create … ) <span class="dim">web</span>`) +
					tl(`${dot} Bash(gh pr create … ) <span class="dim">api</span>`) +
					tl(`${dot} Bash(factory done --pr … --pr …)`) +
					tl('  ⎿ <span class="good">done</span> · 2 pull requests', "dim") +
					tl("    demo/web#41  demo/api#17", "dim"),
			),
	});

	const body = `<section class="band"><div class="wrap col">
<p class="eyebrow">One task, start to finish</p>
<h2 class="m h2">Four moments. Claude does the work in between.</h2>
<p class="intro">Everything below works in Claude Code alone. The AI Factory windows show the optional app, for when you want the specs and what waits for you on a screen of their own.</p>
${m1}${m2}${m3}${m4}
</div></section>

<section class="wrap col section">
<h2 class="m h2">One orchestrator, the coding agents you choose</h2>
<p class="intro">The Claude Code session you talk to runs the loop. <span class="m sm">factory run</span> hands each step to a headless subagent: <span class="m sm">claude -p</span>, <span class="m sm">opencode run</span> or <span class="m sm">codex exec</span>, picked per agent of your workflow. Have Claude Code write the spec and OpenCode write the code, on a free model if you like.</p>
<div class="two">
<div class="choice"><span class="m icon dark">?</span><h3 class="m">Questions come back to you</h3>
<ul><li>A subagent that needs you runs <span class="m sm">factory ask</span> and waits.</li><li>Claude puts the question to you and passes your answer on.</li><li>Or answer it in the app, in the orange panel.</li></ul></div>
<div class="choice green"><span class="m icon light">&gt;_</span><h3 class="m">Every step in plain sight</h3>
<ul><li>Each subagent's output streams to a log.</li><li><span class="m sm">factory log</span> and the app show where it stands.</li><li>A failed subagent stops the run with the end of its log; the step stays open.</li></ul></div>
</div>
</section>

<section class="wrap col section">
<h2 class="m h2">Claude Code alone, or with the app</h2>
<p class="intro">The app is optional. factory works entirely in Claude Code; AI Factory adds a screen for reading and deciding.</p>
<div class="two">
<div class="choice"><span class="m icon dark">&gt;_</span><h3 class="m">Claude Code only <span class="soft-title">(desktop or CLI)</span></h3>
<ul><li>Install the CLI and the skills, type <span class="m sm">/factory</span>.</li><li>Claude shows you each spec, plan and test plan in the chat.</li><li>Approve or give feedback by answering Claude.</li><li><span class="m sm">factory status</span> tells you where each task stands.</li></ul></div>
<div class="choice green"><span class="m icon light">AI</span><h3 class="m">Claude Code <span class="soft-title">(desktop or CLI)</span> + Factory UI</h3>
<ul><li>A native app for macOS and Linux, connected to your Claude Code sessions.</li><li>Specs, plans and test plans rendered in full, with the changes in each worktree.</li><li>An orange panel and a notification when a task waits for you.</li><li>Approve or send feedback in one click: Claude resumes by itself.</li><li>Review rounds, history and API cost of every task.</li></ul>
<p class="note">Prefer a browser tab? <span class="m">factory ui</span> serves the same dashboard.</p></div>
</div>
</section>

<section id="install" class="wrap section">
<div class="install">
<h2 class="m h2">Install</h2>
<p>The CLI, the Claude Code skills and the AI Factory app, with no admin rights. macOS and Linux; needs the GitHub CLI, signed in.</p>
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

/** The marketplace page: one card per workflow, the details in a dialog. */
export function marketplacePage(entries: WorkflowEntry[], now: Date): string {
	const hero = `<section class="hero wrap market-hero">
<div class="hero-text"><h1 class="m">Workflow marketplace</h1>
<p class="lead">Workflows shared on GitHub by teams who use factory. Pick one, add it to your project in one command, or start from it to write yours.</p></div>
<div class="facts"><span><b class="m count">${entries.length}</b> workflows</span>
<span>Found on GitHub by the topic <span class="m accent">software-factory-workflow</span></span>
<span>Refreshed twice a day · last refresh ${utc(now)}</span></div>
</section>`;

	const cards = entries
		.map((w, i) => {
			const search = [w.title, w.repo, w.description, w.readme]
				.join(" ")
				.toLowerCase();
			const action = w.command
				? copyBox(w.command, "small")
				: '<div class="copy small plain"><span class="txt">Built in: projects without a workflow of their own use it, no command needed.</span></div>';
			return `<article class="card" data-index="${i}" data-stars="${w.stars}" data-updated="${e(w.updated)}" data-pinned="${w.command ? 0 : 1}" data-search="${e(search)}">
<h2 class="m card-title"><button type="button" data-open="${i}">${e(w.title)}</button></h2>
<span class="m repo">${e(w.repo)}</span>
<p class="desc">${e(w.description || w.readme)}</p>
<span class="muted small-text">${w.steps} steps</span>
${action}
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
		description:
			"Workflows for factory shared on GitHub: add one to your project in one command.",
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
