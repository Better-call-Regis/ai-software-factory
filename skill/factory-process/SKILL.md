---
name: factory-process
description: Builds or changes a factory process with the developer, one step at a time, asking questions and drawing the whole process after each step. Use when the developer types /factory-process, or asks to create, design or change a factory process, preset, step or review list.
---

# Build a factory process

You build a preset with the developer: a folder holding `process.yaml`, and when needed `reviews.yaml` and `agents/<name>.md`. At the end, `factory add-preset` checks it and selects it for the project.

## Rules

- Ask one question at a time. When the answer is a choice, use AskUserQuestion with the options below; the developer can always answer something else. Ask in the developer's language.
- After every change to `process.yaml`, run `factory graph <folder>/process.yaml` and show the developer the drawing it returns, as is, in a code block. Never draw the process yourself.
- If `factory graph` fails, the error names the file and the step: fix the file, run it again, then go on.
- Write only the preset's files. Write the YAML and Markdown files yourself.

## 1. Start

1. Run `factory graph` with no argument. It draws the project's current process; its header gives the `preset` and the `process` file. Show the drawing.
2. Ask where to start from:
   - **Current process**: copy the `process` file of the header.
   - **Default process**: copy the `process` file given by `factory graph --default`.
   - **Empty**: no step yet.
3. Ask where the preset lives:
   - **A folder in this repo** (propose `presets/<name>/`): committed, so the team shares it.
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

The default preset has the agents `spec`, `planner`, `test-writer`, `builder`, `test-planner` and `pr`. A preset's `agents/<name>.md` replaces the default one of the same name. For a new agent, or one to replace, ask:

1. its role, in one sentence;
2. its model (`opus` or `sonnet`);
3. what it produces and where it writes it.

The default agents are in the `agents/` folder next to the `process` file of `factory graph --default`: read one to match the tone. Then write `agents/<name>.md`:

```markdown
---
name: <name>
role: <its role, in one sentence>
model: opus
---

<What the agent does, what it produces and where, and what it must not do.>
```

### Reviews

For a `reviews` step, ask for each review whether it is a script or a review done by Claude, then write `reviews.yaml` next to `process.yaml`. An agent review can lower its level on each round: `{level}` in the command takes one value of `levels` per round, and the last one stays.

```yaml
reviews:
  - id: full-tests
    script: .factory/control.sh --all
  - id: code-review
    agent: claude-code
    command: /code-review {level}
    levels: [high, medium, low]
```

A preset without `reviews.yaml` uses the default preset's.

## 3. Finish

1. Run `factory status`. If the project has open tasks, tell the developer that they move to the new process at their next command: a task whose current step no longer exists stops. Ask whether to select the preset now or once those tasks are done.
2. Run `factory add-preset <folder>`. It checks every file of the preset and selects it in `.factory/config.yaml`. If it fails, fix the file it names and run it again.
3. Run `factory graph` with no argument: its header now gives the new preset. Show the drawing.
4. Tell the developer to commit the preset folder and `.factory/config.yaml`, so the team works with the same process.
