---
name: factory
description: Takes a feature request through the factory process, from spec to PR, by following the `factory` CLI. Use when the developer types /factory (or $factory in Codex) followed by a request in quotes, /factory workflow followed by a workflow name and a request, or /factory init, asks to set up a project for factory, or to resume a factory task.
---

# factory

The `factory` CLI holds the process, the state and the gates; you carry out the steps. What comes next always comes from `factory step` or `factory done`: never skip a step and never guess the next one.

The developer may type `$factory` in place of `/factory`: in Codex, that is how a skill is called. Both mean the same.

## Set up a project: `/factory init`

Run `factory --init` (or `factory --init --project` if the developer wants the config in `factory.yaml` at the root). The CLI returns a `type: init` document: follow it step by step, asking the developer your questions. Any `factory` command run in a project without a config returns the same document: follow it, then resume what you were doing.

## Start a task: `/factory "<request>"`

1. Pick a short branch name from the request: `feat/<topic>` for a feature, `fix/<topic>` for a fix (lowercase, hyphens).
2. Run `factory start "<request>" --branch <name> --title "<title>"` from the project's repo. Pass the request as the developer wrote it. Choose the title yourself: a few words that sum up the request, in the request's language, on one line, 80 characters at most (for example "MCP tools for audits"). The dashboard shows it in place of the full request.
3. If the CLI returns `type: init`, the project has no config yet: do the init first, then run `factory start` again.
4. If the output has a "Worktrees to clean up" section (and `cleanup: <n>` in its header), other tasks' worktrees can likely go. Show the developer the list with its warnings (work that removal would lose: uncommitted files, commits not pushed, and git-ignored files such as a `.env` or a local database), and ask which to remove: all, some, or none. Run `factory clean <branch> [<branch>…]` with the branches they chose, the branches as arguments, never `--branch`, and nothing if they choose none. Never choose for them. Their branches and tasks stay. Carry on with the new task meanwhile.

## Start a task with another workflow: `/factory workflow <name> "<request>"`

Same as above (worktrees to clean up included), with `factory workflow` in place of `factory start`: `factory workflow <workflow name> "<request>" --branch <name> --title "<title>"`. The developer can also give a folder or a git URL in place of the name. The task runs that workflow instead of the project's, to the end; the following steps need nothing more.

The CLI looks for the workflow on this machine, then on the marketplace, and downloads it: there is nothing to install first.

- If its output has a "Workflow" section, tell the developer in one line which repo the workflow was downloaded from.
- If it answers `workflow not found`, ask the developer for the workflow's git URL, showing the installed workflows it lists in case they meant one of them, then run the same command with the URL in place of the name.
- If it answers that the workflow `has an update`, nothing was started. Ask the developer whether to update it, showing the link it gives so they can see the changes, then run the same command with `--update`, or with `--no-update` to keep the installed version. Never choose for them.
- If it lists several workflows of the same name, ask the developer which one, then run the same command with its URL. Never pick one yourself, and never look for a URL elsewhere.

`/factory workflow <name>` without a request: run `factory workflow <name>`. It finds and checks the workflow without starting a task; show the developer what it needs. Add `--default` only when they want it for the whole project, `--global` only when they want it for every project of their machine that has no workflow of its own; `factory workflow <name> --uninstall` deletes an installed workflow.

## The loop

You are the orchestrator: you run the loop and talk to the developer. The steps' work goes to subagents that `factory run` starts headless, each with the coding agent its workflow agent names (`claude -p`, `codex exec` or `opencode run`).

Every `factory` output is a Markdown document with a YAML header. Read the header, then act on `type`:

