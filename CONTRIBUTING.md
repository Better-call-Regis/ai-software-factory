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

The default preset and the skill are embedded in the binary (`src/embedded.ts`). On first use the binary writes the preset to `~/.factory/cache/default-preset-<version>/`.

## Update check

Every command but `--version` and `update` prints a notice on its first line when a newer release is out (asked with `gh api` at most once a day, cached in `~/.factory/update-check.json`) or when the installed skills differ from the CLI's. Tests set `FACTORY_LATEST_VERSION` so they never call GitHub; `FACTORY_UPDATE_CHECK=off` turns the check off.

## Release

1. Set the version in `package.json` and commit.
2. Tag and push: `git tag v<version> && git push origin v<version>`.
3. The release workflow runs the checks, builds the four binaries and publishes the GitHub release with `checksums.txt`.

## Layout

| Path               | Content                                                                        |
| ------------------ | ------------------------------------------------------------------------------ |
| `src/cli.ts`       | Entry point and argument parsing                                               |
| `src/commands/`    | One file per command                                                           |
| `src/config.ts`    | Reads and checks `.factory/config.yaml` or `factory.yaml`                      |
| `src/process.ts`   | Reads `process.yaml`; the engine: next step, `on_fail`, `goto`, review counter |
| `src/state.ts`     | One JSON file per task in `~/.factory/tasks/`                                  |
| `src/describe.ts`  | Renders the current step for the agent                                         |
| `src/init.ts`      | Project detections and the init prompt                                         |
| `src/output.ts`    | Markdown output with a YAML header                                             |
| `presets/default/` | The default process, reviews and agents                                        |
| `skill/factory/`   | The Claude Code skill                                                          |
| `scripts/build.ts` | Compiles the binaries                                                          |
