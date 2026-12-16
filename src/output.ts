export type HeaderValue = string | number | boolean | null;

/** Markdown document with a YAML header: the output the agent and the skill read. */
export function render(
	header: Record<string, HeaderValue>,
	body: string,
): string {
	const yaml = Object.entries(header)
		.map(([key, value]) => `${key}: ${Bun.YAML.stringify(value)}`)
		.join("\n");
	return `---\n${yaml}\n---\n${body.trimEnd()}\n`;
}

export function table(headers: string[], rows: string[][]): string {
	const line = (cells: string[]) =>
		`| ${cells.map((c) => c.replaceAll("|", "\\|")).join(" | ")} |`;
	return [
		line(headers),
		line(headers.map(() => "---")),
		...rows.map(line),
	].join("\n");
}
