#!/usr/bin/env bash
# Installs the dependencies in each of the task's worktrees.
set -euo pipefail

IFS=: read -ra worktrees <<<"${FACTORY_WORKTREES:?FACTORY_WORKTREES is not set}"
for worktree in "${worktrees[@]}"; do
	(cd "$worktree" && bun install --frozen-lockfile)
done
