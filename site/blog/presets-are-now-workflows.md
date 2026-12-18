---
title: Presets are now workflows
date: 2026-12-18
summary: One name for one thing, in the CLI, the config and the app.
---

factory takes a feature request through a process: spec, plan, tests, build, checks, reviews, your test, pull requests. The folder that describes that process (its `process.yaml`, its `reviews.yaml` and its agents) was called a preset. It is now called a workflow, everywhere you read it.

## What changes

- `factory add-workflow <folder or git URL>` adds a workflow and selects it for the project.
- The project's workflow is the `workflow:` line of `.factory/config.yaml`.
- Workflows added from git are cloned into `~/.factory/workflows/`.
- `factory status`, `factory graph` and the dashboard say `workflow`.

## Update your project

The old names are gone, so a project set up with a preset needs two changes:

1. In `.factory/config.yaml`, rename the `preset:` line to `workflow:`. factory refuses a config that still has `preset:`, and says which key is unknown.
2. If you added a preset from git, add it again with `factory add-workflow <git URL>`: it is cloned into `~/.factory/workflows/`. You can then delete `~/.factory/presets/`.

Run `factory update` to get the new version and the updated Claude Code skills.

## Why

A workflow is what the [marketplace](../../marketplace/) lists, what `/factory-process` builds with you, and what you share. Calling it the same thing everywhere is simpler.
