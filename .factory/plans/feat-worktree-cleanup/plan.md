# Plan: Propose worktrees to clean up when a task starts

- **Spec:** [spec.md](../../specs/feat-worktree-cleanup/spec.md)
- **Status:** Draft (revision 2: brings the plan in line with the revised spec)
- **Repos:** factory (CLI, skill, docs)

## Revision 2: what changed

The first version of this plan (T1–T11) is implemented in the worktree and passed
review round 2. Since then the spec was revised on four points, and round 2 left
non-blocking notes. This revision keeps T1–T11 (done) and adds **T12–T19**, which are
still to do:

| Spec change or review note | Tasks |
| --- | --- |
| Changes summary now counts **git-ignored files** outside regenerable folders (Definitions, AC-2, AC-3, edge cases) | T12, T13 |
| AC-3: the `⚠` warning also appears in the `factory clean <branch>` output | T14 |
| `gh`: an unreadable PR URL skips **that task only**; only a missing `gh` or a timeout cuts off the rest; the budget counts `gh` time only (edge cases; round 2 notes 1 and 4) | T15 |
| AC-9b: `factory clean` refuses any option (round 2 note 3) | T16 |
| AC-12: the hint runs `worktree prune` before `worktree add`, so it works after a folder was deleted by hand (round 2 note 2) | T17 |
| Round 2 note 5: worktrees removed but the state not saved are reported as removed, not as "Not removed" | T18 |
| Skill and docs | T19 |

## Approach

A new module, `src/cleanup.ts`, holds everything both entry points share: finding the
candidates, taking each worktree's changes summary, rendering the candidate list, and
removing a task's worktrees. Two callers use it:

- **`factory start`** (and `factory workflow <name> "<request>"`, which calls the same
  `start()`): once the new task is created, bootstrapped and set up, `start()` looks for
  candidates, excluding the new branch. When there are some, it passes
  `{ cleanup: n }` as an extra header field to `describeStep` and appends the
  `## Worktrees to clean up` section to the note. The whole lookup runs inside a
  `try/catch`: if anything fails, the section is left out and the start still
  succeeds. Errors for one worktree are caught lower down (summary `unknown` with a
  warning) so one broken worktree does not hide the other candidates.
- **`factory clean [<branch>…]`** (`src/commands/clean.ts`): without a branch it
  renders the same list (`type: cleanup`, `candidates: n`); with branches it removes
  their worktrees one branch at a time, records the removal with `updateTask`, and
  returns `{ text, code }` so the CLI can exit non-zero when a branch failed. Any
  option is refused before anything happens (T16).

**PR state** goes through an injected function
`type PrState = (url: string) => "open" | "merged" | "closed" | null` (`null` = could
not be checked). The real one, `ghPrState(env, budgetMs)`, runs
`gh pr view <url> --json state --jq .state` through `Bun.spawnSync`; the binary is
`env.FACTORY_GH_BIN || "gh"`. Revision 2 (T15) splits the failures as the spec now
does:

- **per URL** (non-zero exit, answer other than `OPEN`/`MERGED`/`CLOSED`): `null` for
  that call only; the next tasks' PRs are still asked. `prReason` stops asking the
  other PRs of the same task after the first `null` (the PR rule is skipped for it
  anyway).
- **global cut-off** (the binary cannot be started, or the call times out, or the
  budget is spent): `null` now and for every later call, without spawning `gh`.
- **budget**: the time actually spent inside `gh` calls is summed; each call gets
  `timeout = budget − spent`. The git work done between calls no longer eats the
  budget (round 2 note 4). Budget stays 5 s.

