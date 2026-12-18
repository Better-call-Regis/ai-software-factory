---
title: Why an AI software factory
date: 2026-12-18
summary: Better work from the same agent, safer changes, and quality code that costs you no extra time.
---

> **In short.** factory is an open-source AI software factory: a CLI and a Claude Code skill that take a feature request from spec to pull request on your own machine.
>
> - **Better work:** the agent writes a spec and a plan you approve, then the failing tests, then the code, and must pass your checks and a code review.
> - **Safer changes:** each task runs in its own git worktree, your repos are never touched, and every change ends in a pull request you test and merge.
> - **No time lost:** checks and reviews run on their own, round after round; you only approve the spec, the plan and the result.

A coding agent alone writes code fast. Getting code you can merge is another matter: you check what it understood, you ask for the tests it skipped, you rerun the linter, you ask for a review, you send it back, and you do it again on the next feature. The agent is fast, but you do the process by hand.

factory runs that process for you. You type `/factory "add a PDF export"` in Claude Code, and the same steps run every time: spec, plan, failing tests, code, your checks, reviews, a test plan for you, pull requests.

## Better work from the same agent

The agent does better work when it follows a process than when it gets one prompt.

- **It knows what to build.** The spec and the plan come first, and you approve them before any code. A wrong idea costs you a paragraph to fix, not a branch to throw away.
- **The tests come before the code.** One agent writes the failing tests from the plan, then another writes the code until they pass. The tests check what you asked for, not what the code happens to do.
- **Nothing passes on a promise.** Your control script runs your lint and unit tests after each build. The full test suite and a code review run after that. When one fails, the agent goes back to the code with the report.
- **Several features at once.** Each task gets its own branch and its own git worktree in each repo, and with a setup script its own database. Tasks run side by side without stepping on each other.

## Safer changes

- **Your repos are never touched.** All the work happens in the task's worktrees. What reaches your code is a pull request you review and merge yourself.
- **Everything stays on your machine.** The CLI, the state and the worktrees are local. The dashboard listens on `127.0.0.1` and nowhere else.
- **Reviews run on every change, not when someone thinks of it.** Add a security review to the workflow's `reviews.yaml`, and no change reaches a pull request without it:

```yaml
reviews:
  - id: security
    agent: claude-code
    command: /security-review
```

- **You test before anyone merges.** Before the pull requests, the agent writes a test plan and starts the task's stack. You try the feature, then approve it or send it back.

## Quality without the time

The checks and reviews that make code good are the ones nobody has time to run by hand on every change. In factory they run on their own: a failing test, a failed check or a review comment sends the agent back to work, round after round, without you. The code review is strict on the first round and less picky on the next ones, so the loop ends.

You come in at three moments: approve the spec, approve the plan, test the result. The rest of the time a panel on the dashboard tells you when a task waits for you. If a task fails its reviews too many times in a row (15 by default), the agent stops and asks you whether to continue.

So quality is no longer a trade-off with speed. The process is the same on a Friday evening as on a Monday morning, and it is yours: change the steps, the agents and the reviews in a workflow, or take one from the [workflow marketplace](../../marketplace/).

To try it, [install factory](../../#install) and type `/factory init` in Claude Code.
