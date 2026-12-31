# factory reference

Every setting, command and file of factory. To start, read the [README](../README.md).

## Install by hand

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

## Commands

You rarely type these yourself: your coding agent does, through the skill. They are useful to check on a task.

| Command                                                                 | What it does                                                                                         |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `factory --init [--project]`                                            | Sets up the project. Runs by itself when no config is found.                                         |
| `factory start "<request>" --branch <name> --title "<title>"`           | Creates a task and its worktrees; the agent picks the branch and a short title                       |
| `factory workflow <name> "<request>" --branch <name> --title "<title>"` | The same with another workflow, downloaded from the marketplace when it is not on this machine       |
| `factory step [--branch <name>]`                                        | Shows the step to do now, without changing anything                                                  |
| `factory done [--branch <name>] [--pr <url>…]`                          | Closes the step, runs scripts and reviews                                                            |
| `factory run [--branch <name>] [--once]`                                | Runs the steps headless, each in a subagent, until you are needed                                    |
| `factory log [--branch <name>] [--lines <n>]`                           | Shows the end of the latest subagent's log                                                           |
| `factory ask "<question>"`                                              | A subagent asks you something; waits for the answer and prints it                                    |
| `factory answer "<answer>" [--id <n>]`                                  | Answers a subagent's pending question                                                                |
| `factory wait [--branch <name>]`                                        | Waits for your answer in `factory ui` or a subagent's question, then returns the next step           |
| `factory approve [--branch <name>]`                                     | Approves a human step, or continues a blocked task                                                   |
| `factory feedback "<text>" [--goto <step>] [--branch <name>]`           | Passes on your feedback, at a human step or [while a step is running](#feedback-at-any-time)         |
| `factory status`                                                        | Lists open tasks and their workflow, for this project or for all projects                            |
| `factory clean [<branch>…]`                                             | Lists the worktrees to clean up, or removes those of the given branches; branches and tasks stay     |
| `factory workflow <name, folder or git URL> [--default] [--global]`     | Finds and checks a workflow, no task started; `--default`: project's workflow, `--global`: machine's |
| `factory workflow <name> --uninstall`                                   | Deletes an installed workflow, unless a default or an open task uses it                              |
| `factory graph [process.yaml] [--default]`                              | Draws a process: the file, the default workflow's or the project's                                   |
| `factory ui [--port <n>] [--no-open]`                                   | Opens the local dashboard in the browser                                                             |
| `factory update`                                                        | Updates the CLI and the skills to the latest release                                                 |

Every command prints Markdown with a YAML header, readable by you and by your coding agent.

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
cleanup_after_days: 14 # days without activity before a task's worktrees are proposed for cleanup
run: # optional: the coding agent and model of factory run's subagents
  coding_agent: opencode # every workflow agent, and the agent reviews that name no agent
  model: opencode/deepseek-v4.1-flash-free
  permissions: auto # Claude Code subagents: auto (default) or bypass (no permission check)
  sandbox: true # macOS: subagents write only in the task's worktrees (default)
  writable: [] # more folders they may write in, e.g. [~/.wdm]
  max_parallel_agents: 4 # agent reviews of one step that run at the same time (default)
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

factory does not drop the database when it removes a task's worktrees (see [Clean up worktrees](#clean-up-worktrees)): `dropdb <slug>` when you clean them up.

`.factory/stack.sh`, when `stack` names it, starts the task's local stack for the human test: before showing you the test plan, the agent runs it in the background from the task's main worktree, with the same variables, gives you the URLs it prints, and stops it once you have answered. It starts the services from the worktrees in `FACTORY_WORKTREES`, never from your main repo, on ports no other task uses. Without it, the agent still starts the project from the worktrees when it runs locally. `factory --init` offers to write it.

## Workflow reference

A workflow changes the process, the reviews or the agent prompts. It is a folder with any of `process.yaml`, `reviews.yaml` and `agents/<name>.md`; every missing file falls back to the default workflow. It can also bring the skills it needs (see [Skills a workflow needs](#skills-a-workflow-needs)).

There is nothing to install beforehand. To run a task with a workflow, type its name in your coding agent (`$factory` in place of `/factory` in Codex):

```
/factory workflow web "Add a pricing page"
```

factory looks for `web`:

1. on your machine: the project's `workflows/web/` folder, then the workflows already downloaded in `~/.factory/workflows/`;
2. on the [marketplace](https://augmented-software-factory.com/marketplace/): the public GitHub repo named `factory-workflow-web` (or `factory-web`, or `web`) with the topic `software-factory-workflow`. It is downloaded, checked and used right away, and factory says which repo it comes from. When several repos have that name, factory lists them and downloads none. GitHub limits searches made without an account: when it refuses one, factory asks again with the GitHub CLI if you are signed in;
3. otherwise, it asks you for the workflow's git URL.

The task keeps that workflow to the end, whatever the project's workflow is; `factory status` and the dashboard show each task's workflow. In place of a name, you can give a folder or a git URL, and `default` is the default workflow.

A workflow holds instructions and scripts that run on your machine, and anyone can publish one on the marketplace: check the repo factory names before you use a workflow you do not know.

Without a request, the same command finds and checks a workflow, and says what it needs, without starting a task:

```bash
factory workflow web                                                 # by its name
factory workflow ./workflows/house                                   # a folder in your repo
factory workflow git@github.com:my-team/factory-workflow-house.git   # a git repo, public or private
factory workflow web --default                                       # and make it the project's workflow
factory workflow web --global                                        # and make it the machine's workflow
factory workflow web --uninstall                                     # delete an installed workflow
```

At each `factory workflow <name>`, factory checks whether the repo of a downloaded workflow has a newer version. If so, your agent asks you whether to update it, with a link to the changes, before it starts anything; `--update` and `--no-update` answer in advance. Open tasks that use the workflow follow the new version. When the repo cannot be reached, factory uses the installed version. A task started with the project's workflow (`/factory "<request>"`) does not check. Giving the git URL again pulls the latest version without asking. The default workflow is in [`workflows/default/`](../workflows/default/): start from a copy.

The project's workflow is the `workflow:` line of `.factory/config.yaml`, which `--default` writes (the workflow's short name when it names the same folder). Without it, the project uses the machine's workflow: the `workflow:` line of `~/.factory/config.yaml`, which `--global` writes, and which holds nothing else for now. Both are run inside a project, `--global` too, since the workflow is checked against the project's config (outside one, factory offers to set the project up first). With both, the workflow is checked once, then each file is written: when one cannot be (a read-only file, for example), the command fails naming it, and says the other was written. Without either, it uses the default workflow. The machine's workflow can only be the default workflow or an installed one, never a project's own folder, even in a project with a `workflows/<name>` of the same name; when it names a workflow no longer on the machine, the commands that need it fail with "workflow not found", naming `~/.factory/config.yaml`. `factory status` and `factory graph` give the workflow in use in their header. Commit `.factory/config.yaml` so the team uses the same workflow: a developer who does not have it gets it from the marketplace at their first task. If it is not on the marketplace, each developer runs `factory workflow <git URL>` once.

`factory start` records the workflow of every task, whatever chose it (the command, the project, the machine or `default`): changing a default never changes the workflow of a task already started. Before it writes a new default, `--default` and `--global` also record their current workflow in the tasks, open or done, started before this rule, when the change would move them.

`factory workflow <name> --uninstall` deletes `~/.factory/workflows/<name>`, its skills included; `<name>` is the folder name or its short name (`web` for `factory-workflow-web`), and when two installed folders share that short name, or none matches, it says which folders are installed. Only installed workflows go: not the default workflow, nor a project's own `workflows/<name>`. It refuses, deleting nothing, when the workflow is the machine's workflow, the workflow of a project factory knows (a project with a task) or of the project it runs in, or the workflow of an open task, whether named by its name, its folder or its git URL: it says which, and what to change first. A project config it cannot read is reported as a warning and does not block. The workflow of a finished task can go: the task stays in the dashboard's history, with its steps as its history recorded them.

To build a process, type `/factory-process` in your coding agent (`$factory-process` in Codex). It asks you what each step does, where it goes back to on failure, and which agent or review it runs; after each step it shows the whole process, drawn by `factory graph`:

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

An agent review can lower its level round after round. In `reviews.yaml`, `{level}` in the command takes one value of `levels` per round of the reviews step, and the last value stays for the rounds after; the count starts again after your feedback. The default workflow does:

```yaml
- id: code-review
  agent: claude-code
  command: /code-review {level}
  levels: [high, high, medium, medium, medium, low]
  repos: changed
```

To keep one level, write it in the command and leave out `levels` (`command: /code-review high`); to change the steps, give your own list (`levels: [xhigh, high, medium]`).

With `repos: changed`, an agent review runs once in each repo the task changed, from that repo's folder, and one `fail` fails the step. factory gives the reviewer the list of changed files, committed or not, new files included. The report's header must list the files it reviewed:

```yaml
verdict: pass
reviewed:
  - src/export.ts
  - test/export.test.ts
```

A pass that leaves a changed file out is refused: `factory run` asks the reviewer once more, then stops and names the files. The list is what the reviewer declares: it catches a forgotten repo or file, not a careless reading. Without `repos`, an agent review runs once, in the main worktree, whatever the task changed elsewhere: keep that for a review that does not read the changes.

The agent reviews of one `reviews` step run side by side, 4 at most per task: set `run.max_parallel_agents` in the config to change it, `1` to run them one after the other. With `repos: changed`, each repo counts as one. The script reviews run after them, one at a time. The step waits for every verdict, then writes one report. The reviewers share the task's worktrees: if yours change files or start a server on a fixed port, use `1`. Two `reviews` steps in `process.yaml` still follow each other; to run their reviews together, put them in one `reviews.yaml`.

A workflow meant to run with any coding agent leaves out `coding_agent` and `model` in its agents' headers, and `agent:` in its agent reviews, with a command written as plain instructions rather than a Claude Code command: each developer's `run` section then picks the coding agent, `claude-code` without one.

### Skills a workflow needs

A workflow lists the skills its agents and reviews use in `skills-lock.json`, the lock file of [`npx skills`](https://github.com/vercel-labs/skills), which pins each skill to a commit. To add one, in the workflow's folder:

```bash
npx skills add coreyhaines31/marketingskills --skill seo-audit --agent codex -y
```

Commit `skills-lock.json` and add `.agents/` to the folder's `.gitignore`. factory installs the skills in the workflow's own folder (`.agents/skills/`), never in `~/.claude`, when it finds the workflow, and again at `factory run` when one is missing or changed since. `factory workflow <name>` lists what the workflow needs: its skills, and whether its coding agents are installed. Each agent and review step gives the subagent the path of the skills, so they work with Claude Code, Codex and OpenCode.

This needs Node.js (`npx`; `FACTORY_NPX_BIN` points to another one) and access to the skills' repos. factory refuses a skill whose content does not match the lock file. A skill's instructions run with the subagents' permissions: read the skills of a workflow before you add it.

## The default process

| Step              | Type    | What happens                                                                                                                                                         |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec`            | agent   | Writes the spec in your specs folder                                                                                                                                 |
| `spec-validation` | human   | You approve or give feedback                                                                                                                                         |
| `plan`            | agent   | Writes the implementation plan                                                                                                                                       |
| `plan-validation` | human   | You approve or give feedback                                                                                                                                         |
| `tests`           | agent   | Writes the failing tests of the plan, before any code (TDD)                                                                                                          |
| `build`           | agent   | Writes the code until the failing tests pass                                                                                                                         |
| `control`         | script  | Runs `.factory/control.sh`; on failure, back to `build` with the report                                                                                              |
| `reviews`         | reviews | Runs the full tests and `/code-review` in each changed repo, at `high` on the first two rounds, `medium` on the next three, `low` after; on failure, back to `build` |
| `test-plan`       | agent   | Writes the test plan you will follow by hand                                                                                                                         |
| `human-test`      | human   | You test; feedback goes back to `build` or `spec`                                                                                                                    |
| `pr`              | agent   | Commits what is not committed yet, then opens one PR per changed repo; closes without a PR only if nothing changed                                                   |

## Feedback at any time

You do not have to wait for a human step to ask for a change: tell your coding agent, which runs `factory feedback "<text>" --goto <step>`. The rules, when the current step is not a human one:

- **Nothing is interrupted.** The subagent at work finishes and its work is kept; then the task goes to the step `--goto` names, which gets your feedback. A script finishes too.
- **No review first.** Agent reviews not started yet do not start. Those at work finish, but their verdict does not count as a failed review, nor does a script review that fails in the meantime, and the next round reviews everything again.
- **Findings are passed on.** When reviews failed in the meantime, the step gets their findings with your feedback, in a `report` that says they were written before it; where the two disagree, your feedback wins. A step before the one that fixes failed reviews (`on_fail`), such as `spec`, gets your feedback alone: the code is built and reviewed again after it. The findings stay in the reports folder, in `NN-reviews-before-feedback.md` or `NN-reviews.md`.
- **`--goto` is required** and names an agent step of the process. If the task has not reached that step yet, the feedback waits for it: no step is skipped.
- **Several feedbacks** for the same step are handed over together, in the order you gave them. For different steps, the task goes to the earliest one first; the others wait until the task reaches theirs.
- **When no `factory run` is at work**, the next one hands the feedback over before anything else.
- **On a blocked task**, feedback means that you want to go on: the task resumes at the step `--goto` names and the count of failed reviews goes back to zero. For a step the task has not reached yet, the feedback is kept and the task stays blocked.
- **A done task** takes no feedback: start a new one.

Until it is handed over, `factory step` shows where it goes, in `queued_feedback`. At a human step, feedback works as before: it goes to the previous agent step at a validation, and to one of the steps listed in `goto` where the step has them.

## Subagents: `factory run`

The session you talk to is the orchestrator: it runs the loop and talks to you. The work of each step goes to a subagent: Claude starts `factory run` in the background, and `factory run` runs the step headless with the coding agent named by the step's workflow agent, then the steps after it, until you are needed (a human step, a blocked task, the end).

| Coding agent  | Command it runs                                                |
| ------------- | -------------------------------------------------------------- |
| `claude-code` | `claude -p --output-format stream-json --permission-mode auto` |
| `opencode`    | `opencode run --format json --auto --standalone`               |
| `codex`       | `codex exec --json --sandbox workspace-write`                  |

Each workflow agent names its coding agent and model in its header (`coding_agent: claude-code`, `model: opus`); the project's `run` section can change them (see [Configuration](#configuration)). You can mix them: a Claude orchestrator can have OpenCode write the code and Claude Code write the spec. The subagent runs in the task's main worktree, and nobody is there to approve its actions. Claude Code runs in auto mode, with access to all the task's worktrees: it checks each action and blocks the ones it judges risky; the subagent then does without, or asks you. This lowers the risk, it is not a sandbox. `permissions: bypass` in the `run` section turns the checks off. opencode approves everything (`--auto`). `FACTORY_CLAUDE_BIN`, `FACTORY_OPENCODE_BIN` and `FACTORY_CODEX_BIN` point to another binary; opencode is also looked for in `~/.opencode/bin`.

- **Sandbox.** On macOS, a Claude Code or opencode subagent, with every program it starts, writes only in the task's worktrees and what it needs to run: the git folders of the task's repos, factory's state, temporary folders, and the folders of coding agents and package managers (`~/.claude`, `~/.npm`, `~/.cache`…). The original repos' files, the other tasks' worktrees and your Claude Code settings are read-only. If a tool needs another folder, add it to `run.writable`; `run.sandbox: false` turns the sandbox off. Reading and the network are not limited, and the workflow's scripts (control, setup, reviews) run outside it. codex uses its own sandbox, which also cuts the network by default. On Linux, only codex is sandboxed.
- **Force push.** Claude Code and opencode refuse `git push --force` and its usual variants. The rule reads the command's text, so protect your shared branches on the git host too.
- **Background work.** A Claude Code subagent may start agents and commands in the background. When it ends its turn, `claude -p` waits for them one hour (10 minutes without factory), then stops them: set `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` to change it (`0` waits forever). When it stopped some, the run counts as failed even if the subagent went on afterwards, since the work that was cut may be missing; a review's report from that run is dropped. Only a `pr` step the subagent already closed stays closed. Subagents cannot schedule a wakeup for themselves (`ScheduleWakeup`, `CronCreate`): the step would sit idle until then.
- **Updates.** The first `factory run` of a task updates the coding agents its workflow uses (`claude update`, `opencode upgrade`, `codex update`), so that a model alias such as `opus` means the latest model. The update stays on the release channel you installed: Homebrew's `claude-code` follows the stable channel, days behind `claude-code@latest`. A failed update is reported and the task goes on; nothing is updated while a subagent of another task runs, nor when a `FACTORY_*_BIN` variable names the binary. Set `FACTORY_AGENT_UPDATE=off` to turn it off.
- **Progress.** The subagent's output goes to a log, in `~/.factory/runs/<project>/<branch>/`. `factory log` shows its last lines as readable text and, in `silent_for`, how long the subagent has written nothing: a long command, or a stall. When several reviewers work, it shows each of them, and `silent_for` is the longest silence. factory never stops a silent subagent by itself. The dashboard shows the log live.
- **Questions.** When a subagent needs you, it runs `factory ask "<question>"`, which waits for your answer. Claude sees the question (`factory wait` wakes up) and asks you; it passes your answer on with `factory answer "<answer>"`. You can also answer in the dashboard. `factory ask` hands back every 90 seconds without an answer, under the 2 minutes coding agents give a shell command: the subagent then runs it again, and the question stays pending until you answer. If you answer between two calls, the next one hands the answer over.
- **Failure.** When a subagent fails, or its background work was cut, `factory run` stops with the end of its log; the step stays open. When one of several reviewers fails, those at work finish first, no other starts, and the retry runs only the reviews that have no report. Claude tells you, then runs it again or carries out the step itself.

In Codex, `factory` commands must run outside its sandbox: factory writes in `~/.factory` and starts other coding agents. Codex asks you to approve them.

Without `factory run`, the loop still works as before: Claude carries out each step itself and runs `factory done`.

## Local dashboard

```bash
factory ui
```

Opens a dashboard in your browser, served on `127.0.0.1:4317` and nowhere else. The home page lists your open sessions, those that wait for you first: the step at work, in orange with what is expected of you when it is your turn, then the title and the progress; hover a session to see its project and branch. The list at the top keeps one project's. To start a session, a button opens a coding agent in the folder of that project (the last one used when all are listed): Claude Code, Codex or OpenCode, as a desktop app or, marked CLI, in a terminal. The desktop apps and Claude Code open with `/factory` (`$factory` in Codex) typed and not sent; in the Codex and OpenCode CLIs, type it yourself. Only the agents installed on your machine have a button; Claude Code gets its own after its first use. On Linux, the CLIs open in `$TERMINAL`, else in `x-terminal-emulator`. The cross on a session removes it from the list, after a confirmation, for example when you deleted its coding agent session: factory forgets the task and its history, and keeps its branch and worktrees. A task that `factory run` is still working on cannot be removed. Open one to see its workflow as a tree: the steps done, the step at work, who does each one (a coding agent, a script or you), and the way back when a check or a review fails. The tree shows how many review rounds ran, and how many times a step ran again; click a step to see its history. Under it, tabs hold the log of the step or the reviewers' verdicts, the documents, the plan tasks ticked by the builder, the changes in each worktree, the API cost and the history. A document opens in a popup, where you can also approve it or send it back. So does a review report, from the history or from a reviewer that has given its verdict; of a long script output, the popup shows the last 500 lines. The other open sessions stay at the bottom, one click away. The Cost tab shows the task's API cost, in total and per step, and the list of finished tasks shows the total of each: factory reads the token counts in the Claude Code transcripts (`~/.claude/projects/`) of the sessions that worked on the task, subagents included, and prices them at Anthropic's API list prices. On a Claude subscription, this is what the same work would cost on the API. The home page also lists the 5 most recently finished tasks, with a link to all finished tasks. The YOU card, at the top of a session, turns orange when the task waits for you; approve or send feedback from there: at each human step Claude waits for your answer with `factory wait` in the background, so it resumes by itself. The header says whether an update is available and has a button to check again. An open session that cannot be shown, for example because `~/.factory/config.yaml` is invalid, is listed at the top of the home page with the reason. `--port <n>` picks another port, `--no-open` does not open the browser.

When a subagent started by `factory run` asks you something with `factory ask`, the YOU card shows its question, with a box to answer it there. While a subagent works, the log tab shows its coding agent, its model and the end of its log, newest line at the bottom. It says `live`, or `blocked` when the subagent has written nothing for more than 10 minutes: a stall, or a long command.

Claude may also ask you something in Claude Code in the middle of a step, for example a question about the request while it writes the spec. factory adds hooks to your Claude Code settings (`~/.claude/settings.json`) that run `factory signal` when Claude asks a question, needs a permission or ends its turn, and again when you answer. The YOU card then shows Claude's question; answer it in Claude Code. The end of Claude's turn does not count while `factory run` works on the task in the background: nobody waits for you then. The hooks do nothing outside a factory task.

### Workflows

The **Workflows** button, next to the project list, opens the workflows view, with three tabs. It covers every project factory knows (a project with a task, at the folder of its most recent task; of two clones with the same project name, only that one), whatever the project list shows. **Defaults** shows the machine's workflow, then one card per project: its workflow, its config file, and the workflow its new tasks start with, with where it comes from (project, machine or built-in). Each has a **Change** menu, listing the workflows it can take, and **Not set** to clear it, after a confirmation that names the file written. Tasks already started keep their workflow. When the workflow a project's new tasks would start with cannot be found, its card says so. **Installed** lists the default workflow, each project's own workflows (grouped by project) and the installed ones, each with its source (git remote or folder), its number of steps, its drawing on demand, a `machine default` badge and a `default of <project>` badge per project that uses it, and **Uninstall** (installed ones only). **Use as default…** opens a popup listing the machine and every project, to tick: a target that already has it is ticked and greyed, and one that cannot take it is greyed with the reason: a project's own workflow can only be its project's, an installed workflow with the same name as one of a project's own folders is shadowed in that project (by name, the project's folder runs), and a project whose folder or config cannot be read shows the error. Confirming checks the workflow once, writes each ticked target, and lists each with its file and whether it was written: one that fails (a read-only file, invalid YAML) shows its error, and the others are still written. **Marketplace** lists the marketplace's workflows, most stars first, with a filter: open one to see its steps, then **Install** it, or **Install and use as default…**, which opens the same popup first, after a confirmation that links its repo and lists the ticked targets. The list comes from the server, the same way as `factory workflow <name>` searches the marketplace, and is kept an hour in `~/.factory/cache/marketplace.json`; **Refresh** asks again, and is how a workflow published since shows up and can be installed. A repo named `default` cannot be installed, here or with `factory workflow <git URL>`: `default` always names the default workflow, so rename the repo. While an install or a refresh runs, the dashboard waits for it to end. When GitHub cannot be reached, the tab shows why, with the last list and its date. When a later page of a long list fails, the tab shows the workflows already fetched with why; they can be installed, and the next load asks for the whole list again. Without a known project, the project parts are hidden and the popup offers only the machine. The view does nothing the CLI cannot: `factory workflow <name> --default`, `--global` and `--uninstall`.

## Desktop app

The same dashboard also runs as a desktop app, **AI Factory**, in a window of its own instead of a browser tab. The install script installs it; `factory update` keeps it up to date with the CLI. The app runs the installed CLI (`~/.local/bin/factory`, or `factory` on your `PATH`): it starts `factory ui` on a free port of `127.0.0.1` and shows the page it serves; quitting the app stops the server. The dashboard is therefore always the one of your CLI's version. Links to pull requests open in your browser. When a task starts waiting for you (a step to approve or test, a question from Claude, Claude's turn ended, a blocked task) and the window is not in front, the app sends a desktop notification; macOS asks once whether to allow them. The app exists for macOS on Apple Silicon and Linux x64; Windows is not supported yet. On Linux, the AppImage needs FUSE 2 (`libfuse2`).

To run or build it from a clone of this repo, you need [Rust](https://rustup.rs) 1.92 or later and, on Linux, the [Tauri system dependencies](https://tauri.app/start/prerequisites/):

```bash
bun install
bun run desktop:dev     # opens the app from the sources, running src/cli.ts
bun run desktop:build   # builds desktop/src-tauri/target/release/bundle/macos/AI Factory.app
```

`FACTORY_CLI=<path>` makes the app run another CLI. Opened from the Finder or a menu, the app gets the system's default `PATH`, not your shell's: the CLI then runs `git` and your scripts with that `PATH`.

## Specs

factory follows your project's spec format: the `spec` agent reads the specs already in your specs folder and writes the same way. If the project has no spec yet, the agent uses the `factory-spec-format` skill, installed by `factory --init`:

- one folder per task, named after the branch: `feat/pdf-export` gives `specs/feat-pdf-export/`;
- `spec.md` (problem, users, goals, non-goals, acceptance criteria `AC-1`, `AC-2`…, edge cases, open questions), `plan.md` (tasks and tests citing the ACs, with a traceability table) and `test-plan.md` (manual checks `TP-1`, `TP-2`… citing the ACs).

Once the first spec is written, later tasks follow it like any project format.

## Clean up worktrees

Each task keeps one worktree per repo under `~/.factory/worktrees/<project>/<branch>/`. When a new task starts, `factory start` (and `factory workflow <name> "<request>"`) looks for other tasks of the project whose worktrees can likely go: every PR of the task merged or closed (as `gh` reports it), or no activity for `cleanup_after_days` days (14 by default), whatever the task's status. Tasks that a `factory run` works on, and those whose worktrees are already gone, are left out. When there are some, the output gains `cleanup: <n>` in its header and a "Worktrees to clean up" section: per task, its branch, title, status, why it is proposed, its last activity, and per worktree the uncommitted files, the git-ignored files and the commits not pushed, with a `⚠ will lose …` warning when removal would lose work (a worktree whose changes git cannot read shows `unknown` and a warning to check it first). Ignored files are listed as `git ls-files --others --ignored --exclude-standard --directory` gives them (a wholly ignored folder is one entry, such as `data/`), with the first three paths shown; entries inside a regenerable folder are left out: `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `.next`, `.nuxt`, `.turbo`, `.cache`, `.parcel-cache`, `.venv`, `venv`, `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.gradle`, at any depth. Without an upstream, a commit counts as not pushed when neither a remote branch nor the base branch holds it. Your agent asks you which to remove: nothing is removed without your choice. A PR `gh` cannot read (deleted repo, no access, not GitHub) skips the PR rule for that task only. When `gh` cannot be started, or a call runs out of time (the time spent in `gh` calls shares a 5-second budget), no other PR is asked. In both cases only inactivity counts for those tasks, and the section says so.

`factory clean` lists the same tasks. `factory clean <branch> [<branch>…]` removes the worktrees of the given tasks, candidates or not (`git worktree remove --force` in each repo, then the empty task folder): branches and task files stay, and the task records `worktrees_removed_at`. It refuses a task that a `factory run` works on, or the one your current directory is in. `factory clean` takes no option: name the branches as arguments (`factory clean --branch feat/x` fails without listing or removing anything). Each removed branch shows its changes summary taken just before removal, with the same `⚠ will lose …` warning. An error on one branch is reported as `Not removed` and the other branches are still handled; worktrees removed but not recorded in the task are reported as such. Either counts as failed (non-zero exit). A command that works in the worktree (`step`, `run`, `done`, `approve`, `feedback`) on a task whose worktree is gone fails with the command that brings it back: `git -C <repo> worktree prune && git -C <repo> worktree add <path> <branch>` (`prune` first, so it also works for a folder deleted by hand).

## Where files live

| Path                                       | Content                                 |
| ------------------------------------------ | --------------------------------------- |
| `~/.factory/tasks/`                        | One JSON file per task                  |
| `~/.factory/worktrees/<project>/<branch>/` | The task's worktrees, one per repo      |
| `~/.factory/reports/`                      | Step reports: control output, reviews   |
| `~/.factory/runs/`                         | Logs of the subagents of `factory run`  |
| `~/.factory/workflows/`                    | Workflows added from git                |
| `~/.factory/config.yaml`                   | The machine's workflow                  |
| `~/.factory/cache/marketplace.json`        | The marketplace list, kept an hour      |
| `~/.claude/skills/factory/`                | The skill, for Claude Code and OpenCode |
| `~/.claude/skills/factory-spec-format/`    | The default spec format                 |
| `~/.claude/skills/factory-process/`        | The process builder                     |
| `~/.agents/skills/`                        | The same three skills, for Codex        |
| `~/.claude/settings.json`                  | Hooks that run `factory signal`         |
| `~/.factory/signals/`                      | What Claude waits for, per task         |
| `~/.factory/open/`                         | Scripts that open a CLI in a terminal   |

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
rm -rf ~/.claude/skills/factory ~/.claude/skills/factory-spec-format ~/.claude/skills/factory-process ~/.agents/skills/factory ~/.agents/skills/factory-spec-format ~/.agents/skills/factory-process ~/.factory
```

Then remove the hooks whose command starts with `factory signal` from `~/.claude/settings.json`.

The second command also deletes open tasks and their worktrees: remove worktrees first with `git worktree prune` in your repos if you remove `~/.factory` while tasks are open.
