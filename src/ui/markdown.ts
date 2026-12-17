// Small Markdown subset for the dashboard: served to the browser by `factory ui` as /markdown.js.
// Everything is escaped first; only http(s) links are kept.

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export function esc(s: unknown): string {
	return String(s ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

function inline(s: string): string {
	return esc(s)
		.replace(/`([^`]+)`/g, "<code>$1</code>")
		.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
		.replace(/~~([^~]+)~~/g, "<del>$1</del>")
		.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
		.replace(
			/\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
			'<a href="$2" target="_blank" rel="noopener">$1</a>',
		);
}

const cells = (row: string) =>
	row
		.trim()
		.replace(/^\||\|$/g, "")
		.split("|")
		.map((c) => c.trim());

const BLOCK_START = /^(#{1,4}\s|```|\s*\||\s*([-*]|\d+\.)\s)/;
const LIST_ITEM = /^\s*([-*]|\d+\.)\s+/;

export function markdown(src: string): string {
	const lines = src
		.replace(/\r/g, "")
		.replace(/^---\n[\s\S]*?\n---\n/, "")
		.split("\n");
	const out: string[] = [];
	let i = 0;
	const at = (n: number) => lines[n] ?? "";
	while (i < lines.length) {
		const line = at(i);
		if (/^```/.test(line)) {
			const code: string[] = [];
			i++;
			while (i < lines.length && !/^```/.test(at(i))) code.push(at(i++));
			i++;
			out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
			continue;
		}
		const h = line.match(/^(#{1,4})\s+(.*)$/);
		if (h) {
			const level = (h[1] as string).length;
			out.push(`<h${level}>${inline(h[2] as string)}</h${level}>`);
			i++;
			continue;
		}
		if (/^\s*\|/.test(line)) {
			const rows: string[] = [];
			while (i < lines.length && /^\s*\|/.test(at(i))) rows.push(at(i++));
			const [head, ...rest] = rows.filter(
				(r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r),
			);
			if (head === undefined) continue;
			const th = cells(head)
				.map((c) => `<th>${inline(c)}</th>`)
				.join("");
			const body = rest
				.map(
					(r) =>
						`<tr>${cells(r)
							.map((c) => `<td>${inline(c)}</td>`)
							.join("")}</tr>`,
				)
				.join("");
			out.push(
				`<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`,
			);
			continue;
		}
		if (LIST_ITEM.test(line)) {
			const ordered = /^\s*\d+\./.test(line);
			const items: string[] = [];
			while (i < lines.length && LIST_ITEM.test(at(i))) {
				const item = at(i++).replace(LIST_ITEM, "");
				const box = item.match(/^\[([ xX])\]\s+/);
				items.push(
					`<li>${box ? `${box[1] === " " ? "☐" : "☑"} ${inline(item.slice(box[0].length))}` : inline(item)}</li>`,
				);
			}
			const tag = ordered ? "ol" : "ul";
			out.push(`<${tag}>${items.join("")}</${tag}>`);
			continue;
		}
		if (line.trim() === "") {
			i++;
			continue;
		}
		const para: string[] = [];
		while (i < lines.length && at(i).trim() !== "" && !BLOCK_START.test(at(i)))
			para.push(at(i++));
		out.push(`<p>${inline(para.join(" "))}</p>`);
	}
	return out.join("\n");
}
