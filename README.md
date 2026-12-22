# AI Software Factory

**Ask for a feature. Get a pull request.** You type one sentence in Claude Code; the factory writes the spec, the plan, the tests and the code, checks and reviews it all, and calls you only when it needs you.

![A feature request typed in Claude Code goes through spec, build and review, each run by a coding agent. A failed review goes back to build, then the pull request opens. More features then run side by side.](docs/assets/factory.gif)

[Website](https://augmented-software-factory.com/) · [Workflow marketplace](https://augmented-software-factory.com/marketplace/) · [Docs](https://augmented-software-factory.com/docs/) · [Releases](https://github.com/Better-call-Regis/ai-software-factory/releases)

- **You stay in charge.** The workflow says where it stops for your approval. You can send the work back with a comment at any of these stops.
- **Nothing gets skipped.** The steps are held by a program, not by a prompt: a failed check or review sends the work back to be fixed.
- **Your code stays put.** Each task works in its own copy of your repos (git worktrees), so several features can move forward at once.
- **Your choice of agent.** Claude Code, Codex or OpenCode, alone or together: one can write the code and another review it.
- **Local and open source.** The factory runs on your machine, with the coding agents you already use.

## Install

You need macOS or Linux, [Claude Code](https://claude.com/claude-code), git, and the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`) to open the pull requests.

**1. Install the factory.** No admin rights needed:

```bash
curl -fsSL https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/install.sh | sh
```

This installs the `factory` command, its Claude Code skills and the [AI Factory desktop app](#follow-the-work). If the script says that `~/.local/bin` is not in your `PATH`, add it. You can also [install by hand](docs/reference.md#install-by-hand).

**2. Set up your project**, from its folder:

```bash
factory --init
```

Claude Code opens and asks you a few questions about your project: its repos, where the specs go, how to run the tests. You do this once per project.

## Your first feature

In Claude Code, from your project:

```text
/factory "add a PDF export to the reports page"
```

With the default workflow, here is what happens:

1. **Spec, then plan.** The factory writes each one and waits for you. Say "approve", or say what to change.
2. **Tests, code, checks, reviews.** It works alone here. When a check or a review fails, it fixes the code and tries again.
3. **Your test.** It gives you a short test plan. Report a bug and it goes back to work.
4. **Pull request.** It opens one per repo it changed. You merge.

Closed Claude Code in the middle? Open it again and ask it to resume the factory task.

## Workflows

A workflow is the path a request follows: its steps, who does each one, and where the work goes back to when something is wrong. A step is one of four things:

| Step         | What happens                                                             |
| ------------ | ------------------------------------------------------------------------ |
| An agent     | A coding agent does the work: write the spec, draw a mockup, write code… |
| A script     | Your own command runs: tests, lint…                                      |
| Some reviews | The work is checked: code review, SEO, security…                         |
| You          | You approve, or send the work back with a comment                        |

### Ready to use

| Workflow                                                                 | Use it to              | Its path                                                                                |
| ------------------------------------------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------- |
| [**default**](workflows/default/)                                        | Build any feature      | spec → **you** → plan → **you** → tests → build → checks → reviews → **your test** → PR |
| [**web**](https://github.com/Better-call-Regis/factory-workflow-web)     | Build web pages        | spec → mockup → UX review → **you** → plan → build → code, SEO and UX/UI reviews → PR   |
| [**regis**](https://github.com/Better-call-Regis/factory-workflow-regis) | Fix your Regis roadmap | read the roadmap → **you** → plan → **you** → fix → checks → reviews → PR               |

- **web** shows you a mockup to open in your browser before any code is written.
- **regis** is for users of Regis, the software audit service. It needs the Regis connector (MCP) in your coding agent.

The [marketplace](https://augmented-software-factory.com/marketplace/) lists every published workflow, with a drawing of its steps.

### Use a workflow

`/factory "…"` runs your project's workflow. To pick another one for a task, give its name:

```text
/factory workflow web "add a pricing page"
```

There is nothing to install first. The factory looks for the workflow on your machine, then on the marketplace, and downloads it. If it finds none, it asks you for its git address.

To use a workflow for every task of the project:

```bash
factory workflow web --default
```

> **Check before you run.** A workflow holds instructions and scripts that run on your machine, and anyone can publish one. Look at its repo before you use a workflow you do not know.

### Make your own

In Claude Code, type:

```text
/factory-process
```

Claude asks what each step does and draws the workflow as you go. No need to start from nothing: you can change the default one. When it works well for you, share it:

```text
/factory-process publish my workflow to the marketplace
```

The file format is in the [workflow reference](docs/reference.md#workflow-reference).

## Follow the work

Open the **AI Factory** app, or run `factory ui` to get the same dashboard in your browser. You see each task's step, documents, code changes, reviews and what it would cost at API prices. You can approve or comment from there, and the app notifies you when a task waits for you.

The app runs on Macs with Apple Silicon and on Linux x64. `factory ui` works everywhere the factory does.

## Good to know

**Which agent does the work?** Claude Code by default. To give some or all steps to Codex or OpenCode, see [Configuration](docs/reference.md#configuration).

**What does it cost?** The factory is free. Your coding agents use your own subscription or API key, and a full workflow uses more than a single prompt.

**What can the agents touch?** They work without asking you to approve each action. On macOS, Claude Code and OpenCode can write only in the task's folders and a few they need, such as caches; Codex has its own sandbox. On Linux, only Codex is sandboxed. See [Subagents](docs/reference.md#subagents-factory-run).

**How do I update it?** Run `factory update`. The factory tells you when a new version is out.

**How do I remove it?** See [Update and uninstall](docs/reference.md#update-and-uninstall).

Everything else, such as all the commands, projects with several repos, or a database per task, is in the [reference](docs/reference.md).

## Contributing

Bug reports and ideas are welcome in the [issues](https://github.com/Better-call-Regis/ai-software-factory/issues). To work on the code, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[Apache-2.0](LICENSE), by Diag n'Grow.
