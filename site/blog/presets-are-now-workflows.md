---
title: Presets are now workflows
date: 2026-12-18
summary: One name for one thing, in the CLI, the config and the app. Your projects keep working.
---

factory takes a feature request through a process: spec, plan, tests, build, checks, reviews, your test, pull requests. The folder that describes that process (its `process.yaml`, its `reviews.yaml` and its agents) was called a preset. It is now called a workflow, everywhere you read it.

## What changes

- `factory add-workflow <folder or git URL>` adds a workflow and selects it for the project.
- The project's workflow is the `workflow:` line of `.factory/config.yaml`.
- Workflows added from git are cloned into `~/.factory/workflows/`.
- `factory status`, `factory graph` and the dashboard say `workflow`.

## What keeps working

- `factory add-preset` still runs, as the old name of `add-workflow`.
- A `preset:` line in an existing config is still read. `add-workflow` replaces it with a `workflow:` line. A config with both lines is refused, so there is one setting to read.
- Presets already cloned into `~/.factory/presets/` are still found.
- Open tasks carry on.

Run `factory update` to get the new version and the updated Claude Code skills.

## Why

A workflow is what the [marketplace](../../marketplace/) lists, what `/factory-process` builds with you, and what you share. Calling it the same thing everywhere is simpler.