**Changes summary** per worktree: `uncommitted` (`git status --porcelain
--untracked-files=normal`), `unpushed` (upstream, then remote refs, then base — as
fixed in round 1), and, new in revision 2, `ignored: string[]` (T12):
`git ls-files --others --ignored --exclude-standard --directory`, minus the entries
inside or equal to a regenerable folder. An entry is dropped when one of its
**folder** segments is in the list: every segment but the last, plus the last when
the entry ends with `/` (so a file named `build` is still reported, a folder `build/`
is not). The list of names is a constant `REGENERABLE` in `src/cleanup.ts`. Rendering
(T13): `1 ignored file (.env)`, `2 ignored files (.env, data/dev.sqlite)`,
`5 ignored files (a, b, c, …)`; it joins the uncommitted and unpushed parts in the
summary and in the `⚠ will lose …` warning. A worktree holding only regenerable
folders stays `clean`.

**Removal** per repo of the task: if the folder exists,
`git -C <repo> worktree remove --force <path>` (`removeWorktreeOnly`, branch kept); if
not, `git -C <repo> worktree prune`. Then the task folder and its now-empty parents up
to `worktrees/<project>/` are removed. The removal is recorded only when every repo
succeeded.

**AC-12**: `resolveTask` checks the worktree folders unless the caller passes
`{ worktrees: false }` (`log`, `ask`, `answer`, `wait`, which do not need them — round
1). Revision 2 changes the hint to
`git -C <repo> worktree prune && git -C <repo> worktree add <path> <branch>` (T17).

**AC-13**: `factory status` reads only state files. The UI skips `diffStat` and
`specDocuments` for a missing worktree folder (T9).

Alternatives set aside:

- **Run the lookup in the skill, not the CLI:** one more round trip and one more rule
  the agent can forget; the spec puts the section in the start output (AC-1).
- **Parallel `gh` calls:** `start()` is synchronous and a shared budget bounds the
  wait.
- **Reuse `removeWorktree` with a flag:** its job is start's rollback (branch deleted
  too); a separate function keeps the "branch stays" rule obvious.
- **List every ignored file (no `--directory`):** walks the content of big ignored
  folders (a local database folder, caches not in the list); the spec asks for one
  entry per wholly ignored folder.
- **Treat `--branch` in `clean` as a positional (AC-9b):** the spec chose refusal, so
  an agent learns the right form instead of relying on a guess.

## Current state

What T1–T11 and the round 1 fixes left in the worktree:

- `src/cleanup.ts`: `ghPrState` (shared deadline from the first call, **any** non-zero
  exit sets the global cut-off — to change in T15), `findCandidates`,
  `changesSummary` → `WorktreeChanges { name, path, missing, uncommitted, unpushed,
  error? }`, `lost(uncommitted, unpushed)`, `describeChanges`, `warning`,
  `renderCandidates`, `cleanupSection`, `removeTaskWorktrees`.
- `src/commands/clean.ts`: list or remove; the removed section lists
  `describeChanges` per worktree but **no `⚠` warning** (T14); a throw from
  `updateTask` lands in the `catch` that reports `Not removed` (T18).
- `src/cli.ts`: `case "clean"` uses the shared `args()`, which accepts `--branch`
  and every other known option (T16).
- `src/task.ts`: `resolveTask(ctx, branch, { worktrees })`, `assertWorktrees` with the
  hint `git -C <repo> worktree add <path> <branch>` (T17).
- `src/git.ts`: `uncommittedCount`, `unpushedCount`, `removeWorktreeOnly`,
  `pruneWorktrees`; no helper for ignored files yet (T12).
- Tests: `test/cleanup.test.ts`, `test/clean.test.ts`, plus additions in `git`,
  `config`, `start`, `status`, `ui`, `cli`, `workflow-command`, `embedded` tests.
  `test/cleanup.test.ts` "a call that fails gives null, and gh is not asked again"
  asserts the old global cut-off and must change (T15). `test/clean.test.ts:276`
  asserts the old hint (T17).

## Changes

### factory

Order for revision 2: T12 (git) → T13 (summary and rendering) → T14 (clean
warning) → T15 (`gh`) → T16 (CLI option) → T17 (hint) → T18 (recording failure) →
T19 (skill and docs). Each one test first.

