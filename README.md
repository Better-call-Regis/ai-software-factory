# factory: Local Software Factory

`factory` takes a feature request through a full process, from spec to pull request, with Claude Code doing the work. You type `/factory "add a PDF export"` in Claude Code; factory writes the spec, waits for your approval, plans, writes the failing tests, builds, runs your tests and code reviews, prepares a test plan for you, and opens the PRs.

The `factory` CLI holds the process, the state, the git worktrees and the gates. A Claude Code skill teaches Claude the loop: Claude orchestrates and talks to you, and `factory run` hands each step to a headless subagent of the coding agent you pick, Claude Code, OpenCode or Codex. Everything runs on your machine, in your repos.

Open source (Apache-2.0), by Diag n'Grow.

## Install

On macOS or Linux, run:

```bash
curl -fsSL https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/install.sh | sh
```

The script installs the `factory` CLI in `~/.local/bin`, the Claude Code skills and the [AI Factory desktop app](#desktop-app): `~/Applications/AI Factory.app` on macOS, an AppImage in `~/.local/share/ai-factory/` with an entry in the applications menu on Linux. It needs no admin rights, and no GitHub account: the repo is public. Make sure `~/.local/bin` is in your `PATH` (the script says so if it is not), then set up your project from its main repo:

```bash
factory --init
```

In a terminal, `factory --init` opens a Claude Code session that walks you through the setup: it asks you about the repos of your stack, the specs folder, the files to copy into worktrees and the control script, writes `.factory/config.yaml` and `.factory/control.sh` and commits them. From Claude Code, ask Claude to run the command above, then `factory --init`.

To open the pull requests, the default workflow uses the [GitHub CLI](https://cli.github.com), signed in (`gh auth login`).

### Install by hand

Download the binary for your platform from the [releases](https://github.com/Better-call-Regis/ai-software-factory/releases): `factory-darwin-arm64` (Apple Silicon), `factory-darwin-x64` (Intel Mac), `factory-linux-x64` or `factory-linux-arm64`. For example:

```bash
mkdir -p /tmp/factory-install && curl -fsSL -o /tmp/factory-install/factory-darwin-arm64 https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/factory-darwin-arm64
```

```bash
mkdir -p ~/.local/bin && mv /tmp/factory-install/factory-darwin-arm64 ~/.local/bin/factory && chmod +x ~/.local/bin/factory
```

If macOS refuses to open it, remove the quarantine flag:

```bash
xattr -d com.apple.quarantine ~/.local/bin/factory
```

`factory update --app` then installs the desktop app. Each release also ships a `checksums.txt` with the SHA-256 of every CLI binary.

## Use

In Claude Code, from the project repo:

```text
/factory "add a PDF export to the reports page"
```

Claude creates a branch and one worktree per repo of your stack, then follows the process. It stops at each human step and shows you the deliverable:

- **Spec and plan validation.** Approve, or give feedback: Claude reworks the document and comes back.
- **Human test.** Claude gives you a test plan. Report a bug or ask for a change: Claude sends it back to the build or to the spec.
- **Blocked task.** After too many failed reviews in a row (15 by default), Claude asks you whether to continue.

When everything passes, Claude opens one PR per changed repo, each linking to the others. Your original repos are never touched: all work happens in the worktrees.

To resume after closing Claude Code, ask Claude to resume the factory task, or run `factory status`.

### Subagents: `factory run`

The session you talk to is the orchestrator: it runs the loop and talks to you. The work of each step goes to a subagent: Claude starts `factory run` in the background, and `factory run` runs the step headless with the coding agent named by the step's workflow agent, then the steps after it, until you are needed (a human step, a blocked task, the end).

| Coding agent  | Command it runs                                                |
| ------------- | -------------------------------------------------------------- |
| `claude-code` | `claude -p --output-format stream-json --permission-mode auto` |
| `opencode`    | `opencode run --format json --auto --standalone`               |
| `codex`       | `codex exec --json --sandbox workspace-write`                  |

Each workflow agent names its coding agent and model in its header (`coding_agent: claude-code`, `model: opus`); the project's `run` section can change them (see [Configuration](#configuration)). You can mix them: a Claude orchestrator can have OpenCode write the code and Claude Code write the spec. The subagent runs in the task's main worktree, and nobody is there to approve its actions. Claude Code runs in auto mode, with access to all the task's worktrees: it checks each action and blocks the ones it judges risky; the subagent then does without, or asks you. This lowers the risk, it is not a sandbox. `permissions: bypass` in the `run` section turns the checks off. opencode approves everything (`--auto`). `FACTORY_CLAUDE_BIN`, `FACTORY_OPENCODE_BIN` and `FACTORY_CODEX_BIN` point to another binary; opencode is also looked for in `~/.opencode/bin`.

- **Sandbox.** On macOS, a Claude Code or opencode subagent, with every program it starts, writes only in the task's worktrees and what it needs to run: the git folders of the task's repos, factory's state, temporary folders, and the folders of coding agents and package managers (`~/.claude`, `~/.npm`, `~/.cache`…). The original repos' files, the other tasks' worktrees and your Claude Code settings are read-only. If a tool needs another folder, add it to `run.writable`; `run.sandbox: false` turns the sandbox off. Reading and the network are not limited, and the workflow's scripts (control, setup, reviews) run outside it. codex uses its own sandbox, which also cuts the network by default. On Linux, only codex is sandboxed.
- **Force push.** Claude Code and opencode refuse `git push --force` and its usual variants. The rule reads the command's text, so protect your shared branches on the git host too.
- **Updates.** The first `factory run` of a task updates the coding agents its workflow uses (`claude update`, `opencode upgrade`, `codex update`), so that a model alias such as `opus` means the latest model. The update stays on the release channel you installed: Homebrew's `claude-code` follows the stable channel, days behind `claude-code@latest`. A failed update is reported and the task goes on; nothing is updated while a subagent of another task runs, nor when a `FACTORY_*_BIN` variable names the binary. Set `FACTORY_AGENT_UPDATE=off` to turn it off.
- **Progress.** The subagent's output goes to a log, in `~/.factory/runs/<project>/<branch>/`. `factory log` shows its last lines as readable text; the dashboard shows it live.
- **Questions.** When a subagent needs you, it runs `factory ask "<question>"`, which waits for your answer. Claude sees the question (`factory wait` wakes up) and asks you; it passes your answer on with `factory answer "<answer>"`. You can also answer in the dashboard. `factory ask` hands back every 90 seconds without an answer, under the 2 minutes coding agents give a shell command: the subagent then runs it again, and the question stays pending until you answer.
- **Failure.** When a subagent fails, `factory run` stops with the end of its log; the step stays open. Claude tells you, then runs it again or carries out the step itself.

Without `factory run`, the loop still works as before: Claude carries out each step itself and runs `factory done`.

### Local dashboard

```bash
factory ui
```

Opens a dashboard in your browser, served on `127.0.0.1:4317` and nowhere else. Pick a project and a task in the two lists at the top to follow it step by step: the document to approve, the plan tasks ticked by the builder, the changes in each worktree, the reviewers' verdicts and the history. The stepper shows how many review rounds ran, and how many times a step ran again. Each task shows its API cost, in total and per step, and the list of finished tasks shows the total of each: factory reads the token counts in the Claude Code transcripts (`~/.claude/projects/`) of the sessions that worked on the task, subagents included, and prices them at Anthropic's API list prices. On a Claude subscription, this is what the same work would cost on the API. The home page also lists the 5 most recently finished tasks, with a link to all finished tasks. A panel blinks orange when a task waits for you; approve or send feedback from the page: at each human step Claude waits for your answer with `factory wait` in the background, so it resumes by itself. The header says whether an update is available and has a button to check again. `--port <n>` picks another port, `--no-open` does not open the browser.

When a subagent started by `factory run` asks you something with `factory ask`, the dashboard shows its question in an orange panel, with a box to answer it there. While a subagent works, the step's panel shows its coding agent, its model and the end of its log.

Claude may also ask you something in Claude Code in the middle of a step, for example a question about the request while it writes the spec. factory adds hooks to your Claude Code settings (`~/.claude/settings.json`) that run `factory signal` when Claude asks a question, needs a permission or ends its turn, and again when you answer. The dashboard then shows Claude's question in an orange panel; answer it in Claude Code. The hooks do nothing outside a factory task.

### Desktop app

The same dashboard also runs as a desktop app, **AI Factory**, in a window of its own instead of a browser tab. The install script installs it; `factory update` keeps it up to date with the CLI. The app runs the installed CLI (`~/.local/bin/factory`, or `factory` on your `PATH`): it starts `factory ui` on a free port of `127.0.0.1` and shows the page it serves; quitting the app stops the server. The dashboard is therefore always the one of your CLI's version. Links to pull requests open in your browser. When a task starts waiting for you (a step to approve or test, a question from Claude, Claude's turn ended, a blocked task) and the window is not in front, the app sends a desktop notification; macOS asks once whether to allow them. The app exists for macOS on Apple Silicon and Linux x64; Windows is not supported yet. On Linux, the AppImage needs FUSE 2 (`libfuse2`).

To run or build it from a clone of this repo, you need [Rust](https://rustup.rs) 1.92 or later and, on Linux, the [Tauri system dependencies](https://tauri.app/start/prerequisites/):

```bash
bun install
bun run desktop:dev     # opens the app from the sources, running src/cli.ts
bun run desktop:build   # builds desktop/src-tauri/target/release/bundle/macos/AI Factory.app
```

`FACTORY_CLI=<path>` makes the app run another CLI. Opened from the Finder or a menu, the app gets the system's default `PATH`, not your shell's: the CLI then runs `git` and your scripts with that `PATH`.

## The default process

| Step              | Type    | What happens                                                                                                                           |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `spec`            | agent   | Writes the spec in your specs folder                                                                                                   |
| `spec-validation` | human   | You approve or give feedback                                                                                                           |
| `plan`            | agent   | Writes the implementation plan                                                                                                         |
| `plan-validation` | human   | You approve or give feedback                                                                                                           |
| `tests`           | agent   | Writes the failing tests of the plan, before any code (TDD)                                                                            |
| `build`           | agent   | Writes the code until the failing tests pass                                                                                           |
| `control`         | script  | Runs `.factory/control.sh`; on failure, back to `build` with the report                                                                |
| `reviews`         | reviews | Runs the full tests and `/code-review`, at `high` on the first round, `medium` on the second, `low` after; on failure, back to `build` |
| `test-plan`       | agent   | Writes the test plan you will follow by hand                                                                                           |
| `human-test`      | human   | You test; feedback goes back to `build` or `spec`                                                                                      |
| `pr`              | agent   | Opens one PR per changed repo                                                                                                          |

## Commands

You rarely type these yourself: Claude does, through the skill. They are useful to check on a task.

| Command                                                                           | What it does                                                                                                                                     |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `factory --init [--project]`                                                      | Sets up the project. Runs by itself when no config is found.                                                                                     |
| `factory start "<request>" --branch <name> --title "<title>" [--workflow <name>]` | Creates a task and its worktrees; the agent picks the branch and a short title. `--workflow` runs an installed workflow instead of the project's |
| `factory step [--branch <name>]`                                                  | Shows the step to do now, without changing anything                                                                                              |
| `factory done [--branch <name>] [--pr <url>…]`                                    | Closes the step, runs scripts and reviews                                                                                                        |
| `factory run [--branch <name>] [--once]`                                          | Runs the steps headless, each in a subagent, until you are needed                                                                                |
| `factory log [--branch <name>] [--lines <n>]`                                     | Shows the end of the latest subagent's log                                                                                                       |
| `factory ask "<question>"`                                                        | A subagent asks you something; waits for the answer and prints it                                                                                |
| `factory answer "<answer>" [--id <n>]`                                            | Answers a subagent's pending question                                                                                                            |
| `factory wait [--branch <name>]`                                                  | Waits for your answer in `factory ui` or a subagent's question, then returns the next step                                                       |
| `factory approve [--branch <name>]`                                               | Approves a human step, or continues a blocked task                                                                                               |
| `factory feedback "<text>" [--goto <step>]`                                       | Passes on your feedback                                                                                                                          |
| `factory status`                                                                  | Lists open tasks and their workflow, for this project or for all projects                                                                        |
| `factory add-workflow <folder or git URL> [--default]`                            | Adds a workflow, for a task to run with `--workflow`; `--default` also makes it the project's workflow                                           |
| `factory graph [process.yaml] [--default]`                                        | Draws a process: the file, the default workflow's or the project's                                                                               |
| `factory ui [--port <n>] [--no-open]`                                             | Opens the local dashboard in the browser                                                                                                         |
| `factory update`                                                                  | Updates the CLI and the skills to the latest release                                                                                             |

Every command prints Markdown with a YAML header, readable by you and by Claude.

## Configuration

`.factory/config.yaml` (or `factory.yaml` at the repo root, with `factory --init --project`):

```yaml
base_branch: main # branch the worktrees start from, and the PRs target
repos: # the repos of your stack; the first one holds the config
  - path: .
    copy: [.env] # git-ignored files to copy into each new worktree
  - path: ../api
    copy: [.env]
    base_branch: develop # optional: this repo starts from and targets another branch
specs_dir: specs/ # where specs, plans and test plans go
plans_dir: null # optional: where plans go, when not with the specs (e.g. tasks/)
reports_dir: null # default: ~/.factory/reports/<project>/<branch>/
max_failed_reviews: 15 # failed reviews in a row before asking you
workflow: null # default workflow; see below
setup: .factory/setup.sh # optional: run once per task, after its worktrees are created
stack: .factory/stack.sh # optional: started by the agent for the human test
run: # optional: the coding agent and model of factory run's subagents
  coding_agent: opencode # every workflow agent, and the agent reviews that name no agent
  model: opencode/deepseek-v4.1-flash-free
  permissions: auto # Claude Code subagents: auto (default) or bypass (no permission check)
  sandbox: true # macOS: subagents write only in the task's worktrees (default)
  writable: [] # more folders they may write in, e.g. [~/.wdm]
  agents: # per workflow agent or review id: wins over the rest
    spec: { coding_agent: claude-code, model: sonnet }
```

Without a `run` section, each subagent uses the `coding_agent` and `model` of its workflow agent's header, `claude-code` when it gives none. When the `run` section changes an agent's coding agent, the workflow's model no longer applies: give one in `run`, or the coding agent uses its own default. An agent review that names its `agent:` in `reviews.yaml` keeps it (`/code-review` is a Claude Code command) unless `run.agents.<review id>` changes it; one that names none runs with the `run` section's coding agent and model, `claude-code` and its default model without one.

`.factory/control.sh` is your control script: it runs your fast checks (lint, unit tests) and gets `--all` for the full test suite at the review step. It runs in the main worktree with these variables: `FACTORY_PROJECT`, `FACTORY_BRANCH`, `FACTORY_STEP`, `FACTORY_TASK_DIR`, `FACTORY_WORKTREES` (colon-separated) and `FACTORY_SLUG`.

`.factory/setup.sh`, when `setup` names it, prepares the task's own resources so that parallel tasks share nothing, typically a local database per task. `factory start` runs it once in the main worktree, after the worktrees are created and the `copy` files copied, with `FACTORY_PROJECT`, `FACTORY_BRANCH`, `FACTORY_TASK_DIR`, `FACTORY_WORKTREES` and `FACTORY_SLUG` (project and branch, lowercase, `[a-z0-9_]`, e.g. `demo_feat_pdf_export`). If it fails, the task is not created. `factory --init` offers to write it. Example:

```sh
#!/bin/sh
set -e
createdb "$FACTORY_SLUG" 2>/dev/null || true   # already there: keep it
echo "DATABASE_URL=postgres://localhost/$FACTORY_SLUG" >> .env
bun run db:migrate
```

factory does not remove worktrees, so it does not drop the database either: `dropdb <slug>` when you delete the task's worktrees.

`.factory/stack.sh`, when `stack` names it, starts the task's local stack for the human test: before showing you the test plan, the agent runs it in the background from the task's main worktree, with the same variables, gives you the URLs it prints, and stops it once you have answered. It starts the services from the worktrees in `FACTORY_WORKTREES`, never from your main repo, on ports no other task uses. Without it, the agent still starts the project from the worktrees when it runs locally. `factory --init` offers to write it.

## Specs

factory follows your project's spec format: the `spec` agent reads the specs already in your specs folder and writes the same way. If the project has no spec yet, the agent uses the `factory-spec-format` skill, installed by `factory --init`:

- one folder per task, named after the branch: `feat/pdf-export` gives `specs/feat-pdf-export/`;
- `spec.md` (problem, users, goals, non-goals, acceptance criteria `AC-1`, `AC-2`…, edge cases, open questions), `plan.md` (tasks and tests citing the ACs, with a traceability table) and `test-plan.md` (manual checks `TP-1`, `TP-2`… citing the ACs).

Once the first spec is written, later tasks follow it like any project format.

## Workflows

A workflow changes the process, the reviews or the agent prompts. It is a folder with any of `process.yaml`, `reviews.yaml` and `agents/<name>.md`; every missing file falls back to the default workflow. It can also bring the skills it needs (see [Skills a workflow needs](#skills-a-workflow-needs)).

```bash
factory add-workflow ./workflows/house                       # a folder in your repo
factory add-workflow git@github.com:my-team/factory-workflow.git   # a shared git repo
factory add-workflow ./workflows/house --default             # and make it the project's workflow
```

`factory add-workflow` checks the workflow and leaves the project's workflow as it is: a task runs it with `/factory workflow <name> "<request>"` (see below). With `--default`, it also becomes the project's workflow. A git workflow is cloned into `~/.factory/workflows/<name>`; adding it again pulls the latest version. The default workflow is in [`workflows/default/`](workflows/default/): start from a copy.

The project's workflow is the `workflow:` line of `.factory/config.yaml`, which `factory add-workflow --default` writes; without it, the project uses the default workflow. `factory status` and `factory graph` give the workflow in use in their header. Commit `.factory/config.yaml` so the team uses the same workflow; with a git workflow, each developer runs `factory add-workflow <git URL>` once to clone it, without `--default` since the config already names it. Open tasks follow the project's workflow at their next command.

### Run one task with another workflow

To run a single task with another installed workflow, for example an audit workflow from the marketplace, type in Claude Code:

```
/factory workflow audit-by-someone "Audit the billing module"
```

Claude runs `factory start "<request>" … --workflow audit-by-someone`. The name is a folder of `~/.factory/workflows/` (a git workflow also answers to its name without the `factory-` or `factory-workflow-` prefix), `default` for the default workflow, or a path. The task keeps that workflow to the end, whatever the project's `workflow:` line says; `factory status` and the dashboard show each task's workflow. When the name is not installed, the error lists the installed workflows.

To build a process with Claude, type `/factory-process` in Claude Code. Claude asks you what each step does, where it goes back to on failure, and which agent or review it runs; after each step it shows the whole process, drawn by `factory graph`:

```
┌─────────────────────────────────────┐◄──┐
│ build    agent builder              │   │
└──────────────────┬──────────────────┘   │
                   ▼                      │
┌─────────────────────────────────────┐   │
│ control  script .factory/control.sh ├───┘  on fail → build
└──────────────────┬──────────────────┘
                   ▼
                  done
```

An agent review can lower its level round after round. In `reviews.yaml`, `{level}` in the command takes one value of `levels` per round of the reviews step, and the last value stays for the rounds after; the count starts again after your feedback at a human step. The default workflow does:

```yaml
- id: code-review
  agent: claude-code
  command: /code-review {level}
  levels: [high, medium, low]
```

To keep one level, write it in the command and leave out `levels` (`command: /code-review high`); to change the steps, give your own list (`levels: [xhigh, high, medium]`).

A workflow meant to run with any coding agent leaves out `coding_agent` and `model` in its agents' headers, and `agent:` in its agent reviews, with a command written as plain instructions rather than a Claude Code command: each developer's `run` section then picks the coding agent, `claude-code` without one.

### Skills a workflow needs

A workflow lists the skills its agents and reviews use in `skills-lock.json`, the lock file of [`npx skills`](https://github.com/vercel-labs/skills), which pins each skill to a commit. To add one, in the workflow's folder:

```bash
npx skills add coreyhaines31/marketingskills --skill seo-audit --agent codex -y
```

Commit `skills-lock.json` and add `.agents/` to the folder's `.gitignore`. `factory add-workflow` installs the skills in the workflow's own folder (`.agents/skills/`), never in `~/.claude`, and lists what the workflow needs: its skills, and whether its coding agents are installed. `factory start` and `factory run` install what is missing or changed since. Each agent and review step gives the subagent the path of the skills, so they work with Claude Code, Codex and OpenCode.

This needs Node.js (`npx`; `FACTORY_NPX_BIN` points to another one) and access to the skills' repos. factory refuses a skill whose content does not match the lock file. A skill's instructions run with the subagents' permissions: read the skills of a workflow before you add it.

## Where files live

| Path                                       | Content                                |
| ------------------------------------------ | -------------------------------------- |
| `~/.factory/tasks/`                        | One JSON file per task                 |
| `~/.factory/worktrees/<project>/<branch>/` | The task's worktrees, one per repo     |
| `~/.factory/reports/`                      | Step reports: control output, reviews  |
| `~/.factory/runs/`                         | Logs of the subagents of `factory run` |
| `~/.factory/workflows/`                    | Workflows added from git               |
| `~/.claude/skills/factory/`                | The Claude Code skill                  |
| `~/.claude/skills/factory-spec-format/`    | The default spec format                |
| `~/.claude/skills/factory-process/`        | The process builder                    |
| `~/.claude/settings.json`                  | Hooks that run `factory signal`        |
| `~/.factory/signals/`                      | What Claude waits for, per task        |

Set `FACTORY_HOME` to move `~/.factory`.

## Update and uninstall

When a new release or newer skills are out, every `factory` command says so on its first line, and Claude offers to update. To update yourself:

```bash
factory update
```

It downloads the latest release from GitHub, checks it, replaces the binary and updates the skills, the hooks and the desktop app if it is installed (`factory update --app` installs it). Restart AI Factory after an update. factory checks for a new release at most once a day; set `FACTORY_UPDATE_CHECK=off` to turn the check off.

To uninstall:

```bash
rm ~/.local/bin/factory
```

```bash
rm -rf ~/Applications/"AI Factory.app"   # macOS
rm -rf ~/.local/share/ai-factory ~/.local/share/applications/ai-factory.desktop   # Linux
```

```bash
rm -rf ~/.claude/skills/factory ~/.claude/skills/factory-spec-format ~/.claude/skills/factory-process ~/.factory
```

Then remove the hooks whose command starts with `factory signal` from `~/.claude/settings.json`.

The second command also deletes open tasks and their worktrees: remove worktrees first with `git worktree prune` in your repos if you remove `~/.factory` while tasks are open.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[Apache-2.0](LICENSE)
