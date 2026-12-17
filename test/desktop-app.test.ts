import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	appAsset,
	appLocation,
	installedApp,
	placeApp,
	recordApp,
} from "../src/desktop-app";
import { tmp } from "./helpers";

describe("desktop app location", () => {
	test("is a release asset per platform, none on Windows", () => {
		expect(appAsset("darwin", "arm64")).toBe("ai-factory-darwin-arm64.zip");
		expect(appAsset("linux", "x64")).toBe("ai-factory-linux-x64.AppImage");
		expect(appAsset("win32", "x64")).toBeNull();
	});

	test("goes in the user's folders, no admin rights needed", () => {
		expect(appLocation("darwin", "/home/u")).toBe(
			"/home/u/Applications/AI Factory.app",
		);
		expect(appLocation("linux", "/home/u")).toBe(
			"/home/u/.local/share/ai-factory/AI-Factory.AppImage",
		);
		expect(appLocation("win32", "/home/u")).toBeNull();
	});
});

describe("installed app record", () => {
	test("is the version factory installed, while the app is still there", () => {
		const home = tmp();
		const app = join(tmp(), "AI Factory.app");
		expect(installedApp(home)).toBeNull();
		mkdirSync(app);
		recordApp(home, { version: "0.2.0", path: app });
		expect(installedApp(home)).toEqual({ version: "0.2.0", path: app });
	});

	test("is forgotten when the app was removed", () => {
		const home = tmp();
		recordApp(home, { version: "0.2.0", path: join(tmp(), "gone.app") });
		expect(installedApp(home)).toBeNull();
	});
});

describe("placeApp on Linux", () => {
	test("installs the AppImage, executable, with a menu entry", () => {
		const home = tmp();
		const file = join(tmp(), "download.AppImage");
		writeFileSync(file, "appimage v2");
		const path = appLocation("linux", home) as string;
		placeApp("linux", file, path, home);
		expect(readFileSync(path, "utf8")).toBe("appimage v2");
		expect(statSync(path).mode & 0o111).toBe(0o111);
		const entry = readFileSync(
			join(home, ".local/share/applications/ai-factory.desktop"),
			"utf8",
		);
		expect(entry).toContain("Name=AI Factory");
		expect(entry).toContain(`Exec="${path}"`);
	});

	test("replaces an older AppImage", () => {
		const home = tmp();
		const path = appLocation("linux", home) as string;
		for (const content of ["v1", "v2"]) {
			const file = join(tmp(), "download.AppImage");
			writeFileSync(file, content);
			placeApp("linux", file, path, home);
		}
		expect(readFileSync(path, "utf8")).toBe("v2");
	});
});

describe.skipIf(process.platform !== "darwin")("placeApp on macOS", () => {
	test("unzips the app bundle, replacing the old one", () => {
		const home = tmp();
		const path = appLocation("darwin", home) as string;
		for (const content of ["v1", "v2"]) {
			const src = tmp();
			const bundle = join(src, "AI Factory.app/Contents");
			mkdirSync(bundle, { recursive: true });
			writeFileSync(join(bundle, "Info.plist"), content);
			const zip = join(tmp(), "app.zip");
			Bun.spawnSync([
				"ditto",
				"-c",
				"-k",
				"--keepParent",
				join(src, "AI Factory.app"),
				zip,
			]);
			placeApp("darwin", zip, path, home);
		}
		expect(readFileSync(join(path, "Contents/Info.plist"), "utf8")).toBe("v2");
		expect(existsSync(join(home, "Applications"))).toBe(true);
	});
});