- [x] **T1:** `src/git.ts`: `uncommittedCount`, `unpushedCount`, `removeWorktreeOnly`,
  `pruneWorktrees`. Covers AC-2, AC-8, Definitions.
- [x] **T2:** `src/state.ts`: `worktrees_removed_at?: string` on `Task`. Covers AC-10.
- [x] **T3:** `src/config.ts`: optional `cleanup_after_days` (non-negative integer,
  default 14). Covers Definitions (open question, see Risks).
- [x] **T4:** `src/cleanup.ts` (candidates, summary, rendering, section, removal).
  Covers AC-2, AC-3, AC-4, AC-8, AC-10, AC-12.
- [x] **T5:** `src/commands/clean.ts`. Covers AC-7, AC-8, AC-9, AC-10, AC-11.
- [x] **T6:** `src/commands/start.ts`: lookup after setup, `cleanup: n` header and
  section. Covers AC-1, AC-5.
- [x] **T7:** `src/cli.ts`: `case "clean"`, `prState` for both `start()` calls,
  usage, state-writing commands. Covers AC-7, AC-8, AC-11.
- [x] **T8:** `src/task.ts`: missing-worktree check in `resolveTask`, skipped by
  `log`, `ask`, `answer`, `wait`. Covers AC-12.
- [x] **T9:** `src/ui/data.ts`: no git spawn in a missing worktree. Covers AC-13.
- [x] **T10:** `skill/factory/SKILL.md`, "Start a task": step on the cleanup
  section. Covers AC-6.
- [x] **T11:** `docs/reference.md`: `factory clean`, the section, `cleanup` header,
  `cleanup_after_days`.
- [ ] **T12:** `src/git.ts`: `ignoredEntries(worktree): string[]`, the raw output of
  `git ls-files --others --ignored --exclude-standard --directory` (one entry per
  line, folders with a trailing `/`). In `src/cleanup.ts`: the `REGENERABLE` set and
  `keepIgnored(entries)` applying the folder-segment rule above; `changesSummary`
  fills `ignored: string[]` (empty for a missing worktree or on error). Covers
  Definitions, edge cases "regenerable folders alone", "ignored file inside a
  regenerable folder", "wholly ignored folder outside the list".
- [ ] **T13:** `src/cleanup.ts`: `lost(uncommitted, ignored, unpushed)` renders the
  three parts in the spec's order (`3 uncommitted files, 1 ignored file (.env), 2
  commits not pushed`), with at most three paths then `…`; `describeChanges` and
  `warning` use it, the warning summing the counts over the worktrees and listing the
  first three ignored paths overall. A worktree with only ignored files gets a
  warning. Covers AC-2, AC-3.
- [ ] **T14:** `src/commands/clean.ts`: each removed (or partly removed) branch
  section carries the same `⚠ will lose …` line as the list, taken from the summary
  computed before removal, when there is something to lose. Covers AC-3, AC-11.
- [ ] **T15:** `src/cleanup.ts`, `ghPrState`: per-URL failure (non-zero exit,
  unknown answer) returns `null` without the cut-off; a spawn that throws (binary
  missing), a timeout or a spent budget sets the cut-off. Budget = sum of the time
  spent in `gh` calls. `prReason` stops at the first `null` of a task. Update the
  doc comment and the unchecked note if its wording ("gh missing, not signed in,
  offline or slow") no longer fits. Covers edge cases on `gh` (AC-1, AC-2).
- [ ] **T16:** `src/cli.ts`, `case "clean"`: before calling `clean`, if an argument
  of `rest` starts with `-`, throw
  `factory clean takes no option <opt>: name the branches as arguments, e.g. factory clean feat/x`
  (`<opt>` without its `=value`). Git refuses branch names starting with `-`, so no
  branch is mistaken for an option. Positionals no longer go through the shared
  `args()`. Check the CLI's error path prints the message and exits non-zero
  without writing state. Covers AC-9b.
- [ ] **T17:** `src/task.ts`, `assertWorktrees`: hint
  `git -C <repo> worktree prune && git -C <repo> worktree add <path> <branch>`.
  Covers AC-12.
- [ ] **T18:** `src/commands/clean.ts`: split the `try` so that a throw from
  `updateTask` after a successful removal gives a `## <branch>` section "Removed, but
  not recorded in the task: <error>" listing the folders removed; it counts in
  `failed` (exit 1, since the state is not what the spec says) but no longer claims
  the folders are still there. `removeTaskWorktrees` returns before recording, or
  takes the recording out to the caller, so the two failures can be told apart.
  Covers AC-10, AC-11 (round 2 note 5; see Risks).
