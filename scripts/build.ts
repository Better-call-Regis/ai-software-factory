/**
 * Compiles the CLI into standalone binaries, with the default workflow and the
 * skill embedded. Usage: bun scripts/build.ts [--all] [--outdir dist]
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const TARGETS = [
	"bun-darwin-arm64",
	"bun-darwin-x64",
	"bun-linux-x64",
	"bun-linux-arm64",
] as const;

export type Target = (typeof TARGETS)[number];

const ENTRY = resolve(import.meta.dir, "../src/cli.ts");

export function binaryName(target: Target): string {
	return `factory-${target.slice("bun-".length)}`;
}

export function currentTarget(): Target {
	const target = `bun-${process.platform}-${process.arch}`;
	if (!(TARGETS as readonly string[]).includes(target)) {
		throw new Error(`unsupported platform: ${target}`);
	}
	return target as Target;
}

/** Builds one binary per target into outdir and returns their paths. */
export async function build(
	targets: readonly Target[],
	outdir: string,
): Promise<string[]> {
	mkdirSync(outdir, { recursive: true });
	const paths: string[] = [];
	for (const target of targets) {
		const outfile = join(outdir, binaryName(target));
		const proc = Bun.spawnSync(
			[
				process.execPath,
				"build",
				ENTRY,
				"--compile",
				"--minify",
				`--target=${target}`,
				`--outfile=${outfile}`,
			],
			{ stderr: "pipe", stdout: "pipe" },
		);
		if (proc.exitCode !== 0) {
			throw new Error(`build failed for ${target}:\n${proc.stderr.toString()}`);
		}
		paths.push(outfile);
	}
	return paths;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const i = args.indexOf("--outdir");
	const outdir = resolve(i >= 0 ? (args[i + 1] ?? "dist") : "dist");
	const targets = args.includes("--all") ? TARGETS : [currentTarget()];
	for (const path of await build(targets, outdir)) console.log(path);
}
