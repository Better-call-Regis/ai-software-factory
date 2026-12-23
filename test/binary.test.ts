import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { binaryName, build, currentTarget, TARGETS } from "../scripts/build";
import { demoProject, tmp } from "./helpers";

describe("build targets", () => {
	test("cover macOS and Linux, on arm64 and x64", () => {
		expect(TARGETS).toEqual([
			"bun-darwin-arm64",
			"bun-darwin-x64",
			"bun-linux-x64",
			"bun-linux-arm64",
		]);
	});

	test("binaryName drops the bun- prefix", () => {
		expect(binaryName("bun-darwin-arm64")).toBe("factory-darwin-arm64");
	});

	test("currentTarget matches this machine", () => {
		expect(currentTarget() as string).toBe(
			`bun-${process.platform}-${process.arch}`,
		);
	});
});

describe("compiled binary", () => {
	let bin = "";
	beforeAll(async () => {
		const out = tmp("factory-dist-");
		[bin] = (await build([currentTarget()], out)) as [string];
	}, 120_000);

	const run = (
		args: string[],
		cwd: string,
		home: string,
		extra: Record<string, string> = {},
	) => {
		const env: Record<string, string> = {
			...(process.env as Record<string, string>),
			FACTORY_HOME: home,
			FACTORY_CLAUDE_DIR: join(home, "claude"),
			FACTORY_LATEST_VERSION: pkg.version,
		};
		for (const name of Object.keys(env))
			if (/^(CLAUDECODE|OPENCODE|CODEX_)/.test(name)) delete env[name];
		Object.assign(env, extra);
		const proc = Bun.spawnSync([bin, ...args], { cwd, env });
		return {
			code: proc.exitCode,
			out: proc.stdout.toString(),
			err: proc.stderr.toString(),
		};
	};

	test("prints the package version", () => {
		expect(run(["--version"], tmp(), tmp()).out.trim()).toBe(pkg.version);
	});

	test("starts a task with the embedded default workflow, outside the repo", () => {
		const { root, home } = demoProject();
		const r = run(
			["start", "add a PDF export", "--branch", "feat/x"],
			root,
			home,
		);
		expect(r.err).toBe("");
		expect(r.code).toBe(0);
		expect(r.out).toContain("# Step: spec");
		expect(r.out).toContain("Writes the spec of the requested feature");
		expect(
			existsSync(
				join(home, `cache/default-workflow-${pkg.version}/process.yaml`),
			),
		).toBe(true);
	});

	test("serves the embedded dashboard page", async () => {
		const home = tmp();
		const proc = Bun.spawn([bin, "ui", "--port", "0", "--no-open"], {
			cwd: tmp(),
			env: {
				...(process.env as Record<string, string>),
				FACTORY_HOME: home,
				FACTORY_CLAUDE_DIR: join(home, "claude"),
				FACTORY_LATEST_VERSION: pkg.version,
			},
			stdout: "pipe",
		});
		try {
			const reader = proc.stdout.getReader();
			let out = "";
			while (!/http:\/\/127\.0\.0\.1:\d+/.test(out)) {
				const { value, done } = await reader.read();
				if (done) break;
				out += new TextDecoder().decode(value);
			}
			const url = out.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
			const page = await (await fetch(`${url}/`)).text();
			expect(page).toBe(
				readFileSync(join(import.meta.dir, "../src/ui/page.html"), "utf8"),
			);
			const js = await (await fetch(`${url}/markdown.js`)).text();
			expect(js).toContain("export function markdown");
			const view = await (await fetch(`${url}/view.js`)).text();
			expect(view).toContain("export function sessionView");
		} finally {
			proc.kill();
		}
	});

	test("where it cannot write, prints its version and Codex's sandbox message", () => {
		const { root } = demoProject();
		// A file, so no folder can be created under it.
		const home = join(root, "package.json", "home");
		writeFileSync(join(root, "package.json"), "{}");
		expect(run(["--version"], root, home).out.trim()).toBe(pkg.version);
		const r = run(["run"], root, home, { CODEX_SANDBOX: "seatbelt" });
		expect(r.code).toBe(1);
		expect(r.err).toStartWith("factory: factory run cannot work in Codex's");
	});

	test("installs the embedded skill", () => {
		const { root, home } = demoProject();
		const r = run(["--init"], root, home, { CLAUDECODE: "1" });
		expect(r.code).toBe(0);
		expect(r.out).toContain("type: init");
		expect(
			readFileSync(join(home, "claude/skills/factory/SKILL.md"), "utf8"),
		).toBe(
			readFileSync(join(import.meta.dir, "../skill/factory/SKILL.md"), "utf8"),
		);
	});
});
