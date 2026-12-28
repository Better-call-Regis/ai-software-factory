# Propose worktrees to clean up when a task starts

- **Status:** Draft
- **Branch:** feat/worktree-cleanup
- **Request:** "je veux qu'en début de nouvelle tâche de la factory, on vérifie si il y a pas des worktree à nettoyer en les proposants à l'utilisateur."

## Problem

Each task creates one worktree per repo of the stack under
`~/.factory/worktrees/<project>/<branch>/`. Nothing ever removes them: once the PR is
merged, or once a task is left aside, its worktrees stay on disk (dependencies,
builds, databases copied by the bootstrap…) and pile up. The developer has to find
and remove them by hand with `git worktree remove`.

## Users

- Developer: when they start a new task, they are told which old worktrees can go,
  with what each still holds, and they choose which ones to remove.
- Orchestrating agent (the one following the `factory` skill): reads the list in the
  `factory start` output, puts it to the developer, and removes what they chose with
  one command.

## Goals

- At the start of each new task, find the project's worktrees that can likely be
  removed, and propose them to the developer.
- Warn about what removal would lose: uncommitted changes, commits not pushed, and
  git-ignored files that cannot be regenerated (a `.env`, a local database).
- Remove only what the developer chose, and only the worktrees: branches and tasks stay.

## Non-goals

- No automatic removal: nothing is removed without the developer's choice.
- Branches (local or remote) and task files are kept; the task stays in
  `factory status` and in factory ui, and its history is kept.
- No re-creation of a removed worktree by factory (the error message gives the git
  command, see AC-12).
- No cleanup of other projects' worktrees, nor of folders under
  `~/.factory/worktrees` that no task knows about.
- No cleanup button in factory ui.
- The task being started is never delayed or refused because of old worktrees.

## Definitions

- **Candidate:** a task of the current project, other than the one being started,
  whose worktree folders (at least one) still exist, with no `factory run` alive on it
  (`run` absent or its process dead), and that meets one of:
  - **PR closed:** it has at least one PR URL (`prs`) and every one of them is merged
    or closed, as `gh` reports it;
  - **inactive:** its `updated_at` is older than the inactivity delay (default
    **14 days**), whatever its status (active, blocked or done).
- **Changes summary**, per worktree of a candidate:
  - number of files with uncommitted changes (new files included, git-ignored ones
    left out: they are counted below);
  - **ignored files:** the git-ignored entries of the worktree (as
    `git ls-files --others --ignored --exclude-standard --directory` lists them: a
    wholly ignored folder is one entry, shown with a trailing `/`), except
    **regenerable folders**: any entry inside, or equal to, a folder named
    `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `.next`, `.nuxt`,
    `.turbo`, `.cache`, `.parcel-cache`, `.venv`, `venv`, `__pycache__`,
    `.pytest_cache`, `.mypy_cache`, `.gradle`, at any depth. The count is given with
    the first three paths (`2 ignored files (.env, data/dev.sqlite)`; `…` when there
    are more);
  - number of commits not pushed: commits ahead of the branch's upstream, or, when the
    branch has no upstream, commits ahead of the repo's base branch.

## Acceptance criteria

### Proposal at start

- **AC-1:** `factory start` (and `factory workflow <name> "<request>"`, which starts a
  task too) creates the new task as today, then, when there are candidates, adds a
  section `## Worktrees to clean up` to its output. With no candidate, the output has
  no such section and is unchanged.
- **AC-2:** The section lists one row per candidate with: branch, title, status
  (`in progress`, `blocked`, `done`), why it is proposed (`PR merged`, `PR closed`,
  `inactive for <n> days`), the last activity date, and the changes summary of each of
  its worktrees (for example
  `factory: 3 uncommitted files, 1 ignored file (.env), 2 commits not pushed`, or
  `clean` when there is nothing; regenerable folders alone leave it `clean`).
- **AC-3:** A candidate with uncommitted files, ignored files (outside regenerable
  folders) or commits not pushed is marked with a warning in its row (for example
  `⚠ will lose 3 uncommitted files, 1 ignored file (.env)`), so the developer sees it
  before choosing. The same warning appears in the `factory clean <branch>` output
  for what was removed (AC-11).
- **AC-4:** The section ends with the instruction for the agent: ask the developer
  which worktrees to remove (all, some, or none), then run
  `factory clean <branch> [<branch>…]` with the branches they chose; if they choose
  none, do nothing. The instruction also says the new task can go on meanwhile.
- **AC-5:** The YAML header of the `factory start` output gains `cleanup: <n>`, the
  number of candidates, only when there is at least one.
- **AC-6:** The `factory` skill (`skill/factory/SKILL.md`, "Start a task") says: when
  the start output has a "Worktrees to clean up" section, put the list to the
  developer with its warnings, run `factory clean` with their choice, and never choose
  for them.

### `factory clean`

- **AC-7:** `factory clean` without branch lists the current project's candidates in
  the same form as AC-2/AC-3 (header `type: cleanup`, `candidates: <n>`), and removes
  nothing. With no candidate it says so.
