# Test plan: Workflows in factory ui

- **Spec:** spec.md

## Setup

Everything runs in a throwaway factory home: `~/.factory` and `~/.claude` are never touched. No customer data: scratch repos only. The marketplace is a local file, so no network call is made.

1. Define the CLI and the sandbox:
   ```bash
   cd <the checkout of this branch>
   export F="bun $PWD/src/cli.ts"
   export FACTORY_HOME=$(mktemp -d) FACTORY_CLAUDE_DIR=$(mktemp -d)
   S=$(mktemp -d)
   ```
2. Two scratch projects, `alpha` and `beta` (each with a bare remote):
   ```bash
   for p in alpha beta; do
     cd $S && git init -q --bare $p.git && git clone -q $p.git $p && cd $p
     git commit -q --allow-empty -m init && git push -q origin HEAD
     $F --init --project            # accept the defaults; .factory/config.yaml must exist
   done
   ```
3. Give `alpha` its own workflow, and make two local "marketplace" repos, `factory-alpha-flow` and `factory-beta-flow`:
   ```bash
   mkdir -p $S/alpha/workflows/local-flow
   printf 'steps:\n  - id: spec\n    agent: spec\n' > $S/alpha/workflows/local-flow/process.yaml
   for w in factory-alpha-flow factory-beta-flow; do
     mkdir -p $S/$w && cd $S/$w && git init -q
     printf 'steps:\n  - id: spec\n    agent: spec\n  - id: ok\n    human: approve\n' > process.yaml
     git add . && git commit -q -m init
   done
   ```
4. The marketplace list as a local file (stars decide the order; `factory-beta-flow` has none):
   ```bash
   cat > $S/market.json <<EOF
   {"items":[
    {"full_name":"acme/factory-alpha-flow","name":"factory-alpha-flow","html_url":"https://github.com/acme/factory-alpha-flow","clone_url":"file://$S/factory-alpha-flow","description":"Alpha flow for specs","stargazers_count":42,"pushed_at":"2026-12-01T00:00:00Z","archived":false},
    {"full_name":"acme/factory-beta-flow","name":"factory-beta-flow","html_url":"https://github.com/acme/factory-beta-flow","clone_url":"file://$S/factory-beta-flow","description":"Beta flow for reviews","stargazers_count":0,"pushed_at":"2026-11-01T00:00:00Z","archived":false}
   ]}
   EOF
   export FACTORY_MARKETPLACE_URL=file://$S/market.json
   ```
5. One task per project, so both are known to the dashboard (the project menu lists projects with a task):
   ```bash
   cd $S/alpha && $F start "first alpha task"
   cd $S/beta  && $F start "first beta task"
   ```
6. Start the dashboard and keep it open in a browser:
   ```bash
   $F ui --port 4400 --no-open      # then open http://127.0.0.1:4400
   ```
   Keep a second terminal in the same shell session (same exports) for the CLI checks and for reading files.

## Checks

### TP-1: Button, tabs, back to the tasks (AC-1)

1. Look at the dashboard header.
2. Click **Workflows**. Click the tab names in turn, then the way back to the tasks.

Expected: a **Workflows** button sits next to the project menu. The view opens in the main area with three tabs in this order: **Defaults**, **Installed**, **Marketplace**. Going back shows the tasks as before.

### TP-2: The view ignores the project menu (AC-2)

1. In the Workflows view, switch the header's project menu from `alpha` to `beta`, then back.
2. Look at Defaults and Installed each time.
3. Stop the dashboard, start it again with a `FACTORY_HOME` that has no task (`FACTORY_HOME=$(mktemp -d) $F ui --port 4401 --no-open`), open Workflows.

Expected: 2. Switching the menu changes nothing in the view: both `alpha` and `beta` stay listed, and `local-flow` stays under `alpha` in Installed. 3. With no known project, the project parts are hidden and a line says to start a task in a project to set its default; the machine default and the marketplace still work.

### TP-3: Defaults section, one line per project (AC-3, AC-16)

1. With nothing set: read Defaults.
2. Make the changes of TP-4 and TP-4b, and read Defaults again after each.

Expected: 1. Machine default "not set: uses `default`" with its file (`<FACTORY_HOME>/config.yaml`). Two project lines (`alpha`, `beta`, sorted by name), each with "not set: uses `default`", its config file, and the effective workflow `default` with source `built-in`. 2. After each change the effective workflow and source follow the rule: project, else machine, else built-in; a project without default reads "uses the machine default" once the machine has one.

