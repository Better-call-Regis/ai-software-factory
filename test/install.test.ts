import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmp, writeTree } from "./helpers";

const SCRIPT = join(import.meta.dir, "../install.sh");

/** A fake gh that "downloads" a fake factory logging its arguments, and a fake uname. */
function fakeTools(os: string, arch: string, options: { gh?: boolean } = {}) {
	const bin = tmp();
	const home = tmp();
	const log = join(tmp(), "calls.log");
	const files: Record<string, string> = {
		uname: `#!/bin/sh\ncase "$1" in -s) echo ${os};; -m) echo ${arch};; esac\n`,
	};
	if (options.gh !== false)
		files.gh = `#!/bin/sh
echo "gh $*" >> "${log}"
[ "$1" = auth ] && exit 0
while [ $# -gt 0 ]; do
	case "$1" in --pattern) name=$2; shift;; --dir) dir=$2; shift;; esac
	shift
done
mkdir -p "$dir"
printf '#!/bin/sh\\necho "factory $*" >> "${log}"\\n' > "$dir/$name"
`;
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
		expect(calls).toContain("--pattern factory-linux-x64");
		expect(calls).toContain("factory update --app");
		expect(proc.stdout.toString()).toContain("factory --init");
	});

	test("maps Apple Silicon to darwin-arm64", () => {
		const { log, run } = fakeTools("Darwin", "arm64");
		expect(run().exitCode).toBe(0);
		expect(readFileSync(log, "utf8")).toContain(
			"--pattern factory-darwin-arm64",
		);
	});

	test("stops on an unsupported platform", () => {
		const { run } = fakeTools("FreeBSD", "x86_64");
		const proc = run();
		expect(proc.exitCode).not.toBe(0);
		expect(proc.stderr.toString()).toContain("unsupported platform: FreeBSD");
	});

	test("stops when the GitHub CLI is missing", () => {
		const { run } = fakeTools("Linux", "x86_64", { gh: false });
		const proc = run();
		expect(proc.exitCode).not.toBe(0);
		expect(proc.stderr.toString()).toContain("GitHub CLI");
	});
});
