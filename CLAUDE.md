# factory

TypeScript CLI on Bun.

## Rules

- TDD: write the test, watch it fail, then write the code. No code without a test that covers it.
- Before handing back: `bun test`, `bun run lint` and `bun run typecheck` must pass.
- Everything in English: code, comments, CLI messages, docs.
- CLI messages must be readable by a developer and by the agent; an error names the file at fault.
- Command output for the agent is Markdown with a YAML header (`src/output.ts`), with no `--json` option.
- Integration tests create their folders in a temporary directory and set `FACTORY_HOME` and `FACTORY_CLAUDE_DIR`: they never touch `~/.factory` or `~/.claude`.
- When adding a file to `workflows/default/` or `skill/`, list it in `src/embedded.ts` (a test checks it).
- No customer data in the repo, neither in fixtures nor in the example project.
