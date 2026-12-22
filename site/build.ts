/**
 * Builds the website into a folder of static files, for GitHub Pages.
 *
 *   bun site/build.ts [--out dist/site] [--fetch]
 *
 * --fetch lists the marketplace workflows from GitHub (GITHUB_TOKEN raises the
 * rate limit); without it, the marketplace shows the default workflow alone.
 */
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { blogPost, parsePost, siteDocs } from "./lib/content";
import {
	defaultEntry,
	findWorkflows,
	type WorkflowEntry,
} from "./lib/marketplace";
import {
	blogIndexPage,
	blogPostPage,
	docsPage,
	homePage,
	marketplacePage,
} from "./lib/pages";

const SITE = import.meta.dir;
const REPO_ROOT = join(SITE, "..");

export async function buildSite(opts: {
	out: string;
	/** Workflows found on GitHub; the default workflow is added first. */
	workflows: WorkflowEntry[];
	now: Date;
	blogDir?: string;
}): Promise<{ pages: number }> {
	const { out } = opts;
	rmSync(out, { recursive: true, force: true });
	let pages = 0;
	const write = (rel: string, content: string) => {
		const file = join(out, rel);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
		if (rel.endsWith(".html")) pages++;
	};

	const builtIn = defaultEntry(join(REPO_ROOT, "workflows/default"));
	const all = [builtIn, ...opts.workflows];

	write("index.html", homePage());
	write("marketplace/index.html", marketplacePage(all, opts.now));
	write(
		"docs/index.html",
		docsPage(
			siteDocs(
				readFileSync(join(REPO_ROOT, "README.md"), "utf8"),
				readFileSync(join(REPO_ROOT, "docs/reference.md"), "utf8"),
			),
		),
	);

	const blogDir = opts.blogDir ?? join(SITE, "blog");
	const posts = readdirSync(blogDir)
		.filter((f) => f.endsWith(".md"))
		.map((f) => parsePost(f, readFileSync(join(blogDir, f), "utf8")))
		.sort((a, b) => b.date.localeCompare(a.date));
	write("blog/index.html", blogIndexPage(posts));
	for (const post of posts) {
		write(`blog/${post.slug}/index.html`, blogPostPage(post, blogPost(post)));
	}

	for (const asset of ["site.css", "site.js"]) {
		copyFileSync(join(SITE, "assets", asset), join(out, asset));
	}
	write(
		"workflows.json",
		`${JSON.stringify({ refreshed: opts.now.toISOString(), workflows: all }, null, 2)}\n`,
	);
	write(".nojekyll", "");
	return { pages };
}

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			out: { type: "string", default: join(REPO_ROOT, "dist/site") },
			fetch: { type: "boolean", default: false },
		},
	});
	let workflows: WorkflowEntry[] = [];
	if (values.fetch) {
		const found = await findWorkflows(fetch, process.env.GITHUB_TOKEN);
		workflows = found.entries;
		for (const s of found.skipped) {
			console.log(`skipped ${s.repo}: ${s.reason}`);
		}
	}
	const out = values.out ?? "dist/site";
	const { pages } = await buildSite({ out, workflows, now: new Date() });
	console.log(
		`${pages} pages, ${workflows.length} marketplace workflows, in ${out}${existsSync(out) ? "" : " (missing)"}`,
	);
}
