---
name: factory
description: Takes a feature request through the factory process, from spec to PR, by following the `factory` CLI. Use when the developer types /factory followed by a request in quotes, /factory workflow followed by a workflow name and a request, or /factory init, asks to set up a project for factory, or to resume a factory task.
---

# factory

The `factory` CLI holds the process, the state and the gates; you carry out the steps. What comes next always comes from `factory step` or `factory done`: never skip a step and never guess the next one.

## Set up a project: `/factory init`

Run `factory --init` (or `factory --init --project` if the developer wants the config in `factory.yaml` at the root). The CLI returns a `type: init` document: follow it step by step, asking the developer your questions. Any `factory` command run in a project without a config returns the same document: follow it, then resume what you were doing.

## Start a task: `/factory "<request>"`

1. Pick a short branch name from the request: `feat/<topic>` for a feature, `fix/<topic>` for a fix (lowercase, hyphens).
2. Run `factory start "<request>" --branch <name> --title "<title>"` from the project's repo. Pass the request as the developer wrote it. Choose the title yourself: a few words that sum up the request, in the request's language, on one line, 80 characters at most (for example "MCP tools for audits"). The dashboard shows it in place of the full request.
3. If the CLI returns `type: init`, the project has no config yet: do the init first, then run `factory start` again.

## Start a task with another workflow: `/factory workflow <name> "<request>"`

Same as above, with `--workflow <name>` added: `factory start "<request>" --branch <name> --title "<title>" --workflow <workflow name>`. The task runs that installed workflow (for example an audit workflow from the marketplace) instead of the project's, to the end; the following steps need nothing more. If the CLI answers `workflow not found`, show the developer the installed workflows it lists and ask which one they meant, or whether to add it with `factory add-workflow <git URL>`.

## The loop

Every `factory` output is a Markdown document with a YAML header. Read the header, then act on `type`:

| `type`    | What you do                                                                                                                                                                                                                                                                                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`   | Move to the worktree given under "Context", follow the step's role and prompt, yourself or through a subagent. Then run `factory done`.                                                                                                                                                                                 |
| `script`  | Run `factory done` right away: the CLI runs the script itself.                                                                                                                                                                                                                                                          |
| `reviews` | For each agent review listed (for example `/code-review high`), run the command in the worktree and write its report where the step says, with a YAML header `verdict: pass` when there is nothing to fix, `verdict: fail` otherwise. Then run `factory done`: the CLI runs the script reviews and reads your verdicts. |
| `human`   | Show the developer the previous step's deliverable (spec, plan or test plan) and ask for their answer. Before ending your turn, start `factory wait` in the background (for example with the Bash tool's background mode): the developer may answer in factory ui instead of here. They approve here: `factory approve`. They give feedback here: `factory feedback "<text>"`. At the human test, first start the task's local stack as the step's "Local stack" section says, and stop it once the developer has answered. Then pick the destination: `--goto build` for a bug, `--goto spec` for a change to the spec. Feedback given in factory ui comes without a destination: the step then shows a "Destination to choose" section, and you pick it the same way. |

Start again with the next output until `status: done`.

- If the header has `report`, first fix every point of the report: it is why the task came back.
- If the step shows "Developer feedback", handle it first.
- If `status: blocked`, show the developer the summary of failed reviews and ask whether to continue, and start `factory wait` in the background as at a human step. If they continue: `factory approve`. Otherwise, stop there.
- When a background `factory wait` ends, its output is the step to do now: the developer answered in factory ui (`last_outcome` says how). Tell them in one line what they decided there, then carry on with that step. If you already moved on because they answered here, ignore it. If it says `outcome: timeout`, ask the developer again.
- At the `pr` step, open one PR per repo listed under "Changed repos", to the base branch given, with your own tools (for example `gh pr create`). Each PR links to the others. Then run `factory done --pr <url> --pr <url>`, in the order of the list.
- When the task is done, give the developer the PR links.

## Updates

When the first line of a `factory` output starts with `> **Update available:**`, a new CLI release or newer skills are out. Tell the developer what the line says and offer to update. If they agree, run `factory update`: it replaces the CLI with the latest release and updates the skills. Report what it changed, then carry on with `factory step`. If they decline, carry on without updating. Ask once per session.

## Resume a task

After a closed session: `factory status` lists open tasks, then `factory step --branch <name>` gives back the step where the task stopped. `factory step` changes nothing: call it as often as you need.

## Rules

- Work in the task's worktrees, never in the original repos. A task can have one worktree per repo of the stack: they are listed under "Context".
- You may run the tests while building, but `factory done` decides whether the control passes.
- If the CLI returns an error, read the message and fix the cause; do not work around the process.
