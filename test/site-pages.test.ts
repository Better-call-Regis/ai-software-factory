import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../site/build";
import { blogPost, parsePost, readmeDocs, siteDocs } from "../site/lib/content";
import type { WorkflowEntry } from "../site/lib/marketplace";
import {
	ASKS,
	blogIndexPage,
	blogPostPage,
	coloredGraph,
	docsPage,
	escapeHtml,
	homePage,
	marketplacePage,
} from "../site/lib/pages";
import { tmp } from "./helpers";

const entry = (over: Partial<WorkflowEntry> = {}): WorkflowEntry => ({
	title: "strict-review",
	repo: "team-a/factory-workflow-strict-review",
	url: "https://github.com/team-a/factory-workflow-strict-review",
	description: "Extra reviews",
	stars: 3,
	updated: "2026-12-10T08:00:00Z",
	steps: 2,
	graph: "┌─┐\n│ a │\n└─┘\n ▼",
	types: ["agent", "human"],
	files: ["process.yaml"],
	readme: "Two more reviews.",
	command:
		"factory workflow https://github.com/team-a/factory-workflow-strict-review.git",
	...over,
});

describe("escapeHtml", () => {
	test("escapes the five HTML characters", () => {
		expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
			"&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
		);
	});
});

describe("coloredGraph", () => {
	test("colors the three box lines of each step by its type", () => {
		const graph = [
			"┌──┐",
			"│a │",
			"└┬─┘",
			" ▼",
			"┌──┐",
			"│b │",
			"└──┘",
			" ▼",
			"done",
		].join("\n");
		const html = coloredGraph(graph, ["agent", "human"]);
		expect(html.split("\n")[0]).toBe("┌──┐");
		expect(html.split("\n")[4]).toBe('<span class="g-human">┌──┐</span>');
		expect(html.split("\n")[8]).toBe("done");
	});
});

describe("logo", () => {
	test("rolls AI, Open, Agnostic, Augmented and Local without end, with no Your", () => {
		const html = homePage();
		const logo = html.slice(
			html.indexOf('class="logo'),
			html.indexOf("</a>", html.indexOf('class="logo')),
		);
		expect(logo).toContain('<span class="roll" aria-hidden="true">');
		const words = [...logo.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);
		expect(words).toEqual([
			"AI",
			"Open",
			"Agnostic",
			"Augmented",
			"Local",
			"AI",
			"Software factory",
		]);
		expect(logo).toContain('<span class="sr">AI</span>');
	});
});

describe("hero", () => {
	test("shows Claude Code orchestrating one feature, then OpenCode, Codex and Claude Code in turn", () => {
		const html = homePage();
		const hero = html.slice(
			html.indexOf('class="hero '),
			html.indexOf("</section>"),
		);
		expect(hero).not.toContain("factory graph --default");
		expect(hero).toContain('class="scene"');
		expect(hero).toContain('class="lane orch');
		const subagents = [
			...hero.matchAll(
				/class="lane sub[^"]*".*?<span class="cmd">([^<]*)<\/span>/g,
			),
		].map((m) => m[1]);
		expect(subagents).toEqual(["OpenCode", "Codex", "Claude Code"]);
		for (const command of [
			"opencode run",
			"codex exec",
			"claude -p",
			"gh pr create",
		])
			expect(hero).not.toContain(command);
		const pr = hero.slice(hero.indexOf('class="lane script'));
		expect(pr).toContain("PR");
		expect(pr).toContain("script");
		// the green "script" takes the agent's place: no "no agent"
		expect(pr).toContain('<span class="cmd">script</span>');
		expect(pr).toContain('<div class="does">opens the PR</div>');
		expect(pr).not.toContain("no agent");
		// each card has a place for its tick or cross, filled by site.js
		expect(
			[
				...hero.matchAll(
					/<span class="mark" aria-hidden="true"><\/span><\/div>/g,
				),
			].length,
		).toBe(4);
		expect(hero).toMatch(/class="loop"[^>]*>[^<]*fail/);
		expect(hero).toContain(
			'data-play="spec build review:fail build review pr"',
		);
	});
});

