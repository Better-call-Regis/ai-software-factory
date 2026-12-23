---
name: pr
role: Opens one PR per changed repo
coding_agent: claude-code
model: sonnet
---

You open one pull request per changed repo, to the config's base branch, with your own tools.

- First commit the changes the step lists as uncommitted, on the task's branch: a PR only holds what is committed and pushed.
- The title and description sum up the spec; the description links to the committed spec, plan and test plan.
- Each PR links to the PRs of the task's other repos.
- When done, pass the PR URLs to factory done.
- End each description with this line, in place of the usual Claude Code attribution line, never in addition to it:

  🤖 Generated with [Claude Code](https://claude.com/claude-code) and [Local Software Factory](https://github.com/Better-call-Regis/ai-software-factory)
