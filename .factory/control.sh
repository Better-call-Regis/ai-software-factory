#!/usr/bin/env bash
# Lint (with the format check), types and the website's tests.
# With --all, every test of the project.
set -euo pipefail
cd "$(dirname "$0")/.."

bun run lint
bun run typecheck
if [[ "${1:-}" == "--all" ]]; then
	bun test
else
	bun test test/site-
fi
