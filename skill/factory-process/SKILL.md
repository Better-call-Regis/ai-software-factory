---
name: factory-process
description: Builds or changes a factory process with the developer, one step at a time, asking questions and drawing the whole process after each step, and publishes it to the workflow marketplace. Use when the developer types /factory-process (or $factory-process in Codex), asks to create, design or change a factory process, workflow, step or review list, or asks to publish or share a workflow.
---

# Build a factory process

You build a workflow with the developer: a folder holding `process.yaml`, and when needed `reviews.yaml`, `agents/<name>.md` and `skills-lock.json`. At the end, `factory workflow` checks it, and with `--default` selects it for the project.

## Rules

- Ask one question at a time. When the answer is a choice, use AskUserQuestion with the options below; the developer can always answer something else. Ask in the developer's language.
- After every change to `process.yaml`, run `factory graph <folder>/process.yaml` and show the developer the drawing it returns, as is, in a code block. Never draw the process yourself.
- If `factory graph` fails, the error names the file and the step: fix the file, run it again, then go on.
- Write only the workflow's files. Write the YAML and Markdown files yourself.

## 1. Start

1. Run `factory graph` with no argument. It draws the project's current process; its header gives the `workflow` and the `process` file. Show the drawing.
2. Ask where to start from:
   - **Current process**: copy the `process` file of the header.
   - **Default process**: copy the `process` file given by `factory graph --default`.
   - **Empty**: no step yet.
3. Ask where the workflow lives:
   - **A folder in this repo** (propose `workflows/<name>/`): committed, so the team shares it.
   - **A git repo of its own**: write it in a local clone, the developer pushes it.
4. Create the folder and, unless the process is empty, its `process.yaml`. Run `factory graph <folder>/process.yaml` and show the drawing.

## 2. One step at a time

For each step to add, ask in this order:

1. **What happens at this step?**
   - `agent`: Claude does the work, following an agent prompt (`agents/<name>.md`).
   - `script`: a command run by the CLI in the worktree; the step fails when it exits with a non-zero code. It gets `FACTORY_PROJECT`, `FACTORY_BRANCH`, `FACTORY_TASK_DIR`, `FACTORY_STEP` and `FACTORY_WORKTREES`.
   - `reviews`: checks listed in a reviews file, scripts run by the CLI and reviews done by Claude.
   - `human: approve`: the developer approves a deliverable; their feedback goes back to the agent step before.
   - `human: feedback`: the developer tests and sends the task back to one of the steps listed in `goto`.
2. **Its id**: short, kebab-case, unique. Propose one.
3. **Its target**: the agent's name, the command, the reviews file (`reviews.yaml`), or `approve` / `feedback`.
4. **Where it goes back to.**
   - A `script` or `reviews` step can fail only with `on_fail`: propose the last agent step before it, usually the build.
   - A `human: feedback` step needs `goto`: the steps the developer can send the task back to.
5. **Where it goes**: after the last step by default, or after a step the developer names.

Then write the step to `process.yaml`, run `factory graph <folder>/process.yaml`, show the drawing, and ask what is next:

- **Add a step**
- **Change a step**
- **Remove a step**: also remove it from the `on_fail` and `goto` of the other steps.
- **Finish**

The file looks like this:

```yaml
steps:
  - id: spec
    agent: spec
  - id: spec-validation
    human: approve
  - id: build
    agent: builder
  - id: control
    script: .factory/control.sh
    on_fail: build
  - id: human-test
    human: feedback
    goto: [build, spec]
```

### Agents

The default workflow has the agents `spec`, `planner`, `test-writer`, `builder`, `test-planner` and `pr`. A workflow's `agents/<name>.md` replaces the default one of the same name. For a new agent, or one to replace, ask:

1. its role, in one sentence;
2. its coding agent and model (for example `claude-code` with `opus`), or none: then each developer's coding agent and its default model run it, which suits a workflow to share;
3. what it produces and where it writes it.

The default agents are in the `agents/` folder next to the `process` file of `factory graph --default`: read one to match the tone. Then write `agents/<name>.md`:

```markdown
---
name: <name>
role: <its role, in one sentence>
model: opus # leave out coding_agent and model to use the developer's own
---

<What the agent does, what it produces and where, and what it must not do.>
```

### Reviews

For a `reviews` step, ask for each review whether it is a script or a review done by Claude, then write `reviews.yaml` next to `process.yaml`. An agent review can lower its level on each round: `{level}` in the command takes one value of `levels` per round, and the last one stays. With `repos: changed`, the review runs once in each repo the task changed, and factory refuses a pass whose report does not list every changed file: set it on a code review, not on a review that does not read the changes.

