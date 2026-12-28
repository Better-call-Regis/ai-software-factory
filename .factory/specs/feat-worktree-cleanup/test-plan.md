# Test plan: Propose worktrees to clean up when a task starts

- **Spec:** spec.md

## Setup

Use a throwaway factory home so `~/.factory` and `~/.claude` are never touched. No customer data: use a scratch repo.

1. From the task's worktree, define the CLI and the sandbox:
   ```bash
   cd /Users/geoffreypruvost/.factory/worktrees/factory/feat/worktree-cleanup/factory
   export F="bun $PWD/src/cli.ts"
   export FACTORY_HOME=$(mktemp -d) FACTORY_CLAUDE_DIR=$(mktemp -d)
   ```
2. Create a scratch project with a bare "remote" so branches have an upstream:
   ```bash
   S=$(mktemp -d); cd $S
   git init -q --bare remote.git
   git clone -q remote.git proj && cd proj
   git commit -q --allow-empty -m init && git push -q origin HEAD
   $F --init --project      # accept the defaults; check that .factory/config.yaml exists
   ```
3. Create old tasks to clean. For each `old-1`, `old-2`, `old-3`, run `$F start "<request>"` from `proj` (branches `feat/old-1`…). Check the worktrees exist under `$FACTORY_HOME/worktrees/<project>/feat/old-N/`.
4. Age a task: edit `$FACTORY_HOME/tasks/<project>/feat%2Fold-1.json` and set `updated_at` (and `created_at`) 20 days back. This makes `old-1` "inactive".
5. A fake `gh` for the PR rule:
   ```bash
   cat > $S/fake-gh <<'EOF'
   #!/bin/sh
   echo "${FAKE_GH_STATE:-MERGED}"
   EOF
   chmod +x $S/fake-gh
   export FACTORY_GH_BIN=$S/fake-gh
   ```
   Give `old-2` a PR by adding `"prs": ["https://github.com/x/y/pull/1"]` to its state file. `old-3` stays recent and has no PR (not a candidate).

## Checks

### TP-1: Proposal at start (AC-1, AC-2, AC-5)

1. From `proj`, run `$F start "new task"`.

Expected: the new task is created as usual. The output has a `## Worktrees to clean up` section with a row for `feat/old-1` (`inactive for 20 days`) and for `feat/old-2` (`PR merged`), each with branch, title, status, last activity date and a changes summary per worktree. `feat/old-3` and the new task are not listed. The YAML header has `cleanup: 2`.

### TP-2: No candidate, no change (AC-1, AC-5)

1. In a fresh project (or after cleaning everything), run `$F start "another task"`.

Expected: no `Worktrees to clean up` section and no `cleanup:` field in the header.

### TP-3: Warning on lost work (AC-2, AC-3)

1. In `old-1`'s worktree, create an untracked file and modify a tracked one (2 files).
2. In `old-2`'s worktree, make a commit and do not push it.
3. In `old-1`'s worktree, add `.env` to `.gitignore` (commit it) and create a `.env` file; also create an ignored `node_modules/x/index.js` (add `node_modules/` to `.gitignore` in the same commit) and an ignored `dist/app.js`.
4. Run `$F clean`.

Expected: `old-1` shows `2 uncommitted files, 1 ignored file (.env)` with a warning such as `⚠ will lose 2 uncommitted files, 1 ignored file (.env)`; `node_modules` and `dist` are not mentioned. `old-2` shows `1 commit not pushed` with a warning. A candidate with nothing to lose, or with only `node_modules`/`dist`, shows `clean` and no warning.

### TP-4: Agent instruction (AC-4)

1. Read the end of the section printed by `$F start …` (TP-1).

Expected: it tells the agent to ask the developer which worktrees to remove (all, some or none), to run `factory clean <branch> [<branch>…]` with their choice, to do nothing if they choose none, and says the new task can go on meanwhile.

### TP-5: Skill instruction (AC-6)

1. Open `skill/factory/SKILL.md`, section "Start a task".

Expected: it says to put the list to the developer with its warnings, run `factory clean` with their choice, and never choose for them.

### TP-6: `factory clean` lists, removes nothing (AC-7)

1. Run `$F clean` and check the worktree folders afterwards.
2. In a project with no candidate, run `$F clean`.

Expected: header `type: cleanup`, `candidates: 2`, same rows as TP-1/TP-3, and every folder is still there. With no candidate, a message says so.

### TP-7: Remove chosen worktrees (AC-8, AC-10, AC-11)

1. Run `$F clean feat/old-1`.
2. Check: the folder `$FACTORY_HOME/worktrees/<project>/feat/old-1` is gone (and the now-empty `feat/` folder only if nothing else is in it); `git -C proj branch` still lists `feat/old-1`; `git -C proj worktree list` no longer lists it; the task file still exists.
3. Open the task file.

Expected: output header `type: cleanup`, `removed: 1`, `failed: 0`, with the changes summary taken before removal (including the `.env` from TP-3 and its warning). The state file has `worktrees_removed_at` (ISO date) and a new history entry with outcome `worktrees removed`. Exit code 0 (`echo $?`).