- [ ] **T19:** `skill/factory/SKILL.md`: the cleanup step mentions that ignored files
  (a `.env`, a local database) are lost too, and that `factory clean` takes the
  branches as arguments, never `--branch`. `docs/reference.md`: ignored files and the
  regenerable folder list in the changes summary, "takes no option", the new AC-12
  hint, the `gh` behaviour. No test beyond TEST-26 (docs).

## Tests

All written first, failing. Integration tests use `demoProject` / the stack fixture
in a temporary `FACTORY_HOME`; old tasks are aged with `saveTask(home, task, oldDate)`
or `now`. PR states come from a fake `prState` (unit) or a fake `gh` via
`FACTORY_GH_BIN` (CLI). Ignored files are made with a `.gitignore` committed in the
fixture repo (`.env`, `data/`, `node_modules/`, `dist/`, `build`) then files created
in the worktree.

TEST-1 to TEST-26 exist and pass (revision 1). Changes to existing tests are marked
"update".

| Test | AC | Level | File |
| --- | --- | --- | --- |
| TEST-1: `uncommittedCount` counts modified and new files, ignores git-ignored ones | AC-2 | unit | `test/git.test.ts` |
| TEST-2: `unpushedCount`: upstream, then remote refs, then base | AC-2, Edge | unit | `test/git.test.ts` |
| TEST-3: `removeWorktreeOnly` removes the folder (even dirty) and keeps the branch | AC-8 | unit | `test/git.test.ts` |
| TEST-4: `cleanup_after_days` default 14, accepts 0, refuses bad values naming the file | Definitions | unit | `test/config.test.ts` |
| TEST-5: inactive task is a candidate whatever its status; recent one is not | Definitions, AC-2 | unit | `test/cleanup.test.ts` |
| TEST-6: PR merged / PR closed / one open / `null` skips the PR rule | Definitions, Edge | unit | `test/cleanup.test.ts` |
| TEST-7: excluded branch, other project, live run, all folders gone: never candidates | Definitions, AC-12, Edge | unit | `test/cleanup.test.ts` |
| TEST-8: old state file without `updated_at`/`prs` | Edge | unit | `test/cleanup.test.ts` |
| TEST-9: `renderCandidates` row and `⚠ will lose …` warning | AC-2, AC-3 | unit | `test/cleanup.test.ts` |
| TEST-10: start with an old task: `cleanup: 1`, section, `factory clean` instruction | AC-1, AC-4, AC-5 | integration | `test/start.test.ts` |
| TEST-11: start with no candidate: output unchanged | AC-1, AC-5 | integration | `test/start.test.ts` |
| TEST-12: start succeeds when the lookup throws or PR states are unknown | AC-1, Edge | integration | `test/start.test.ts` |
| TEST-13: `factory workflow <name> "<request>"` shows the section | AC-1 | integration | `test/workflow-command.test.ts` |
| TEST-14: `clean` without branch lists and removes nothing | AC-7 | integration | `test/clean.test.ts` |
| TEST-15: `clean <b>` removes a stack task's worktrees, keeps branches and task file, empty folders gone | AC-8 | integration | `test/clean.test.ts` |
| TEST-16: `worktrees_removed_at` and history entry `worktrees removed` | AC-10 | integration | `test/clean.test.ts` |
| TEST-17: refusals (unknown branch, live run, cwd) while handling the others; exit 1 | AC-9, AC-11 | integration | `test/clean.test.ts` |
| TEST-18: summary taken before removal in the output | AC-11 | integration | `test/clean.test.ts` |
| TEST-19: non-candidate and done tasks can be cleaned | AC-9 | integration | `test/clean.test.ts` |
| TEST-20: folder deleted by hand is pruned and the removal recorded | Edge, AC-8 | integration | `test/clean.test.ts` |
| TEST-21: partial failure in a stack: git's error, folder, still a candidate | Edge, AC-11 | integration | `test/clean.test.ts` |
| TEST-22: after `clean`, no longer a candidate | AC-12 | integration | `test/clean.test.ts` |
| TEST-23 (**update**): `step` / `done` on a cleaned open task name the missing folder and give `git -C <repo> worktree prune && git -C <repo> worktree add <path> <branch>` | AC-12 | integration | `test/clean.test.ts` |
| TEST-24: `status` and UI data still work on a cleaned task | AC-13 | integration | `test/status.test.ts`, `test/ui.test.ts` |
| TEST-25: CLI: usage, `clean <unknown>` exits 1, fake `gh` `MERGED` | AC-7, AC-11, Definitions | integration | `test/cli.test.ts` |
| TEST-26 (**update**): skill mentions the section, `factory clean`, ignored files and "branches as arguments" | AC-6 | unit | existing skill test |
| TEST-27: `ignoredEntries` lists `.env` and a wholly ignored `data/` as one entry, not its content | Definitions | unit | `test/git.test.ts` |
| TEST-28: `keepIgnored` drops `node_modules/`, `packages/a/node_modules/`, `dist/`, `.venv/`, `src/__pycache__/`, `build/`; keeps `.env`, `data/`, a file named `build`, `dist.config.local` | Definitions, Edge | unit | `test/cleanup.test.ts` |
| TEST-29: `changesSummary` fills `ignored`; a worktree with only `node_modules/` and `dist/` is `clean` with no warning | AC-2, AC-3, Edge | unit | `test/cleanup.test.ts` |
| TEST-30: rendering: `1 ignored file (.env)`, `2 ignored files (.env, data/)`, `5 ignored files (a, b, c, …)`; order uncommitted, ignored, unpushed; a worktree with only `.env` gets `⚠ will lose 1 ignored file (.env)` | AC-2, AC-3 | unit | `test/cleanup.test.ts` |
| TEST-31: `clean <b>` on a worktree with a `.env` and an uncommitted file: the output's section for `<b>` carries `⚠ will lose 1 uncommitted file, 1 ignored file (.env)` | AC-3, AC-11 | integration | `test/clean.test.ts` |
| TEST-32 (**update** of "a call that fails gives null, and gh is not asked again"): a non-zero exit for one URL gives `null`, and the next URL is still asked and answered | Edge | unit | `test/cleanup.test.ts` |
| TEST-33: a missing `gh` and a timeout still cut off the later calls (existing tests kept); the budget ignores time spent outside `gh` (fake clock or a sleep between calls longer than the budget, then a successful call) | Edge | unit | `test/cleanup.test.ts` |
| TEST-34: `findCandidates` with a task whose PR URL fails and a later task whose PR is merged: the first is only judged on inactivity, the second is `PR merged`, `prUnchecked` is true; a task with two PRs where the first fails asks `gh` once | Edge | unit | `test/cleanup.test.ts` |
| TEST-35: `factory clean --branch feat/x` (via `run()` in the CLI) exits non-zero, prints `factory clean takes no option --branch: name the branches as arguments, e.g. factory clean feat/x`, and neither lists nor removes (worktree still there, no `type: cleanup` output); same for `--foo=1` (named `--foo`) | AC-9b | integration | `test/cli.test.ts` |
| TEST-36: a worktree folder deleted by hand (not pruned): `factory step` fails with the hint, and running the hint's command brings the worktree back (`git worktree list` shows it, `factory step` then works) | AC-12 | integration | `test/clean.test.ts` |
| TEST-37: `updateTask` failing after removal (state file made read-only, or an injected failure): section "Removed, but not recorded", folders gone, `failed: 1`, exit code 1 | AC-10, AC-11 | integration | `test/clean.test.ts` |

