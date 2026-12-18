import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { releasePlan } from "../scripts/desktop-release";

const conf = JSON.parse(
	readFileSync(
		join(import.meta.dir, "../desktop/src-tauri/tauri.conf.json"),
		"utf8",
	),
);

describe("desktop app config", () => {
	test("is named AI Factory, with one window of that title", () => {
		expect(conf.productName).toBe("AI Factory");
		expect(conf.app.windows).toHaveLength(1);
		expect(conf.app.windows[0].title).toBe("AI Factory");
	});

	test("bundles no copy of the CLI: it runs the installed one", () => {
		// linuxdeploy rewrites every ELF file in the AppImage, which breaks a Bun-compiled binary.
		expect(conf.bundle.externalBin).toBeUndefined();
		expect(conf.bundle.resources).toBeUndefined();
	});

	test("runs the CLI from the sources in development", () => {
		expect(pkg.scripts["desktop:dev"]).toContain("FACTORY_CLI=");
		expect(pkg.scripts["desktop:dev"]).toContain("src/cli.ts");
	});

	test("signs the macOS bundle ad hoc, so it is not seen as damaged", () => {
		expect(conf.bundle.macOS.signingIdentity).toBe("-");
	});

	test("takes its version from package.json", () => {
		expect(conf.version).toBe("../../package.json");
	});
});

describe("desktop release", () => {
	test("on macOS, zips the app bundle and uploads it to the release", () => {
		const plan = releasePlan("darwin", "arm64", "0.2.0", "/repo");
		expect(plan.asset).toBe("ai-factory-darwin-arm64.zip");
		expect(plan.build).toEqual(["bun", "run", "desktop:build"]);
		expect(plan.bundleDir).toBe(
			"/repo/desktop/src-tauri/target/release/bundle/macos",
		);
		expect(plan.bundleSuffix).toBe(".app");
		expect(plan.upload).toEqual([
			"gh",
			"release",
			"upload",
			"v0.2.0",
			"/repo/dist/ai-factory-darwin-arm64.zip",
			"--repo",
			"Better-call-Regis/ai-software-factory",
			"--clobber",
		]);
	});

	test("on Linux, builds the AppImage", () => {
		const plan = releasePlan("linux", "x64", "0.2.0", "/repo");
		expect(plan.asset).toBe("ai-factory-linux-x64.AppImage");
		expect(plan.build).toEqual([
			"bun",
			"run",
			"desktop:build",
			"--bundles",
			"appimage",
		]);
		expect(plan.bundleDir).toBe(
			"/repo/desktop/src-tauri/target/release/bundle/appimage",
		);
		expect(plan.bundleSuffix).toBe(".AppImage");
	});

	test("has no plan on Windows", () => {
		expect(() => releasePlan("win32", "x64", "0.2.0", "/repo")).toThrow(
			/no desktop app for win32/,
		);
	});
});
