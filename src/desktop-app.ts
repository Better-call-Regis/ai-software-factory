/**
 * The AI Factory desktop app: where its release asset is, where it is
 * installed, and which version factory installed there.
 */
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export interface InstalledApp {
	version: string;
	path: string;
}

/** Name of the app's release asset for a platform; null where there is no app (Windows). */
export function appAsset(platform: string, arch: string): string | null {
	if (platform === "darwin") return `ai-factory-darwin-${arch}.zip`;
	if (platform === "linux") return `ai-factory-linux-${arch}.AppImage`;
	return null;
}

/** Where the app goes, in the user's own folders. */
export function appLocation(platform: string, home: string): string | null {
	if (platform === "darwin") return join(home, "Applications/AI Factory.app");
	if (platform === "linux")
		return join(home, ".local/share/ai-factory/AI-Factory.AppImage");
	return null;
}

const recordFile = (factoryHome: string) =>
	join(factoryHome, "desktop-app.json");

/** The app factory installed, if it is still there. */
export function installedApp(factoryHome: string): InstalledApp | null {
	try {
		const app = JSON.parse(readFileSync(recordFile(factoryHome), "utf8"));
		if (typeof app.version !== "string" || typeof app.path !== "string")
			return null;
		return existsSync(app.path)
			? { version: app.version, path: app.path }
			: null;
	} catch {
		return null;
	}
}

export function recordApp(factoryHome: string, app: InstalledApp): void {
	mkdirSync(factoryHome, { recursive: true });
	writeFileSync(recordFile(factoryHome), `${JSON.stringify(app, null, 2)}\n`);
}

/**
 * Puts a downloaded release asset in place: on macOS unzips the bundle and
 * swaps it in; on Linux installs the AppImage and its menu entry.
 */
export function placeApp(
	platform: string,
	file: string,
	path: string,
	home: string,
): void {
	mkdirSync(dirname(path), { recursive: true });
	if (platform === "darwin") {
		const dir = mkdtempSync(join(dirname(path), ".ai-factory-"));
		try {
			const unzip = Bun.spawnSync(["ditto", "-x", "-k", file, dir], {
				stderr: "pipe",
			});
			if (unzip.exitCode !== 0)
				throw new Error(
					`cannot unzip ${file}: ${unzip.stderr.toString().trim()}`,
				);
			const bundle = join(dir, "AI Factory.app");
			if (!existsSync(bundle))
				throw new Error(`${file} does not hold AI Factory.app`);
			// Downloaded with the GitHub CLI, so normally not quarantined; just in case.
			Bun.spawnSync(["xattr", "-dr", "com.apple.quarantine", bundle], {
				stderr: "ignore",
			});
			const old = join(dir, "old.app");
			if (existsSync(path)) renameSync(path, old);
			renameSync(bundle, path);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
		return;
	}
	if (platform === "linux") {
		chmodSync(file, 0o755);
		renameSync(file, path);
		const entries = join(home, ".local/share/applications");
		mkdirSync(entries, { recursive: true });
		writeFileSync(
			join(entries, "ai-factory.desktop"),
			[
				"[Desktop Entry]",
				"Type=Application",
				"Name=AI Factory",
				"Comment=Dashboard of the factory CLI",
				`Exec="${path}"`,
				"Terminal=false",
				"Categories=Development;",
				"",
			].join("\n"),
		);
		return;
	}
	throw new Error(`no desktop app for ${platform}`);
}