| `type`    | What you do |
| --------- | ----------- |
| `agent`, `reviews`, `script` | Start `factory run` in the background (for example with the Bash tool's background mode), then `factory wait` in the background too. `factory run` runs this step and the ones after it until the developer is needed, and its output is the step to do next. While it works, `factory log` shows where the subagent stands: tell the developer in a line when they ask, or now and then on a long step. Its `silent_for` says how long the subagent has written nothing: when it is long and the log's last line is not a long command, tell the developer the subagent may be stuck, and let them decide. The agent reviews of a step run side by side: `factory log` then shows each of them, and `silent_for` is the longest silence. |
| `human`   | Show the developer the deliverable the step names, or the previous step's (spec, plan, mockup or test plan) and ask for their answer. Before ending your turn, start `factory wait` in the background: the developer may answer in factory ui instead of here. They approve here: `factory approve`. They give feedback here: `factory feedback "<text>"`. At the human test, first start the task's local stack as the step's "Local stack" section says, and stop it once the developer has answered. Then pick the destination among those the step lists, for example `--goto build` for a bug or `--goto spec` for a change to the spec. Feedback given in factory ui comes without a destination: the step then shows a "Destination to choose" section, and you pick it the same way. |

An `agent` step also shows the subagent's instructions. They are not for you: do not follow them, and do not ask the developer what they say to ask. The subagent does it, and its question reaches you through `factory wait`.

Start again with the next output until `status: done`.

- When a background `factory wait` ends with `question: pending` in its header, a subagent asks the developer something with `factory ask`: put the question to them as it is, then pass on their answer with `factory answer "<answer>"` (add `--id <n>` when several are pending, as when reviewers run side by side). The subagent resumes by itself. Then start `factory wait` again while `factory run` goes on. Any other `factory wait` output that arrives while `factory run` works can be ignored: the run's own output says what comes next.
- If `factory run` returns `type: run` with `outcome: failed`, a subagent failed, or its background work was cut before it finished (the output says so, even with `exit_code: 0`): show the developer the end of its log, then run `factory run` again if they want to retry, or carry out the step yourself and run `factory done`.
- If the header has `report`, the task came back with a report to fix: `factory run` hands it to the subagent. When you do a step yourself, fix every point of the report first; if the report says its reviews were done before the developer's feedback, the feedback wins where the two disagree.
- When the developer asks for a change while a step is running, or at any step that is not `human`, do not wait for a human step and do not edit the spec or the mockup yourself: run `factory feedback "<text>" --goto <step>` right away, in their words. Pick the agent step that must act on it, for example `spec` for a change to what is built, `mockup` for its look, `build` for the code; ask them only when you cannot tell. The subagent at work finishes, then that step gets the feedback, without a review first. The output says `type: feedback` and `outcome: queued`: do what it says, and never start a second `factory run` while one works. For feedback on several steps, run the command once per step. This is not the way to answer a subagent's question: that is `factory answer`.
- If the step shows "Developer feedback", it goes to the subagent the same way; handle it first when you do the step yourself.
- If `status: blocked`, show the developer the summary of failed reviews and ask whether to continue, and start `factory wait` in the background as at a human step. If they continue: `factory approve`, or, if they ask for a change, `factory feedback "<text>" --goto <step>`, which also resumes the task. Otherwise, stop there.
- When a background `factory wait` ends at a human step, its output is the step to do now: the developer answered in factory ui (`last_outcome` says how). Tell them in one line what they decided there, then carry on with that step. If you already moved on because they answered here, ignore it. If it says `outcome: timeout`, ask the developer again.
- The `pr` step runs in a subagent like the others: it commits what is not committed yet, opens one PR per changed repo and closes the step. When the task is done, give the developer the PR links.
- If `factory run` cannot start the coding agent (not installed, not signed in), carry out the step yourself: follow its role and prompt in the worktree given under "Context", then run `factory done`. For a `reviews` step, run each agent review listed, write its report where the step says with a YAML header `verdict: pass` or `verdict: fail`, then run `factory done`. At the `pr` step, commit the changes the step lists as uncommitted, then open one PR per repo listed under "Changed repos" with your own tools (for example `gh pr create`), each linking to the others, then run `factory done --pr <url> --pr <url>`, in the order of the list.

### In Codex

- factory writes in `~/.factory` and starts other coding agents, which Codex's sandbox blocks. Run every `factory` command outside the sandbox: ask for that approval with the command, and offer the developer to remember it for commands that start with `factory`.
- Nothing wakes you up when a background command ends: stay in your turn and wait. Start `factory run`, then `factory wait`, each as a command that keeps running, and check on both until one ends. Never start a second `factory run` while the first one works. If `factory wait` ends with `question: pending`, ask the developer and end your turn; when they reply, pass on the answer, start `factory wait` again and go on waiting for the same `factory run`.
- At a human step, ask the developer and end your turn. Do not start `factory wait`: if they answered in factory ui instead, `factory step` gives the next step when they come back to you.

## Updates

When the first line of a `factory` output starts with `> **Update available:**`, a new CLI release or newer skills are out. Tell the developer what the line says and offer to update. If they agree, run `factory update`: it replaces the CLI with the latest release and updates the skills. Report what it changed, then carry on with `factory step`. If they decline, carry on without updating. Ask once per session.

## Resume a task

After a closed session: `factory status` lists open tasks, then `factory step --branch <name>` gives back the step where the task stopped. `factory step` changes nothing: call it as often as you need.

## Rules

- Work in the task's worktrees, never in the original repos. A task can have one worktree per repo of the stack: they are listed under "Context".
- You may run the tests while building, but `factory done` decides whether the control passes.
- Never answer a subagent's question in the developer's place: ask them.
- If the CLI returns an error, read the message and fix the cause; do not work around the process.