describe("hero text and agent picker", () => {
	const hero = () => {
		const html = homePage();
		return html.slice(html.indexOf('class="hero '), html.indexOf("</section>"));
	};
	test("says it simply: just ask, the factory builds it through a workflow that keeps the code clean", () => {
		const h = hero();
		expect(h).toContain('Just <span class="ask-from">ask</span>.');
		expect(h).toContain("Model-agnostic");
		expect(h).toContain("<b>Model-agnostic:</b><br>");
		expect(h).toContain('<h1 class="m"><span class="ask-row">');
		expect(h).not.toContain("Read the docs");
		expect(h).not.toContain('class="ctas"');
		expect(h).not.toContain("One request in");
		expect(h).not.toContain("Follow along in AI Factory");
	});
	test("ends with an arrow that leads to the next screen", () => {
		const html = homePage();
		expect(hero()).toContain(
			'<a class="scroll-down" href="#how" aria-label="Scroll down to how it works">',
		);
		expect(html).toContain('<div class="screen" id="how">');
	});
	test("lets the visitor pick an agent from the Model-agnostic line, with links, Claude Code by default", () => {
		const h = hero();
		expect(h).not.toContain("Choose your coding agents");
		expect(h).not.toContain("<button");
		const sub = h.slice(h.indexOf('<p class="sub">'), h.indexOf("</p>"));
		const picks = [
			...sub.matchAll(
				/<a href="#" class="pick-agent t-([a-z]+)" data-agent="([a-z]+)"(?: aria-current="true")?>([^<]+)<\/a>/g,
			),
		];
		expect(picks.map((m) => [m[2], m[3]])).toEqual([
			["claude", "Claude Code"],
			["codex", "Codex"],
			["opencode", "OpenCode"],
			["all", "together"],
		]);
		expect(
			picks.filter((m) => m[0].includes("aria-current")).map((m) => m[2]),
		).toEqual(["claude"]);
	});
});

/** A CSS rule of the site's stylesheet, with the at-rules (`@media`, `@container`…) it sits in. */
type CssRule = { selectors: string[]; body: string; at: string[] };

/** Splits a stylesheet into its rules; enough for the site's own CSS (no nesting inside rules). */
function cssRules(css: string): CssRule[] {
	const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
	const rules: CssRule[] = [];
	const stack: string[] = [];
	let start = 0;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (c === "{") {
			const prelude = src.slice(start, i).trim();
			if (prelude.startsWith("@")) {
				stack.push(prelude);
				start = i + 1;
			} else {
				const end = src.indexOf("}", i);
				rules.push({
					selectors: prelude.split(",").map((s) => s.trim()),
					body: src.slice(i + 1, end),
					at: [...stack],
				});
				i = end;
				start = end + 1;
			}
		} else if (c === "}") {
			stack.pop();
			start = i + 1;
		} else if (c === ";") {
			start = i + 1;
		}
	}
	return rules;
}