## Traceability

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-1 | T4, T6, T7, T15 | TEST-10, TEST-11, TEST-12, TEST-13, TEST-34 |
| AC-2 | T1, T4, T12, T13 | TEST-1, TEST-2, TEST-5, TEST-6, TEST-9, TEST-27, TEST-29, TEST-30 |
| AC-3 | T4, T13, T14 | TEST-9, TEST-29, TEST-30, TEST-31 |
| AC-4 | T4, T6 | TEST-10 |
| AC-5 | T6 | TEST-10, TEST-11 |
| AC-6 | T10, T19 | TEST-26 (wording checked by the developer at review) |
| AC-7 | T5, T7 | TEST-14, TEST-25 |
| AC-8 | T1, T4, T5 | TEST-3, TEST-15, TEST-20 |
| AC-9 | T5 | TEST-17, TEST-19 |
| AC-9b | T16 | TEST-35 |
| AC-10 | T2, T4, T5, T18 | TEST-16, TEST-37 |
| AC-11 | T5, T7, T14, T18 | TEST-17, TEST-18, TEST-21, TEST-25, TEST-31, TEST-37 |
| AC-12 | T4, T8, T17 | TEST-7, TEST-22, TEST-23, TEST-36 |
| AC-13 | T9 | TEST-24 |
| Definitions (ignored, regenerable) | T12, T13 | TEST-27, TEST-28, TEST-29 |
| Edge cases on `gh` | T15 | TEST-32, TEST-33, TEST-34 |