- **AC-8:** `factory clean <branch> [<branch>…]` removes, for each named task of the
  current project, all its worktrees: `git worktree remove --force` in each repo of
  the stack, then the task folder if it is left empty. The branch stays in every repo,
  and the task file stays.
- **AC-9:** A named task does not need to be a candidate: the developer may remove the
  worktrees of any task of the project. The command refuses, without removing
  anything for that branch, when:
  - no task of the project is on that branch (`no task on branch <b> in <project>`);
  - a `factory run` is alive on it (`a factory run is working on <b>: wait for it or stop it`);
  - it is the task whose folder holds the current directory.
  The other branches named in the same command are still handled.
- **AC-9b:** `factory clean` takes no option. Any option (for example
  `factory clean --branch feat/x`) makes it fail before doing anything: nothing is
  listed or removed, the exit code is non-zero, and the message names the option and
  the right form: `factory clean takes no option --branch: name the branches as
  arguments, e.g. factory clean feat/x`. This way an agent never takes a listing for a
  removal.
- **AC-10:** The task records the removal: `worktrees_removed_at` (ISO date) is set in
  its state file, and a history entry is added (step: the current step, outcome
  `worktrees removed`).
- **AC-11:** The output (header `type: cleanup`, `removed: <n>`, `failed: <n>`) lists
  per branch what was removed, with the changes summary taken just before removal, and
  per refused branch the reason. The exit code is non-zero when at least one branch
  failed.

### Afterwards

- **AC-12:** A task whose worktrees were removed is no longer a candidate. Running a
  command that needs its worktree on it (`factory step`, `run`, `done`…) on an open
  task fails with a message that names the missing folder and gives the command to
  bring it back. The command must work whether the folder was removed by
  `factory clean` (git no longer knows it) or deleted by hand (git still lists it as
  a worktree):
  `git -C <repo> worktree prune && git -C <repo> worktree add <path> <branch>`.
  `prune` only forgets worktrees whose folder is gone, so it is safe to run first.
- **AC-13:** `factory status` and factory ui keep showing the task; nothing else
  changes for them.

## Edge cases

- A PR URL `gh` cannot read (repo deleted, no access, not GitHub, answer not
  `OPEN`/`MERGED`/`CLOSED`): the PR rule is skipped for **that task only**; the
  inactive rule still applies to it, and the PRs of the next tasks are still asked.
  (AC-1, AC-2)
- `gh` not installed (cannot be started), or a `gh` call that runs out of time: no
  more PR is asked for the rest of the lookup (global cut-off), the PR rule is
  skipped for those tasks, and the inactive rule still applies. All the `gh` calls of
  one lookup share a short time budget (a few seconds), so not signed in or offline
  can never hold up a start for long. (AC-1)
- In both cases above, the section says in one line that PR states could not be
  checked for some tasks. Starting the task never fails because of it. (AC-1, AC-2)
- A task with several PRs (stack): it is a "PR closed" candidate only when all of them
  are merged or closed. (Definitions)
- A worktree folder deleted by hand: its changes summary says `missing`; a task whose
  folders are all gone is not a candidate; `factory clean` on it runs `git worktree prune` in each repo so git
  forgets it, and still records the removal. (AC-8)
- Some worktrees of a stack task removed, others not (a removal failed): the ones
  that failed are reported with git's error and the folder path; the task is still
  a candidate next time. (AC-8, AC-11)
- A worktree whose branch has an upstream that was deleted on the remote after merge:
  "commits not pushed" is then counted against the base branch. (Definitions)
- Old task state files without `updated_at` or `prs`: treated as having no PR, and
  `created_at` is used for the inactivity. (Definitions)
- The new task itself is never listed, even if the inactivity delay is 0. (Definitions)
- A worktree holding only regenerable folders (`node_modules`, `dist`…): `clean`, no
  warning. A git-ignored file inside a regenerable folder is not reported either.
  (Definitions, AC-3)
- A wholly ignored folder outside the list (for example `data/`): reported as one
  ignored entry `data/`, so its content is not walked. (Definitions)

## Constraints

- Git access goes through `src/git.ts`, which already has `hasUncommitted`,
  `commitsAhead` and `removeWorktree` (the latter also deletes the branch: a new
  function that keeps it is needed) (source: existing code).
- Output is Markdown with a YAML header via `src/output.ts`, no `--json` (source:
  CLAUDE.md).
- A task's state is updated with `updateTask` (lock) since a `factory run` may write
  it at the same time; "run alive" reuses the existing check (`runAlive` in
  `src/commands/log.ts`) (source: `src/state.ts`, `src/commands/log.ts`).
- Integration tests use temporary folders with `FACTORY_HOME` and
  `FACTORY_CLAUDE_DIR`, and must not call the real `gh`: the PR state lookup must be
  injectable (source: CLAUDE.md, project TDD rule).
- The new command appears in the CLI usage (`src/cli.ts`) (source: existing code).

## Open questions

- [ ] Inactivity delay: the developer did not give N. Proposal: 14 days by default,
  overridable in the project config (`cleanup_after_days`). Changes which tasks are
  proposed.
