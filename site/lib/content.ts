const REPO = "https://github.com/Better-call-Regis/ai-software-factory";

export interface Post {
	slug: string;
	title: string;
	/** YYYY-MM-DD */
	date: string;
	summary: string;
	markdown: string;
}

function markdownHtml(markdown: string): string {
	return Bun.markdown.html(markdown, { headings: { ids: true } });
}

/** Links relative to the repo point to GitHub: the site does not hold the repo's files. */
function repoLinks(html: string): string {
	return html.replace(
		/href="(?!https?:|#|mailto:|\.\.\/)(?:\.\/)?([^"]*)"/g,
		(_, p) =>
			p.endsWith("/")
				? `href="${REPO}/tree/main/${p}"`
				: `href="${REPO}/blob/main/${p}"`,
	);
}

/**
 * The docs page: the README's sections (everything from its first `##`),
 * with a table of contents of those sections.
 */
export function readmeDocs(readme: string): {
	toc: { id: string; title: string }[];
	html: string;
} {
	const start = readme.search(/^## /m);
	const body = start < 0 ? "" : readme.slice(start);
	const html = repoLinks(markdownHtml(body));
	const toc = [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map((m) => ({
		id: m[1] ?? "",
		title: (m[2] ?? "").replace(/<[^>]+>/g, ""),
	}));
	return { toc, html };
}

/** A blog post: a Markdown file with title, date and summary in its front matter. */
export function parsePost(file: string, text: string): Post {
	const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
	const meta: Record<string, string> = {};
	for (const line of (m?.[1] ?? "").split("\n")) {
		const kv = line.match(/^(\w+):\s*(.*)$/);
		if (kv?.[1]) meta[kv[1]] = (kv[2] ?? "").trim();
	}
	if (!meta.title || !meta.date) {
		throw new Error(`${file}: the front matter needs title and date`);
	}
	return {
		slug: file.replace(/\.md$/, ""),
		title: meta.title,
		date: meta.date,
		summary: meta.summary ?? "",
		markdown: m?.[2] ?? "",
	};
}

/** The HTML of a post's body. */
export function blogPost(post: Post): string {
	return repoLinks(markdownHtml(post.markdown));
}