### TP-4: Change on a Defaults line (AC-4, AC-5, AC-6, AC-7)

1. On the `alpha` line, **Change**. Check the list.
2. Pick `local-flow`, read the confirmation, cancel. `cat $S/alpha/.factory/config.yaml`.
3. Pick `local-flow` again and confirm. Read the config.
4. On the machine line, **Change**, pick `default`, confirm. Read `$FACTORY_HOME/config.yaml`.
5. On the `alpha` line, **Change** → **Not set**, confirm. Read the config.
6. Same on the machine line.
7. Break `local-flow` (`printf 'steps: [' > $S/alpha/workflows/local-flow/process.yaml`), try to set it for `alpha`.
8. Restore it: `printf 'steps:\n  - id: spec\n    agent: spec\n' > $S/alpha/workflows/local-flow/process.yaml`.

Expected: 1. `alpha`'s list has `default`, the installed workflows, `local-flow` (its own) and **Not set**; `beta`'s list and the machine's have no `local-flow`. 2. The confirmation names the file to write and says tasks already started keep their workflow; cancel writes nothing. 3. `workflow: local-flow` (short name), rest of the file intact; the line shows `local-flow` from `project`. 4. The file is created with `workflow: default`. 5. The `workflow:` line is gone, other keys untouched. 6. The key is gone. 7. Nothing written; the error names `local-flow`'s `process.yaml`.

### TP-4b: "Use as default…" popup (AC-4b, AC-4c)

1. Installed → `local-flow` → **Use as default…**.
2. Close it with nothing ticked.
3. Installed → `default` → **Use as default…**. Tick **This machine** and `beta`, read the button, confirm. Read both files.
4. Open the popup for `default` again.
5. Make `beta`'s config read-only (`chmod a-w $S/beta/.factory/config.yaml`), open the popup for another workflow (install one first, TP-8), tick `alpha`, `beta` and the machine, confirm. Then `chmod u+w` it back.
6. Delete `$S/beta` out of sight (`mv $S/beta $S/beta.off`), open the popup, then `mv` it back.