## Risks and decisions for the developer

- [ ] **Inactivity delay (open question of the spec):** 14 days by default,
  overridable with `cleanup_after_days` (implemented in T3). If you prefer a fixed
  14 days, T3 and TEST-4 go.
- [ ] **Recording failure after removal (T18):** not in the spec; round 2 flagged it.
  Recommended: report "Removed, but not recorded" and count it as failed (exit 1).
  Alternative: count it as removed with a warning. Either way the task stops being a
  candidate, since its folders are gone.
- [ ] **`gh` budget = time spent in `gh` (T15):** the spec says the calls "share a
  short time budget"; summing only `gh` time means the git work between calls can
  still make a start longer (a few `git status` per candidate). Recommended: accept,
  git work is local and fast.
- [ ] **Not signed in to `gh`:** with the per-URL rule, each PR's `gh` call fails
  quickly and on its own, so none of them is checked, but `gh` is still run once
  per task with PRs. Bounded by the budget; recommended: accept.
- [ ] **Ignored file listing cost:** `--directory` keeps it to one entry per wholly
  ignored folder, but a repo with many partly ignored folders (ignored files mixed
  with tracked ones) still lists each file. Only the first three are shown; the count
  can be large. Accept.
- [ ] **Regenerable list is fixed:** a project with another build folder (`.output`,
  `.svelte-kit`, `vendor`) will see it as an ignored entry to lose. The spec fixes
  the list; a config key could come later if it proves noisy.
- [ ] **`--force` removal loses work by design:** the warnings (AC-3, now with ignored
  files) and the skill rule (AC-6) are the only safeguards.
- [ ] **Empty parent folders:** removal also deletes empty parents of the task folder
  (`worktrees/<project>/feat/`), slightly more than the spec's "task folder". Kept
  from revision 1.
