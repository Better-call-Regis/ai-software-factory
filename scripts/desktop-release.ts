/**
 * Builds the AI Factory desktop app for this machine and uploads it to the
 * GitHub release of the current version (which must exist: tag first).
 * macOS: run by hand on a Mac. Linux: run by the release workflow.
 * Usage: bun scripts/desktop-release.ts
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import pkg from "../package.json";
import { appAsset } from "../src/desktop-app";
import { REPO } from "../src/update";

export interface ReleasePlan {
	asset: string;
	build: string[];
	/** Where Tauri writes the bundle, and the bundle's extension. */
	bundleDir: string;
	bundleSuffix: string;
	upload: string[];
}

export function releasePlan(
	platform: string,
	arch: string,
	version: string,
	root: string,
): ReleasePlan {
	const asset = appAsset(platform, arch);
	if (!asset) throw new Error(`no desktop app for ${platform}`);
	const bundles = join(root, "desktop/src-tauri/target/release/bundle");
	const mac = platform === "darwin";
	return {
		asset,
		build: mac
			? ["bun", "run", "desktop:build"]
			: ["bun", "run", "desktop:build", "--bundles", "appimage"],
		bundleDir: join(bundles, mac ? "macos" : "appimage"),
		bundleSuffix: mac ? ".app" : ".AppImage",
		upload: [
			"gh",
			"release",
			"upload",
			`v${version}`,
			join(root, "dist", asset),
			"--repo",
			REPO,
			"--clobber",
		],
	};
}

function run(cmd: string[], cwd: string): void {
	const proc = Bun.spawnSync(cmd, {
		cwd,
		stdio: ["inherit", "inherit", "inherit"],
	});
	if (proc.exitCode !== 0)
		throw new Error(`failed (${proc.exitCode}): ${cmd.join(" ")}`);
}

if (import.meta.main) {
	const root = resolve(import.meta.dir, "..");
	const plan = releasePlan(process.platform, process.arch, pkg.version, root);
	rmSync(plan.bundleDir, { recursive: true, force: true });
	run(plan.build, root);
	const bundles = readdirSync(plan.bundleDir).filter((f) =>
		f.endsWith(plan.bundleSuffix),
	);
	if (bundles.length !== 1)
		throw new Error(
			`expected one ${plan.bundleSuffix} in ${plan.bundleDir}, found: ${bundles.join(", ") || "none"}`,
		);
	const bundle = join(plan.bundleDir, bundles[0] as string);
	const out = join(root, "dist", plan.asset);
	mkdirSync(join(root, "dist"), { recursive: true });
	rmSync(out, { force: true });
	if (plan.bundleSuffix === ".app")
		run(["ditto", "-c", "-k", "--keepParent", bundle, out], root);
	else copyFileSync(bundle, out);
	console.log(out);
	if (!process.argv.includes("--no-upload")) run(plan.upload, root);
}
