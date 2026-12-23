#!/usr/bin/env bash
# Builds the website from the task's worktree and serves it on a free port,
# until it is stopped. The marketplace lists no workflow from GitHub.
set -euo pipefail

worktree="${FACTORY_WORKTREES:?FACTORY_WORKTREES is not set}"
worktree="${worktree%%:*}"
cd "$worktree"

bun site/build.ts --out dist/site
# Port 0: the system picks a free port, and the server prints the URL.
exec python3 -u -m http.server 0 --bind 127.0.0.1 --directory dist/site
