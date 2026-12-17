import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { currentTarget } from "../scripts/build";
import { releasePlan } from "../scripts/desktop-release";
import { buildSidecar, SIDECAR, sidecarName } from "../scripts/desktop-sidecar";
import { tmp } from "./helpers";

const conf = JSON.parse(
	readFileSync(
		join(import.meta.dir, "../desktop/src-tauri/tauri.conf.json"),
		"utf8",
	),
);

describe("desktop sidecar", () => {
	test("is named after the Rust target triple, as Tauri expects", () => {
		expect(sidecarName("bun-darwin-arm64")).toBe(
			"factory-cli-aarch64-apple-darwin",
		);
		expect(sidecarName("bun-darwin-x64")).toBe(
			"factory-cli-x86_64-apple-darwin",
		);
		expect(sidecarName("bun-linux-x64")).toBe(
			"factory-cli-x86_64-unknown-linux-gnu",
		);
		expect(sidecarName("bun-linux-arm64")).toBe(
			"factory-cli-aarch64-unknown-linux-gnu",
		);
	});

	test("is the external binary the Tauri config bundles", () => {
		expect(conf.bundle.externalBin).toEqual([`binaries/${SIDECAR}`]);
	});

	test("buildSidecar compiles the CLI under that name", async () => {
		const out = tmp("factory-sidecar-");
		const path = await buildSidecar(out);
		expect(path).toBe(join(out, sidecarName(currentTarget())));
		expect(existsSync(path)).toBe(true);
		const proc = Bun.spawnSync([path, "--version"]);
		expect(proc.stdout.toString().trim()).toBe(pkg.version);
	}, 120_000);
});

describe("desktop app config", () => {
	test("is named AI Factory, with one window of that title", () => {
		expect(conf.productName).toBe("AI Factory");
		expect(conf.app.windows).toHaveLength(1);
		expect(conf.app.windows[0].title).toBe("AI Factory");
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
			"diagngrow/ai-software-factory",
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