```yaml
reviews:
  - id: full-tests
    script: .factory/control.sh --all
  - id: code-review
    agent: claude-code
    command: /code-review {level}
    levels: [high, high, medium, medium, medium, low]
    repos: changed
```

An agent review without `agent:` runs with the developer's coding agent (the project's `run` section, else `claude-code`): write its command as plain instructions, since `/code-review` exists only in Claude Code.

A workflow without `reviews.yaml` uses the default workflow's.

### Skills

When an agent or a review needs a public skill, the workflow carries it, so nobody installs it by hand. Ask the developer before adding a skill, giving its source: its instructions run with the subagents' permissions. Then, in the workflow's folder:

```bash
npx -y skills add <owner>/<repo> --skill <name> --agent codex -y
```

It writes `skills-lock.json`, which pins the skill to a commit, and puts the skill in `.agents/skills/` (`--agent codex` picks that folder; every coding agent can use it). Commit `skills-lock.json` and add `.agents/` to the folder's `.gitignore`: `factory workflow`, `factory start` and `factory run` install the skills in the workflow's folder, and each step gives the subagent their path. In the agent or the review, name the skill: "Use the <name> skill to…".

## 3. Finish

1. Ask the developer whether this workflow becomes the project's workflow, used by every task, or stays one they pick per task with `/factory workflow <name> "<request>"`.
2. If it becomes the project's workflow, run `factory status`. If the project has open tasks, tell the developer that they move to the new process at their next command: a task whose current step no longer exists stops. Ask whether to select the workflow now or once those tasks are done.
3. Run `factory workflow <folder>` (with its path, such as `./workflows/<name>`), with `--default` to make it the project's workflow. It checks every file of the workflow; with `--default` it also selects it in `.factory/config.yaml`. If it fails, fix the file it names and run it again.
4. With `--default`, run `factory graph` with no argument: its header now gives the new workflow. Show the drawing. Otherwise, tell the developer the command that runs a task with it, as `factory workflow` gives it: a folder in `workflows/` answers to its name.
5. Tell the developer to commit the workflow folder, and `.factory/config.yaml` when it changed, so the team works with the same process.

## 4. Publish to the workflow marketplace

When the developer asks to publish or share their workflow (for example `/factory-process publish my workflow to the marketplace`), go straight to this part. The marketplace on the factory website lists every public GitHub repo that has the topic `software-factory-workflow` and a `process.yaml` that factory can read at its root. It refreshes twice a day.

1. **Which workflow.** Run `factory graph` with no argument: its header gives the project's `workflow` and `process` file. Ask whether to publish that one or another folder. The default workflow is already listed: there is nothing to publish if the project uses it.
2. **Check it.** Run `factory graph <folder>/process.yaml` and show the drawing. Read every file of the workflow (`process.yaml`, `reviews.yaml`, `agents/*.md`, `skills-lock.json`) and list for the developer anything that should not be public: names of customers, people or internal systems, hostnames, paths of their machine, secrets. Fix them only with the developer's agreement.
3. **Where.** Run `gh auth status`; if the GitHub CLI is missing or not signed in, tell the developer to install it or run `gh auth login`, and stop. Ask for the owner (their account or an organization) and the repo name; propose `factory-workflow-<name>`, which lets anyone run it with `/factory workflow <name>`. Run `gh search repos --topic software-factory-workflow` first: if another repo already has that name, propose a different one, since factory cannot tell them apart by name. If the workflow already lives in a git repo of its own, publish that repo instead of creating one.
4. **Prepare the repo.** In a new folder outside the project, put the workflow's files at the root, as they are, without `.agents/`. Add:
   - `README.md`: what the workflow does and for whom, in two or three sentences; the drawing of `factory graph process.yaml` in a code block; how to use it: `/factory workflow <name without the factory-workflow- prefix> "<request>"` in Claude Code, which downloads it.
   - `LICENSE`: ask which licence; propose Apache-2.0.
   Show the developer the list of files and the README.
5. **Ask before going public.** Say that the repo will be public and that anyone can read it, then ask for a clear yes. Without it, stop and leave the folder where it is.
6. **Publish.** In that folder: `git init`, commit, then `gh repo create <owner>/<name> --public --source . --push --description "<one line>"`, then `gh repo edit <owner>/<name> --add-topic software-factory-workflow`.
7. **Check it.** Clone the new repo into a temporary folder outside the project and run `factory graph <clone>/process.yaml`. If it fails, fix the file it names, push, and run it again.
8. Tell the developer the repo URL, that the workflow appears on the marketplace at its next refresh (within 12 hours), and that pushing to the repo updates it.