Expected: 1. Title "Use `local-flow` as the default of…". Only `alpha` can be ticked; **This machine** and `beta` are disabled, with the reason (another project's own workflow). Nothing is ticked at first and the confirm button is disabled. 2. Nothing changes. 3. The button names "2 targets"; the result lists each target with its file and "written"; the machine file and `beta`'s config get `workflow: default`; the view refreshes. The popup recalls that tasks already started keep their workflow. 4. The machine and `beta` are ticked and disabled ("already its default"). 5. `beta` shows its error naming its config file; `alpha` and the machine are written anyway. 6. `beta` is disabled with the error and the path; the machine and `alpha` still work.

### TP-5: Installed section (AC-8, AC-9, AC-10)

1. Open Installed. Read the rows and their order.
2. Set `local-flow` as `alpha`'s default and the machine default `default` (TP-4/TP-4b): check the badges.
3. Open the steps drawing of a row, close it.
4. Make an installed workflow unreadable: install one (TP-8), then `rm $FACTORY_HOME/workflows/<name>/process.yaml`. Reload the view.
5. Give `beta` its own `workflows/local-flow` too, and install a workflow named `local-flow` (or copy one into `$FACTORY_HOME/workflows/local-flow`).

Expected: 1. Order: built-in `default`, then each project's own workflows grouped by project (`local-flow` under `alpha`), then installed ones sorted by name. Each row shows name, kind (`built-in`, `project` with the project name, `installed`), source (git remote or folder), number of steps, and a single **Use as default…** button. 2. Badges `default of alpha` and `machine default`, one badge per project whose default it is. 3. The drawing shows on demand and hides again. 4. The broken workflow is listed with its error instead of its steps, and has **Uninstall**. 5. Both rows show; the shadowed installed one says in which projects, and those projects are disabled for it in the popup.

### TP-6: Marketplace list, filter, refresh (AC-17, AC-18)

1. Open Marketplace.
2. Type `reviews` in the filter, then `alpha`, then clear it.
3. Edit `$S/market.json` (add a third repo or change a star count), then click **Refresh**.
4. Check `$FACTORY_HOME/cache/`.
5. Reload the page and open Marketplace again, without Refresh, after editing the file once more.

Expected: 1. `alpha-flow` first (42 stars), then `beta-flow`; each row has the short name, `owner/repo` linking to the repo, description, stars, last update. 2. The filter narrows by name and description in the page, with no new request. 3. Refresh shows the edited list. 4. A cache file exists. 5. The page shows the cached list (not the new edit) within the hour.

### TP-7: Marketplace errors keep the rest working (AC-19, edge: no network)

1. Point to a missing file: `FACTORY_MARKETPLACE_URL=file://$S/missing.json` (restart `factory ui` with it; keep the cache from TP-6).
2. Open Marketplace, then Defaults and Installed.
3. Repeat with a new empty `FACTORY_HOME` (no cache).

Expected: 2. Marketplace shows the error, the last cached list with its date, and a link to the marketplace website; Defaults and Installed work. 3. Error and website link, no list.

### TP-8: Open, install, install and use as default (AC-20, AC-21, AC-22, AC-23)

1. Restart `factory ui` with the working `FACTORY_MARKETPLACE_URL`. Open `alpha-flow` in Marketplace: look at its steps drawing.
2. Click **Install**. Read the confirmation, cancel. `ls $FACTORY_HOME/workflows` (empty).
3. **Install** again, confirm. Watch the buttons while it runs.
4. Check `ls $FACTORY_HOME/workflows` and the Installed tab.
5. On `beta-flow`: **Install and use as default…**. In the popup tick **This machine** and `alpha`, read the confirmation, confirm. Read both files.
6. Uninstall `beta-flow` (TP-9), clear the defaults, then **Install and use as default…** ticking only `beta`. Read its config.
7. Make an install fail: add a third repo to `market.json` with `"clone_url":"file://$S/nope"`, click Refresh, install it, also with a target ticked.

Expected: 1. The drawing shows 2 steps (`spec`, `ok`); when `process.yaml` cannot be read a line says so and links to the repo. 2. The confirmation shows the repo link and the warning "A workflow holds instructions and scripts that run on your machine, and anyone can publish one. Look at its repo before you install it."; cancel installs nothing. 3. Install buttons are disabled with a progress indication; Installed refreshes at the end. 4. The clone is in `<FACTORY_HOME>/workflows/`, the row shows its remote URL, and the marketplace row has the **Installed** badge and no install buttons. 5. The confirmation lists the ticked targets; each ticked target gets `workflow: <name>` and appears in the result with its file. 6. Only `beta`'s config is written. 7. The error is shown, no default is written, nothing is left in `<FACTORY_HOME>/workflows/`.

### TP-9: Uninstall (AC-11, AC-12)

1. **Uninstall** on an installed workflow with no use: read the confirmation, cancel, then confirm.
2. Reinstall it. Set it as the machine default, then try to uninstall.
3. Clear it, set it as `alpha`'s default, try again.
4. Clear it. Start a task with it: `cd $S/beta && $F workflow <name> "uses the flow"`. Try to uninstall.
5. Make `beta`'s config unreadable (`printf 'workflow: [' > $S/beta/.factory/config.yaml`) and uninstall an unused workflow.
6. Check that the built-in `default` and `local-flow` have no **Uninstall**.

Expected: 1. The confirmation names `<FACTORY_HOME>/workflows/<name>`; after confirming the folder is gone, with its skills. 2. Refused, nothing deleted: `clear or change the machine default first`. 3. Refused: the message names `alpha` and its config file, `change the default of alpha in <file> first`. 4. Refused, naming project and branch, `finish or remove the task first`. 5. Uninstall works and a warning reports the unreadable config. 6. No button on those two rows.

### TP-10: Tasks keep their workflow (AC-14)

1. Without any default set, `cd $S/alpha && $F start "keeps default"`. Open the task state file in `$FACTORY_HOME/tasks/alpha/`.
2. Create a task without `workflow_ref` (delete the `workflow_ref` line from its state file, as an older task would be).
3. Change the project default to `local-flow` from the dashboard.
4. Check that task's state file and `$F status` for it.
5. Do the same from the CLI: `$F workflow <installed> --global`.

Expected: 1. The state file records `workflow_ref` (`default`) even if nothing was chosen. 2–4. After the change, the task without `workflow_ref` has its previous workflow recorded and keeps it; a task started afterwards uses `local-flow`. 5. The same recording happens for the machine default.

### TP-11: CLI twin (AC-13, AC-15, AC-16)

1. `cd $S/alpha && $F workflow factory-alpha-flow --global`.
2. `cat $FACTORY_HOME/config.yaml`; `$F start "uses machine default"` in `beta` (no project default).
3. `$F workflow factory-beta-flow --default --global` (both flags).
4. `$F workflow factory-alpha-flow --uninstall` in the cases of TP-9 (machine default, project default, open task), then when free.
5. Delete the machine default's folder by hand (`rm -rf $FACTORY_HOME/workflows/<name>`), run `$F status`, `$F graph`, `$F start "x"`.
6. Write `printf 'other: 1\n' > $FACTORY_HOME/config.yaml` and run any workflow-resolving command (`$F status`); open Defaults in the dashboard.

Expected: 1–2. Output says it is the machine default and gives the file; the new task in `beta` uses it. 3. Both set; output mentions both. 4. Same refusals and messages as the dashboard; success outputs Markdown with the header `type: workflow` and `uninstalled: <name>`. 5. `workflow not found`, naming `<FACTORY_HOME>/config.yaml`; the dashboard shows the missing workflow in Defaults with a "not found" warning and Change still works. 6. Error naming `<FACTORY_HOME>/config.yaml` (any other key); the dashboard shows it in Defaults.

### TP-12: Safety of the API (AC-24)

1. With the dashboard on port 4400:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:4400/api/workflows/uninstall -H 'content-type: application/json' -d '{"name":"x"}'
   curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:4400/api/workflows/uninstall -H 'Origin: http://evil.example' -H 'content-type: application/json' -d '{"name":"x"}'
   curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4400/api/workflows -H 'Host: evil.example'
   curl -s -X POST http://127.0.0.1:4400/api/workflows/uninstall -H 'Origin: http://127.0.0.1:4400' -H 'content-type: application/json' -d '{"name":"../../x"}'
   curl -s -X POST http://127.0.0.1:4400/api/workflows/install -H 'Origin: http://127.0.0.1:4400' -H 'content-type: application/json' -d '{"repo":"someone/not-listed"}'
   curl -s -X POST http://127.0.0.1:4400/api/workflows/default -H 'Origin: http://127.0.0.1:4400' -H 'content-type: application/json' -d '{"workflow":"default","machine":true,"projects":["alpha","/etc"]}'
   ```
2. `cat $FACTORY_HOME/config.yaml`.

Expected: the first two are refused (no page `Origin`), the third for a foreign host; nothing written. A path-like name is refused; a repo not in the marketplace list is refused. The last call is refused as a whole because of the unknown project `/etc`: neither the machine file nor `alpha` is written. No folder outside `<FACTORY_HOME>/workflows/` is touched.

### TP-13: Desktop app (AC-25)

1. Open the AI Factory desktop app and repeat TP-1, TP-4b (popup) and TP-8 (install).

Expected: same view and same behaviour as in the browser.

## Edge cases to try

- Machine default deleted by hand: Defaults warns "not found"; Change works (TP-11).
- Project config with `workflow: ./workflows/local-flow` or a git URL: shown as written; the matching row is marked when possible.
- An installed workflow named like a project workflow (`local-flow` in both): both rows listed, the shadowed one says so, the project's wins.
- Two marketplace repos with the same short name: installing the second fails with the "already installed from" error.
- A marketplace repo whose short name is `default` (`acme/factory-default`): listed; "use as default" writes its full repo name, not `default`.
- `alpha`'s folder deleted while the dashboard runs: its line shows the error with the path and it is disabled in the popup; the machine and `beta` still work (TP-4b).
- Header project menu changed while the view is open: the view stays as it is (TP-2).
- Project config read-only (`chmod a-w`) or invalid YAML when setting a default: nothing changes, the error names the file.
- Two clicks on **Install** (or two browser windows): the second is refused while the first runs.
- Uninstall a workflow whose only task is done: allowed; the task stays in the history and its detail page shows its steps as recorded.
- No network (`FACTORY_MARKETPLACE_URL` unreachable, no cache): Defaults and Installed still work.
- A wide window and a narrow one: the tabs and rows stay usable; dark and light themes.

## Not covered here

- Update of an installed workflow, publishing, and an editor: out of scope in the spec.
- GitHub's real rate limit (`curl` then `gh api`): covered by automated tests with fake programs; try the real marketplace only once, without `FACTORY_MARKETPLACE_URL`, to see that the page lists real workflows.
- Resolution details and config writing: covered by `test/defaults.test.ts`, `test/machine-config.test.ts`, `test/marketplace-cache.test.ts`, `test/uninstall-workflow.test.ts`, `test/workflows-list.test.ts` and `test/ui-workflows*.test.ts`.
