# Contributing

factory is a TypeScript CLI on [Bun](https://bun.sh). The rules are in [CLAUDE.md](CLAUDE.md): test first, everything in English, no customer data.

## Develop

```bash
bun install
bun test           # unit and integration tests, including a compiled binary
bun run lint       # Biome
bun run typecheck  # TypeScript
bun src/cli.ts status
```

To try your working copy as `factory`:

```bash
ln -s "$PWD/src/cli.ts" ~/.local/bin/factory
```

`examples/demo-setup.sh` creates an example stack (`demo-notes` and `notes-api`), already configured, to try factory without a real project.

## Build

```bash
bun run build       # binary for this machine, in dist/
bun run build:all   # macOS and Linux, arm64 and x64
```

The default workflow and the skill are embedded in the binary (`src/embedded.ts`). On first use the binary writes the workflow to `~/.factory/cache/default-workflow-<version>/`. Workflows are read in `src/workflow.ts`.

## Update check

Every command but `--version` and `update` prints a notice on its first line when a newer release is out (asked with `gh api` at most once a day, cached in `~/.factory/update-check.json`) or when the installed skills differ from the CLI's. Tests set `FACTORY_LATEST_VERSION` so they never call GitHub; `FACTORY_UPDATE_CHECK=off` turns the check off. In the same way, `test/helpers.ts` sets `FACTORY_MARKETPLACE_URL` to a local file, so no test searches the marketplace on GitHub.

## Release

1. Set the version in `package.json` and commit.
2. Tag and push: `git tag v<version> && git push origin v<version>`.
3. The release workflow runs the checks, builds the four binaries and publishes the GitHub release with `checksums.txt` and `install.sh`, then builds the Linux desktop app (`ai-factory-linux-x64.AppImage`) and adds it to the release.
4. On a Mac with Apple Silicon, once the release is published: `bun run desktop:release`. It builds the desktop app, zips it as `ai-factory-darwin-arm64.zip` and uploads it to the release (`--no-upload` only builds `dist/ai-factory-darwin-arm64.zip`). Until then, `factory update` on macOS says the app is not in the release yet and updates the CLI alone.

The desktop app needs [Rust](https://rustup.rs) 1.92 or later. It does not bundle the CLI: linuxdeploy, which builds the AppImage, rewrites every ELF file it finds and breaks a Bun-compiled binary; the app runs the installed CLI instead. It is signed ad hoc, not with an Apple Developer ID: downloaded with curl or by `factory update` it opens without a warning; downloaded with a browser, remove the quarantine flag with `xattr -dr com.apple.quarantine`.

## Layout

| Path                     | Content                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `src/cli.ts`             | Entry point and argument parsing                                                                         |
| `src/commands/`          | One file per command                                                                                     |
| `src/config.ts`          | Reads and checks `.factory/config.yaml` or `factory.yaml`                                                |
| `src/process.ts`         | Reads `process.yaml`; the engine: next step, `on_fail`, `goto`, review counter                           |
| `src/state.ts`           | One JSON file per task in `~/.factory/tasks/`                                                            |
| `src/review-runs.ts`     | What a reviews step runs: once, or once per changed repo; checks a pass covers every changed file        |
| `src/describe.ts`        | Renders the current step for the agent                                                                   |
| `src/find-workflow.ts`   | Finds a workflow: on this machine, on the marketplace (`src/marketplace.ts`), or by its git URL          |
| `src/workflow-skills.ts` | Installs the skills of a workflow's `skills-lock.json`                                                   |
| `src/init.ts`            | Project detections and the init prompt                                                                   |
| `src/output.ts`          | Markdown output with a YAML header                                                                       |
| `workflows/default/`     | The default process, reviews and agents                                                                  |
| `skill/factory/`         | The skill of the loop                                                                                    |
| `scripts/build.ts`       | Compiles the binaries                                                                                    |
| `site/`                  | The website: `bun site/build.ts` writes it to `dist/site/` (`--fetch` lists the marketplace from GitHub) |
