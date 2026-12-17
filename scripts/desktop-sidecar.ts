/**
 * Compiles the CLI for this machine into the desktop app's external binary,
 * named after the Rust target triple as Tauri expects.
 * Usage: bun scripts/desktop-sidecar.ts
 */
import { renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { build, currentTarget, type Target } from "./build";

/** Name of the external binary in tauri.conf.json (bundle.externalBin). */
export const SIDECAR = "factory-cli";

const TRIPLES: Record<Target, string> = {
	"bun-darwin-arm64": "aarch64-apple-darwin",
	"bun-darwin-x64": "x86_64-apple-darwin",
	"bun-linux-x64": "x86_64-unknown-linux-gnu",
	"bun-linux-arm64": "aarch64-unknown-linux-gnu",
};

export function sidecarName(target: Target): string {
	return `${SIDECAR}-${TRIPLES[target]}`;
}

/** Builds the sidecar for this machine into outdir and returns its path. */
export async function buildSidecar(outdir: string): Promise<string> {
	const target = currentTarget();
	const [built] = (await build([target], outdir)) as [string];
	const path = join(outdir, sidecarName(target));
	renameSync(built, path);
	return path;
}

if (import.meta.main) {
	const outdir = resolve(import.meta.dir, "../desktop/src-tauri/binaries");
	console.log(await buildSidecar(outdir));
}
