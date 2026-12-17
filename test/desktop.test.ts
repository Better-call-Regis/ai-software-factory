import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { currentTarget } from "../scripts/build";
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

	test("takes its version from package.json", () => {
		expect(conf.version).toBe("../../package.json");
	});
});