/** The value of a declaration in a rule body, or undefined. */
function prop(body: string, name: string): string | undefined {
	return body
		.match(new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+)`))?.[1]
		?.trim();
}

/** WCAG contrast ratio between two `#rrggbb` colours. */
function contrast(a: string, b: string): number {
	const lum = (hex: string) => {
		const [r, g, bl] = [1, 3, 5].map((i) => {
			const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (bl ?? 0);
	};
	const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
	return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe("floating words after Just ask.", () => {
	const root = join(import.meta.dir, "..");
	const css = () => readFileSync(join(root, "site/assets/site.css"), "utf8");
	const js = () => readFileSync(join(root, "site/assets/site.js"), "utf8");
	const rules = () => cssRules(css());
	const hero = () => {
		const html = homePage();
		return html.slice(html.indexOf('class="hero '), html.indexOf("</section>"));
	};
	const h1 = () => {
		const h = hero();
		return h.slice(h.indexOf("<h1"), h.indexOf("</h1>") + 5);
	};
	const WORDS: [string, string][] = [
		["feature", "a feature"],
		["audit", "an audit"],
		["fix", "a bug fix"],
	];
	const TOKENS = ["#44d895", "#8fb4ff", "#ff9a76", "#ff6032", "#f5d76e"];
	const colourOf = (kind: string) =>
		rules()
			.filter((r) => r.at.length === 0 && r.selectors.includes(`.w-${kind}`))
			.map((r) => prop(r.body, "color"))
			.find(Boolean);

	test("shows a feature, an audit and a bug fix right after Just ask., before the rest of the title", () => {
		const title = h1();
		expect(ASKS).toEqual(WORDS);
		const kinds = [
			...title.matchAll(/<span class="ask-kind w-([a-z]+)">([^<]+)<\/span>/g),
		].map((m) => [m[1], m[2]]);
		expect(kinds).toEqual(WORDS);
		const ask = title.indexOf('Just <span class="ask-from">ask</span>.');
		expect(ask).toBeGreaterThan(-1);
		expect(title.indexOf("a feature")).toBeGreaterThan(ask);
		expect(title.indexOf("The factory builds&nbsp;it.")).toBeGreaterThan(
			title.indexOf("a bug fix"),
		);
	});

	test("gives each word its own colour from the site's palette, never white", () => {
		const colours = WORDS.map(([k]) => colourOf(k));
		expect(new Set(colours).size).toBe(3);
		for (const c of colours) {
			expect(TOKENS).toContain(c ?? "");
			expect(c ?? "").not.toMatch(/^#f{3}(f{3})?$/i);
		}
	});

	test("keeps each word readable on the hero's lightest green (at least 4.5:1)", () => {
		for (const [k] of WORDS) {
			const c = colourOf(k) ?? "#000000";
			expect(contrast(c, "#0e4a37")).toBeGreaterThanOrEqual(4.5);
		}
	});

	test("reads the title as one plain sentence to a screen reader", () => {
		const text = h1()
			.replace(/<(\w+)[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g, "")
			.replace(/<[^>]+>/g, "")
			.replace(/&nbsp;/g, " ")
			.replace(/\s+/g, " ")
			.trim();
		expect(text).toBe(
			"Just ask. a feature, an audit, a bug fix. The factory builds it.",
		);
	});

	test("holds one empty, hidden SVG for the curves", () => {
		const h = hero();
		expect(h.match(/<svg class="ask-links"/g)?.length).toBe(1);
		expect(h).toContain(
			'<svg class="ask-links" aria-hidden="true" focusable="false"></svg>',
		);
	});

	test("does not make the words links or buttons", () => {
		const title = h1();
		const asks = title.slice(
			title.indexOf('class="asks"'),
			title.indexOf('<svg class="ask-links"'),
		);
		expect(asks).toContain("a bug fix");
		expect(asks).not.toContain("<a");
		expect(asks).not.toContain("<button");
		expect(asks).not.toContain("tabindex");
	});

	test("floats the words only without reduced motion, each on its own timing", () => {
		const all = rules();
		const anim = all.filter(
			(r) =>
				r.selectors.some((s) => s.includes(".ask-kind")) &&
				/(^|[;\s])animation(-[a-z]+)?\s*:/.test(r.body),
		);
		expect(anim.length).toBeGreaterThan(0);
		for (const r of anim) {
			expect(
				r.at.some((a) => a.includes("prefers-reduced-motion: no-preference")),
			).toBe(true);
		}
		const seconds = (v?: string) => v?.match(/(\d+(?:\.\d+)?)s\b/)?.[1];
		const base = seconds(
			prop(
				anim.find((r) => r.selectors.includes(".ask-kind"))?.body ?? "",
				"animation",
			),
		);
		const durations = WORDS.map(([k]) => {
			const own = anim.find((r) => r.selectors.includes(`.ask-kind.w-${k}`));
			return seconds(prop(own?.body ?? "", "animation-duration")) ?? base;
		});
		expect(base).toBeDefined();
		expect(new Set(durations).size).toBe(3);
	});

	test("sets the word colours outside any media or container query, so they show without script", () => {
		for (const [k] of WORDS) expect(colourOf(k)).toBeDefined();
	});

	test("puts the words on a wrapping row and hides the curves when the text column is narrow", () => {
		const all = rules();
		const narrow = all.filter((r) =>
			r.at.some((a) => /^@container\s*\(max-width:\s*559px\)/.test(a)),
		);
		const links = narrow.find((r) => r.selectors.includes(".ask-links"));
		expect(prop(links?.body ?? "", "display")).toBe("none");
		const asks = narrow.find((r) => r.selectors.includes(".asks"));
		expect(prop(asks?.body ?? "", "flex-direction")).toBe("row");
		expect(prop(asks?.body ?? "", "flex-wrap")).toBe("wrap");
		const column = all.find(
			(r) => r.at.length === 0 && r.selectors.includes(".hero.home .hero-text"),
		);
		expect(prop(column?.body ?? "", "container-type")).toBe("inline-size");
	});

	test("shrinks the title on phones, never above 62px, and keeps builds it. together", () => {
		const phone = rules().find(
			(r) =>
				r.at.some((a) => /^@media\s*\(max-width:\s*599px\)/.test(a)) &&
				r.selectors.includes(".hero.home h1"),
		);
		const size = prop(phone?.body ?? "", "font-size") ?? "";
		const clamp = size.match(/^clamp\(.*,\s*(\d+)px\)$/);
		expect(clamp).not.toBeNull();
		expect(Number(clamp?.[1])).toBeLessThanOrEqual(62);
		expect(h1()).toContain("builds&nbsp;it.");
	});

	test("drops the captions above the scene", () => {
		const h = hero();
		expect(h).not.toContain("<figcaption");
		expect(h).not.toContain("Start with one feature.");
		expect(h).not.toContain("Then go fast");
		expect(h).not.toContain("v-par");
		expect(h).not.toContain("not-par");
		const source = css();
		expect(source).not.toMatch(/\.hero-3d\s+figcaption/);
		expect(source).not.toContain(".v-par");
		expect(source).not.toContain(".not-par");
		expect(source).not.toContain("data-view");
	});

	test("says the marketplace in one sentence and keeps Model-agnostic", () => {
		const h = hero();
		expect(h).toContain(
			'<p class="sub">The best product builders’ agents and workflows are on the <a href="marketplace/">community marketplace</a>.</p>',
		);
		expect(h).not.toContain("Workflow-agnostic");
		expect(h).toContain('<p class="sub"><b>Model-agnostic:</b><br>');
	});

	test("draws the curves from site.js, only on the home row and with motion allowed", () => {
		const source = js();
		expect(() => new Function(source)).not.toThrow();
		expect(source).toContain('querySelector(".ask-row")');
		expect(source).toContain('".ask-links"');
		expect(source).toMatch(/if \(!row\b[^)]*\) return;/);
		expect(source).toContain("prefers-reduced-motion: reduce");
		expect(source).not.toContain("html.still");
		expect(source).not.toContain('classList.contains("still")');
		expect(source).not.toMatch(/\bview\(/);
		expect(source).not.toContain("dataset.view");
	});
});

describe("below the hero", () => {
	const body = () => {
		const html = homePage();
		return html.slice(html.indexOf("<main>"), html.indexOf('id="install"'));
	};
	test("each section is a screen of its own, the install box included, for the scroll to stop on", () => {
		const html = homePage();
		const screens = [...html.matchAll(/class="[^"]*\bscreen\b[^"]*"/g)];
		expect(screens.length).toBe(4);
		expect(html).toMatch(/<section id="install" class="[^"]*\bscreen\b/);
	});
	test("each screen but the last ends with an arrow to the next one", () => {
		const html = homePage();
		const arrows = [
			...html.matchAll(/<a class="scroll-down[^"]*" href="#([a-z]+)"/g),
		].map((m) => m[1]);
		expect(arrows).toEqual(["how", "does", "workflow", "install"]);
		for (const id of ["how", "does", "workflow"])
			expect(html).toContain(`<div class="screen" id="${id}">`);
	});
	test("the first sentence fits on one line: no hard break in it", () => {
		expect(body()).toContain(
			'One sentence after <span class="m sm">/factory</span>. No spec to write first, no branch to create, no prompt to tune.',
		);
	});
	test("every terminal is a Claude Code session: its name, a prompt box, no shell prompt", () => {
		const b = body();
		const terms = [
			...b.matchAll(/<figure class="win term cc m">(.*?)<\/figure>/g),
		].map((m) => m[1]);
		expect(terms.length).toBe(4);
		for (const t of terms) {
			expect(t).toContain('<span class="cc-name">✻ Claude Code</span>');
			expect(t).toContain('<div class="cc-input">');
			expect(t).toContain("? for shortcuts");
			expect(t).not.toContain('<span class="accent">$</span>');
		}
		expect(b).toContain('<span class="bang">!</span> factory --init');
	});
	test("three sections: what you do, what the factory does, which workflow", () => {
		const b = body();
		const kickers = [
			...b.matchAll(/<span class="m kicker">([^<]*)<\/span>/g),
		].map((m) => m[1]);
		expect(kickers).toEqual([
			"What you do",
			"What the factory does",
			"Which workflow",
		]);
		expect(b).not.toContain("Four moments");
	});
	test("the factory works in a clean worktree, follows the workflow, and asks only where the workflow says so", () => {
		const b = body();
		expect(b).toContain("worktree");
		expect(b).toContain("follows the workflow");
		expect(b).toContain("where the workflow says so");
	});
	test("a default workflow, the marketplace, or your own", () => {
		const b = body();
		expect(b).toContain("default workflow");
		expect(b).toContain('href="marketplace/"');
		expect(b).toContain("/factory-process");
	});
});

describe("hero background", () => {
	test("the home hero holds a decorative layer for the waves, hidden from screen readers", () => {
		expect(homePage()).toContain(
			'<div class="waves" aria-hidden="true"></div>',
		);
	});
});

describe("header", () => {
	test("the logo and the menu sit in a header of their own, outside the hero, so they can stay at the top", () => {
		const html = homePage();
		const header = html.slice(
			html.indexOf('<header class="masthead">'),
			html.indexOf("</header>"),
		);
		expect(header).toContain('class="logo');
		expect(header).toContain('class="links"');
		expect(header).toContain("Install the best open-source software factory");
		expect(header).not.toContain('class="hero');
		expect(html.indexOf("</header>")).toBeLessThan(
			html.indexOf('<div class="top">'),
		);
	});
});

describe("footer", () => {
	test("credits Bettercallregis, not Diag n'Grow", () => {
		const html = homePage();
		const footer = html.slice(html.indexOf("<footer"));
		expect(footer).toContain("by Bettercallregis");
		expect(html).not.toContain("Diag n'Grow");
	});
});

describe("menu", () => {
	test("lists the marketplace, then the docs, then the blog", () => {
		const html = homePage();
		const links = html.slice(html.indexOf('<div class="links">'));
		const at = (href: string) => links.indexOf(`href="${href}"`);
		expect(at("marketplace/")).toBeGreaterThan(-1);
		expect(at("marketplace/")).toBeLessThan(at("docs/"));
		expect(at("docs/")).toBeLessThan(at("blog/"));
	});
});

describe("menu: the GitHub link", () => {
	const REPO_URL = "https://github.com/Better-call-Regis/ai-software-factory";
	const root = join(import.meta.dir, "..");
	/** The `.links` div of a page, up to its closing tag. */
	const menu = (html: string) => {
		const start = html.indexOf('<div class="links">');
		return html.slice(start, html.indexOf("</div>", start) + "</div>".length);
	};
	/** The last `<a>…</a>` of the menu. */
	const lastLink = (html: string) => {
		const m = menu(html);
		const start = m.lastIndexOf("<a ");
		return m.slice(start, m.indexOf("</a>", start) + "</a>".length);
	};
	const openTag = (a: string) => a.slice(0, a.indexOf(">") + 1);
	const post = parsePost(
		"hello.md",
		"---\ntitle: Hello\ndate: 2026-12-18\nsummary: First.\n---\n\nHi.\n",
	);
	const pages: [string, string, string | null][] = [
		["home", homePage(), null],
		[
			"marketplace",
			marketplacePage([entry()], new Date("2026-12-18T06:00:00Z")),
			"marketplace/",
		],
		["docs", docsPage({ toc: [], html: "<p>x</p>" }), "docs/"],
		["blog index", blogIndexPage([post]), "blog/"],
		["blog post", blogPostPage(post, blogPost(post)), "blog/"],
	];

	test("comes after the blog, last in the menu, before the Install button", () => {
		const m = menu(homePage());
		expect(m).toContain(`href="${REPO_URL}"`);
		expect(m.indexOf(`href="${REPO_URL}"`)).toBeGreaterThan(
			m.indexOf('href="blog/"'),
		);
		expect(openTag(lastLink(homePage()))).toContain(`href="${REPO_URL}"`);
		expect(m).not.toContain("btn-install");
		const html = homePage();
		expect(html.indexOf('class="btn-install"')).toBeGreaterThan(
			html.indexOf(`href="${REPO_URL}" class="gh"`),
		);
	});

	test("reads GitHub, with a decorative inline mark", () => {
		const a = lastLink(homePage());
		expect(a.replace(/<[^>]*>/g, "")).toBe("GitHub");
		const svg = a.slice(a.indexOf("<svg"), a.indexOf(">", a.indexOf("<svg")));
		expect(svg).toContain('aria-hidden="true"');
		expect(svg).toContain('focusable="false"');
		expect(a).toContain('fill="currentColor"');
		expect(menu(homePage())).not.toContain("<img");
	});

	test("opens in the same tab and is never the current page", () => {
		const tag = openTag(lastLink(homePage()));
		expect(tag).not.toContain("target=");
		expect(tag).not.toContain("aria-current");
	});

	for (const [name, html, current] of pages) {
		test(`is on the ${name} page, the current section still marked`, () => {
			const tag = openTag(lastLink(html));
			expect(tag).toContain(`href="${REPO_URL}"`);
			expect(tag).not.toContain("aria-current");
			if (current) {
				expect(menu(html)).toMatch(
					new RegExp(`href="(\\.\\./)+${current}" aria-current="page"`),
				);
				expect(menu(html).match(/aria-current="page"/g)).toHaveLength(1);
			}
		});
	}

	test("writes the repo URL once in the source, and keeps the footer link", () => {
		const src = readFileSync(join(root, "site/lib/pages.ts"), "utf8");
		const repoUrls = src.match(
			/https:\/\/github\.com\/Better-call-Regis\/ai-software-factory"/g,
		);
		expect(repoUrls).toHaveLength(1);
		const html = homePage();
		const footer = html.slice(html.indexOf("<footer"));
		expect(footer).toContain(`<a href="${REPO_URL}">GitHub</a>`);
	});

	test("sizes the mark to the text and hides it on phones", () => {
		const css = readFileSync(join(root, "site/assets/site.css"), "utf8");
		const mark = css.match(/\.links a\.gh \.gh-mark \{([^}]*)\}/);
		expect(mark?.[1]).toMatch(/width:\s*1em/);
		expect(mark?.[1]).toMatch(/height:\s*1em/);
		expect(css).toMatch(
			/@media \(max-width: 480px\) \{\s*\.links a\.gh \.gh-mark \{\s*display: none;/,
		);
		expect(css).not.toContain(".no-mark");
		expect(css).toMatch(/\.links a \{[^}]*color: #d6f6e7;/);
	});
});

describe("marketplacePage", () => {
	test("escapes what comes from the repos", () => {
		const html = marketplacePage(
			[entry({ title: "<script>alert(1)</script>", readme: "</script><b>" })],
			new Date("2026-12-18T06:00:00Z"),
		);
		expect(html).not.toContain("<script>alert(1)");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).not.toContain("</script><b>");
	});

	test("shows the count, the refresh date and one card per workflow", () => {
		const html = marketplacePage(
			[entry(), entry({ title: "ship-small", repo: "b/ship-small" })],
			new Date("2026-12-18T06:00:00Z"),
		);
		expect(html).toContain('<b class="m count">2</b> workflows');
		expect(html).toContain("18 Dec 2026, 06:00 UTC");
		expect(html.match(/<article class="card"/g)).toHaveLength(2);
		expect(html).toContain("factory workflow https://github.com/team-a/");
		expect(html).toContain("2 steps");
		expect(html).toContain(
			"/factory-process publish my workflow to the marketplace",
		);
	});

	test("shows the stars of each repo", () => {
		const html = marketplacePage(
			[entry({ stars: 0 }), entry({ stars: 1 }), entry({ stars: 12 })],
			new Date("2026-12-18T06:00:00Z"),
		);
		const cards = html.split('<article class="card"').slice(1);
		expect(cards[0]).toContain('aria-label="0 stars on GitHub"');
		expect(cards[1]).toContain('aria-label="1 star on GitHub"');
		expect(cards[1]).toContain("</svg>1</span>");
		expect(cards[2]).toContain('aria-label="12 stars on GitHub"');
		expect(cards[2]).toContain("</svg>12</span>");
	});
});

describe("readmeDocs", () => {
	test("renders the README sections after the intro, with a table of contents", () => {
		const docs = readmeDocs(
			"# factory\n\nIntro.\n\n## Install\n\nRun [it](install.sh).\n\n## Use\n\nSee [the default](workflows/default/) and [Use](#use).\n",
		);
		expect(docs.toc).toEqual([
			{ id: "install", title: "Install" },
			{ id: "use", title: "Use" },
		]);
		expect(docs.html).not.toContain("Intro.");
		expect(docs.html).toContain('id="install"');
		expect(docs.html).toContain(
			'href="https://github.com/Better-call-Regis/ai-software-factory/blob/main/install.sh"',
		);
		expect(docs.html).toContain(
			'href="https://github.com/Better-call-Regis/ai-software-factory/tree/main/workflows/default/"',
		);
		expect(docs.html).toContain('href="#use"');
	});
});

describe("siteDocs", () => {
	test("puts the reference before Contributing and links the two files within the page", () => {
		const docs = siteDocs(
			"# factory\n\n## Install\n\nSee [by hand](docs/reference.md#by-hand) and [all](docs/reference.md).\n\n## Contributing\n\nHi.\n",
			"# Reference\n\nRead the [README](../README.md).\n\n## By hand\n\nBack to [Install](../README.md#install), [default](../workflows/default/).\n",
		);
		expect(docs.toc.map((t) => t.id)).toEqual([
			"install",
			"by-hand",
			"contributing",
		]);
		expect(docs.html).toContain('<a href="#by-hand">by hand</a>');
		expect(docs.html).toContain('<a href="#by-hand">all</a>');
		expect(docs.html).toContain('<a href="#install">Install</a>');
		expect(docs.html).toContain(
			'href="https://github.com/Better-call-Regis/ai-software-factory/tree/main/workflows/default/"',
		);
	});

	test("the README and the reference link only to sections and files that exist", () => {
		const root = join(import.meta.dir, "..");
		const read = (f: string) => readFileSync(join(root, f), "utf8");
		const { html } = siteDocs(read("README.md"), read("docs/reference.md"));
		const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
		expect(new Set(ids).size).toBe(ids.length);
		for (const [, id] of html.matchAll(/href="#([^"]+)"/g))
			expect(ids).toContain(id);
		for (const [, path] of html.matchAll(
			/ai-software-factory\/(?:blob|tree)\/main\/([^"#]+)/g,
		))
			expect(existsSync(join(root, path ?? ""))).toBe(true);
		for (const [, path] of read("README.md").matchAll(
			/!\[[^\]]*\]\(([^)]+)\)/g,
		))
			expect(existsSync(join(root, path ?? ""))).toBe(true);
	});
});

describe("blog posts", () => {
	test("read their title, date and summary from the front matter", () => {
		const post = parsePost(
			"presets-are-workflows.md",
			"---\ntitle: Presets are now workflows\ndate: 2026-12-18\nsummary: One word for one thing.\n---\n\nBody **text**.\n",
		);
		expect(post.slug).toBe("presets-are-workflows");
		expect(post.title).toBe("Presets are now workflows");
		expect(post.date).toBe("2026-12-18");
		expect(post.summary).toBe("One word for one thing.");
		expect(blogPost(post)).toContain("<strong>text</strong>");
	});

	test("carry their Article structured data", () => {
		const post = parsePost(
			"why.md",
			"---\ntitle: Why </script> factory\ndate: 2026-12-18\nsummary: Short.\n---\n\nBody.\n",
		);
		const html = blogPostPage(post, blogPost(post));
		const match = html.match(
			/<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
		);
		expect(match).not.toBeNull();
		const data = JSON.parse(match?.[1] ?? "{}");
		expect(data).toMatchObject({
			"@context": "https://schema.org",
			"@type": "Article",
			headline: "Why </script> factory",
			description: "Short.",
			datePublished: "2026-12-18",
			author: { "@type": "Organization", name: "Bettercallregis" },
			publisher: { "@type": "Organization", name: "Bettercallregis" },
		});
		expect(html.indexOf("ld+json")).toBeLessThan(html.indexOf("</head>"));
	});

	test("refuse a post without a title or a date", () => {
		expect(() => parsePost("x.md", "no front matter")).toThrow(
			/x.md: the front matter needs title and date/,
		);
	});
});

describe("buildSite", () => {
	test("writes the home, the marketplace, the docs and the blog", async () => {
		const out = join(tmp(), "out");
		const blog = join(tmp(), "blog");
		mkdirSync(blog);
		writeFileSync(
			join(blog, "hello.md"),
			"---\ntitle: Hello\ndate: 2026-12-18\nsummary: First.\n---\n\nHi.\n",
		);
		const result = await buildSite({
			out,
			blogDir: blog,
			workflows: [entry()],
			now: new Date("2026-12-18T06:00:00Z"),
		});
		for (const f of [
			"index.html",
			"site.css",
			"site.js",
			"marketplace/index.html",
			"docs/index.html",
			"blog/index.html",
			"blog/hello/index.html",
			"workflows.json",
			".nojekyll",
		]) {
			expect(existsSync(join(out, f))).toBe(true);
		}
		const home = readFileSync(join(out, "index.html"), "utf8");
		expect(home).toContain('href="site.css"');
		expect(home).toContain('class="scene"');
		expect(home).toContain('<span class="ask-row">');
		expect(readFileSync(join(out, "site.js"), "utf8")).toContain(".ask-links");
		expect(readFileSync(join(out, "site.css"), "utf8")).toContain(".ask-links");
		expect(home).toContain(
			"curl -fsSL https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/install.sh | sh",
		);
		expect(home).not.toContain("gh release download");
		const market = readFileSync(join(out, "marketplace/index.html"), "utf8");
		expect(market).toContain('href="../site.css"');
		expect(market).not.toContain(">default<");
		expect(market).toContain('<b class="m count">1</b> workflows');
		expect(market).toContain(">strict-review<");
		expect(readFileSync(join(out, "blog/hello/index.html"), "utf8")).toContain(
			'href="../../site.css"',
		);
		const gh =
			'<a href="https://github.com/Better-call-Regis/ai-software-factory" class="gh">';
		for (const f of [
			"index.html",
			"marketplace/index.html",
			"blog/hello/index.html",
		]) {
			const page = readFileSync(join(out, f), "utf8");
			const links = page.slice(
				page.indexOf('<div class="links">'),
				page.indexOf("</div>", page.indexOf('<div class="links">')),
			);
			expect(links).toContain(gh);
		}
		expect(result.pages).toBe(5);
	});
});