### TP-8: Removed task is no longer a candidate, and stays visible (AC-12, AC-13)

1. Run `$F clean`, then `$F status`.
2. On `feat/old-1`, run a command that needs its worktree (`$F step` or `$F run`, from `proj`).
3. Run the command given in the message (`git -C <repo> worktree prune && git -C <repo> worktree add <path> <branch>`).
4. Now delete that worktree folder by hand (`rm -rf <path>`, git still lists it), run the same task command again, then the command given in the message.

Expected: `old-1` is not in the candidate list but still in `factory status`. The task command fails with a message that names the missing folder and gives the restore command. After running it, the task works again, in both cases (removed by `factory clean` in 3, deleted by hand in 4).

### TP-9: Refusals (AC-9, AC-11)

1. Run `$F clean feat/nope feat/old-2` (one unknown branch, one valid).
2. Start a `factory run` on `feat/old-3` (or write a live pid in its `run` field) and run `$F clean feat/old-3`.
3. `cd` into the worktree of `feat/old-3` and run `$F clean feat/old-3`.
4. Run `$F clean feat/old-3` for a non-candidate task from `proj` with no run alive.
5. Run `$F clean --branch feat/old-2` (on a task that still has its worktree), then `$F clean --force`.

Expected: 1. `no task on branch feat/nope in <project>`, while `old-2` is still removed; `failed: 1`, `removed: 1`, exit code non-zero. 2. `a factory run is working on feat/old-3: wait for it or stop it`, nothing removed. 3. Refused because it is the task of the current directory. 4. Removed: a task does not need to be a candidate. 5. Both fail with a non-zero exit code and a message naming the option and the right form (`factory clean feat/x`); nothing is listed, the `feat/old-2` worktree is still there.

### TP-10: Never delayed by cleanup (non-goals, edge cases)

1. Set `FACTORY_GH_BIN=/nonexistent`, give a recent task a PR URL, then run `$F start "x"`.

Expected: the task is created. A one-line note says PR states could not be checked. Tasks that are inactive are still proposed. The command does not hang.

2. Back to the fake `gh`: make it fail for one URL only, for example
   ```bash
   cat > $S/fake-gh <<'EOF'
   #!/bin/sh
   case "$3" in *gone*) echo "no access" >&2; exit 1;; esac
   echo MERGED
   EOF
   ```
   Give a recent task `prs: ["https://github.com/x/gone/pull/1"]` and another recent task `prs: ["https://github.com/x/y/pull/2"]`, then run `$F clean`.

Expected: the `gone` task is not proposed for its PR (it is proposed only if inactive); the other task is still proposed as `PR merged`; the one-line note says some PR states could not be checked.

3. Make the fake `gh` sleep longer than the time budget (`sleep 10`) and run `$F start "y"`.

Expected: the start returns within a few seconds; the PR rule is skipped for every task with a PR, the note is shown, inactive tasks are still proposed.

### TP-11: Config delay

1. Add `cleanup_after_days: 30` to `.factory/config.yaml`, then run `$F clean`: `old-1` (20 days) is no longer listed.
2. Set `cleanup_after_days: 0`: recent tasks are listed, but never the task being started.
3. Set `cleanup_after_days: -1` or `1.5`.

Expected: 1 and 2 as described. 3 fails with a message naming the config file.

## Edge cases to try

- A worktree folder deleted by hand (`rm -rf`) for one repo of a stack task (expected: the changes summary says `missing`; `factory clean <branch>` prunes it and records the removal). A task whose folders are all gone is not a candidate.
- A stack task with two repos where one removal fails (for example a locked worktree: `git worktree lock`): expected: git's error and the folder path are reported, `failed: 1`, `worktrees_removed_at` not set, the task is still a candidate afterwards.
- A task with two PRs, one open and one merged (fake `gh` answering per URL): expected: not a candidate; with both merged: `PR merged`.
- A `PR closed` (not merged) answer (`FAKE_GH_STATE=CLOSED`): expected: reason `PR closed`.
- Branch with an upstream deleted on the remote after merge: expected: commits not pushed are counted against the base branch.
- A worktree with a wholly ignored folder not in the regenerable list (for example `data/` in `.gitignore` with a sqlite file inside): expected: reported as `1 ignored file (data/)` with a warning.
- Old state file without `updated_at` or `prs`: expected: treated as no PR, `created_at` used for inactivity.
- `factory workflow <name> "<request>"` also shows the section (AC-1).
- Open factory ui (`factory ui`) on a task whose worktrees were removed: expected: the task screen does not crash and the task is still listed (AC-13).
- Branch name with a slash (`feat/old-1`) and two branches in one command: both removed, one summary each.

## Not covered here

- Details of the git calls (uncommitted and unpushed counting, `git worktree prune`, parent folder cleanup): covered by the unit tests in `test/git.test.ts` and `test/cleanup.test.ts`.
- The exact wording of the `gh` timeout (a few seconds): covered by automated tests with the injected PR state.
