import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmp, writeTree } from "./helpers";

const SCRIPT = join(import.meta.dir, "../install.sh");

/** A fake curl that "downloads" a fake factory logging its arguments, and a fake uname. */
function fakeTools(os: string, arch: string, options: { fail?: boolean } = {}) {
	const bin = tmp();
	const home = tmp();
	const log = join(tmp(), "calls.log");
	const files: Record<string, string> = {
		uname: `#!/bin/sh\ncase "$1" in -s) echo ${os};; -m) echo ${arch};; esac\n`,
		curl: `#!/bin/sh
echo "curl $*" >> "${log}"
${options.fail ? "exit 22" : ""}
while [ $# -gt 0 ]; do
	case "$1" in -o) out=$2; shift;; esac
	shift
done
printf '#!/bin/sh\\necho "factory $*" >> "${log}"\\n' > "$out"
`,
	};
	writeTree(bin, files);
	for (const name of Object.keys(files)) chmodSync(join(bin, name), 0o755);
	const run = () =>
		Bun.spawnSync(["/bin/sh", SCRIPT], {
			env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
		});
	return { home, log, run };
}

describe("install.sh", () => {
	test("installs the CLI for this platform, then the desktop app with it", () => {
		const { home, log, run } = fakeTools("Linux", "x86_64");
		const proc = run();
		expect(proc.exitCode).toBe(0);
		const cli = join(home, ".local/bin/factory");
		expect(existsSync(cli)).toBe(true);
		expect(statSync(cli).mode & 0o111).toBe(0o111);
		const calls = readFileSync(log, "utf8");
		expect(calls).toContain(
			"https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/factory-linux-x64",
		);
		expect(calls).toContain("factory update --app");
		expect(proc.stdout.toString()).toContain('/factory "<your request>"');
	});

	test("maps Apple Silicon to darwin-arm64", () => {
		const { log, run } = fakeTools("Darwin", "arm64");
		expect(run().exitCode).toBe(0);
		expect(readFileSync(log, "utf8")).toContain(
			"/releases/latest/download/factory-darwin-arm64",
		);
	});

	test("stops on an unsupported platform", () => {
		const { run } = fakeTools("FreeBSD", "x86_64");
		const proc = run();
		expect(proc.exitCode).not.toBe(0);
		expect(proc.stderr.toString()).toContain("unsupported platform: FreeBSD");
	});

	test("does not need the GitHub CLI: the repo is public", () => {
		const script = readFileSync(SCRIPT, "utf8");
		expect(script).not.toMatch(/^[^#]*\bgh\b/m);
	});

	test("stops with a readable error when the download fails", () => {
		const { run } = fakeTools("Linux", "x86_64", { fail: true });
		const proc = run();
		expect(proc.exitCode).not.toBe(0);
		expect(proc.stderr.toString()).toContain(
			"cannot download factory-linux-x64",
		);
	});
});
