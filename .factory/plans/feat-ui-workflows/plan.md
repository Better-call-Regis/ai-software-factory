# Plan: Workflows in factory ui: browse, choose the default, install from the marketplace

- **Spec:** [spec.md](../../specs/feat-ui-workflows/spec.md)
- **Status:** Draft, revised after human-test feedback (T1–T17 done in the first round; T18–T27 done in the second)
- **Repos:** factory (CLI, dashboard, docs)

## Approach

The dashboard must do nothing the CLI cannot (Users), so the work is in two layers:
a **core** shared by the CLI and the server, then the **dashboard** on top of it.

**Core, new modules:**

- `src/machine-config.ts`: the machine config `<FACTORY_HOME>/config.yaml`.
  `machineConfigFile(home)`, `readMachineConfig(home): { file, workflow: string | null }`
  (missing file = `null`; invalid YAML, non-object, any key other than `workflow`, or
  a non-string value throw `ConfigError` naming the file), and
  `setMachineWorkflow(home, value | null)` (creates the file and its folder; `null`
  removes the `workflow:` line, leaving an empty file if nothing else is left).
- `src/defaults.ts`: the resolution and the change of defaults.
  - `effectiveWorkflow(config, home): { ref: string | null, from: "project" | "machine" | "built-in", file?: string }`
    — the project's `workflow:`, else the machine's, else `null` (built-in).
  - `resolveEffective(config, home): Workflow` — `resolveWorkflow(ref, …)`; when
    `from === "machine"` a `WorkflowError` is rethrown prefixed with the machine
    config file (AC-16).
  - `chooseDefault(ctx, { scope: "project" | "machine", root?, value: string | null })`:
    `null` clears; otherwise `findWorkflow` (find, download, `validateWorkflow`) and
    writes `found.ref` (short name when it resolves to the same folder, as today).
    Before writing, it pins the open tasks (AC-14, below). Returns
    `{ file, ref, found }`. Used by `factory workflow --default/--global` and by the
    server.
  - `pinOpenTasks(home, change)`: for each open task without `workflow_ref`, compute
    the folder its workflow resolves to now and after the change (pure function
    `effectiveRef(projectValue, machineValue)` applied to the before/after values); if
    they differ (or the after one cannot be resolved), `updateTask` records the
    current ref (`config.workflow`, the machine value, or `default`) as
    `workflow_ref`. A task whose current workflow cannot be resolved is left as is.
- `src/uninstall-workflow.ts`: `uninstallWorkflow(home, name): { dir, warnings }`.
  Only a folder listed by `installedWorkflows(home)` (exact name) can go; then the
  three refusals of AC-12 in the spec's order (machine default; default of a known
  project, one project per distinct `project_root` of the tasks, its config loaded
  with `loadConfig` — an unreadable config becomes a warning; open task whose
  workflow resolves to that folder, or, when it cannot be resolved any more, whose
  `task.workflow`/`workflow_ref` names it). Comparison is by resolved folder, so
  `web`, `factory-workflow-web` and an absolute path all match. Then `rmSync` of the
  folder (its `.agents/` skills go with it).
- `src/workflows-list.ts`: the data of the Installed and Defaults sections, plain
  functions the server calls:
  - `listWorkflows(home, root | null): WorkflowRow[]` — built-in `default`, the
    project's `workflows/*` (sorted), then `installedWorkflows` (sorted). Row:
    `{ name, short, kind, source (git remote URL via git -C … remote get-url origin, else the folder), dir, steps | null, graph | null, types, error | null, shadowed_by?, project_default, machine_default }`.
    A folder whose `process.yaml` cannot be read keeps its row with `error` (AC-9). A
    project default given as a path or a URL marks the row whose folder matches.
  - `defaultsInfo(home, root | null)` — project value + config file (or the error:
    folder gone, invalid config), machine value + file (or its error, plus `missing`
    when it names a workflow no longer on the machine), effective `{ name, from }`.
- `src/marketplace.ts` gains `listMarketplace(env): MarketplaceEntry[]` — topic
  search `topic:<TOPIC>` sorted by stars, paged (100 per page, stop under 100),
  archived ones dropped; entry `{ title, repo, url (html), clone_url, description, stars, updated }`.
  Same `askGitHub` (curl, then `gh api` on 403/429, `FACTORY_MARKETPLACE_URL`). And
  `marketplaceProcess(entry, env): Process` (AC-20): for a `file://` clone URL (tests)
  `git -C <path> show HEAD:process.yaml`; otherwise
  `repos/<repo>/contents/process.yaml` with the raw `Accept` header through
  `askGitHub` **without** the `FACTORY_MARKETPLACE_URL` override (a new option), so
  the override still only replaces the search.
- `src/marketplace-cache.ts`: `marketplaceList(home, env, { force, now })` — reads
  `<home>/cache/marketplace.json` (`{ fetched_at, entries }`), fetches when older than
  one hour or `force`, writes it back; on failure returns
  `{ entries: <cached or []>, fetched_at: <cached date or null>, error }` (AC-18,
  AC-19).

**Resolution everywhere (AC-16):** `task.ts` `load`, `commands/start.ts`,
`commands/status.ts`, `commands/graph.ts` and `ui/data.ts` go through
`effectiveWorkflow`/`resolveEffective` instead of `config.workflow`. `start()` always
records `workflow_ref`: `found.ref` when a workflow was found, else `"default"`
(AC-14). `localWorkflow("default")` always returns the built-in workflow, so an
installed `factory-workflow-default` is never taken for it (spec edge case; see
Risks).

**CLI (AC-13, AC-15):** `factory workflow <name> --global` (alone or with
`--default`) calls `chooseDefault` per scope; `factory workflow <name> --uninstall`
calls `uninstallWorkflow` and renders `type: workflow`, `uninstalled: <name>`, the
folder, and the warnings. `--uninstall` refuses `--default`, `--global`, `--update`,
a request, `--branch`, `--title`. `--global` refuses a request (like `--default`).
`--global` refuses a project folder or a relative path: the machine default can only
be the built-in or an installed workflow (AC-4; see Risks).

**Server (`src/ui/server.ts`)** — same Host/Origin rules (AC-24); every action takes
names only:

| Method | Path | Body / query | Does |
| --- | --- | --- | --- |
| GET | `/api/workflows` | `?project=<name>` | `{ project: defaults + root, machine, effective, rows }` |
| GET | `/api/marketplace` | — | `marketplaceList` (cache) + `installed` titles |
| POST | `/api/marketplace/refresh` | `{}` | `marketplaceList` with `force` |
| GET | `/api/marketplace/process` | `?repo=owner/name` | `{ graph, types, steps }` or 404/502 with the error and the repo URL |
| POST | `/api/workflows/default` | `{ scope, project?, name: string \| null }` | `chooseDefault`; `name` must be a row of `listWorkflows` (for `machine`: built-in or installed) |
| POST | `/api/workflows/install` | `{ repo, use?: "project" \| "machine", project? }` | refused when `repo` is not in the cached/fetched list, when its folder is already installed, or while another install runs; `findWorkflow(clone_url)`; then `chooseDefault` with the installed folder's name (full repo name when its short name is `default`) |
| POST | `/api/workflows/uninstall` | `{ name }` | `uninstallWorkflow` |

A helper `projectRoot(home, project)` is taken out of `openApp` (latest task's
`project_root`, 404 when unknown, error when the folder is gone) and shared.

**Page:** the workflows view is a page of the hash router (`view=workflows`, plus
`tab=defaults|installed|marketplace`), like `history`. Pure render functions go in
`src/ui/view.ts` (tested in TypeScript): `workflowsView(data, market, ui)`,
`defaultsSection`, `installedSection`, `marketplaceSection`, and the confirmation
dialogs `confirmDefaultView`, `confirmInstallView`, `confirmUninstallView`.
`page.html` holds the wiring: the header **Workflows** button, fetching
`/api/workflows` when the view opens, when the project menu changes and after an
action (not on the 3 s tick: it reads every workflow folder), fetching the
marketplace once per opening of its tab (the server cache does the rest), the filter
field (filtered in the page), the open graph and the running install kept in page
state, and the `confirm` dialog generalised to several confirmations.

### Revision after human-test feedback (spec AC-2, AC-3, AC-4b, AC-4c, AC-8, AC-10, AC-21, AC-22, AC-24)

The first round tied the view to the project chosen in the header menu (one
`project` in `/api/workflows`, "Use for this project" / "Use on this machine",
`use: "project" | "machine"` on install). The revised spec makes the view cover
**every known project** and replaces the two buttons with **one popup with
checkboxes**. What changes:

- **Known projects in the core.** `knownProjects(home): { name, root }[]` in
  `src/workflows-list.ts`: one per task project, root = `project_root` of its most
  recent task (what `projectRoot` in the server does today), sorted by name. The
  server's `projectRoot` calls it, so `/api/open`, uninstall (AC-12) and the view
  agree on the list.
- **Data of the view, for all projects.** `defaultsInfo(home)` returns
  `{ machine, projects: ProjectDefault[] }`; each `ProjectDefault` is today's
  `project` object plus its own `effective` (name, `from`, `missing`). The single
  `project`/`effective` fields go. `listWorkflows(home, projects)` returns the
  built-in row, then each project's own rows (kind `project`, new field `project`:
  its name; grouped by project, projects sorted), then the installed rows. The
  per-project booleans become lists: `default_of: string[]` (projects whose
  default resolves to that folder — a path or a URL matched by folder as now),
  `machine_default: boolean`, `shadowed_in: string[]` (projects with their own
  folder of the same name; replaces `shadowed_by`). `WorkflowsData` =
  `{ machine, projects, rows }`. A project whose folder or config cannot be read
  keeps its `ProjectDefault` with `error` and contributes no rows.
- **Who can take a workflow: one pure function.** `defaultTargets(data, workflow)`
  in a new `src/ui/targets.ts` with type-only imports, served as `/targets.js` in
  `modules` (`src/ui/server.ts:39`) like `markdown.js`, so both the server and
  `view.ts` (imported as `./targets.js`) use it, returns, for the machine then each
  project, `{ target: "machine" | <project>, file, current, state: "available" |
  "already" | "disabled", reason? }`, with the reasons of AC-4b: another project's
  own workflow, shadowed by the project's own folder, project error (with the path),
  and for the machine: a project workflow. For a marketplace workflow not installed
  yet, the workflow is described by the folder name its clone will take, so the
  shadow check and "already" (a config that already names it) work before install.
  The server applies the same function to refuse a crafted request.
- **Several targets in one call.** `src/defaults.ts` splits `chooseDefault` into
  `checkDefault(ctx, workflow, root)` (find, download, `validateWorkflow`, once —
  AC-7) and `writeDefault(ctx, target, found)` (short ref per target root, pin,
  write). New `chooseDefaults(ctx, { value, machine: boolean, roots: string[] })`:
  check once; then for each target in order (machine, then projects by name),
  `writeDefault` in its own `try`, collecting `{ target, file, ref, written,
  error? }` (AC-4c: one failure does not stop the others). `value: null` clears
  each target. `chooseDefault` stays as a one-target wrapper for the CLI;
  `factory workflow <name> --default --global` moves to `chooseDefaults` so the
  workflow is checked once there too. `pinOpenTasks` already covers done tasks
  (AC-14 now says "open or done"); it is renamed `pinTasks` and its test gains a
  done-task case.
- **API (AC-24).**

| Method | Path | Body / query | Does |
| --- | --- | --- | --- |
| GET | `/api/workflows` | none (a `project` query is ignored) | `{ machine, projects, rows }` for every known project |
| POST | `/api/workflows/default` | `{ workflow: { name, project? } \| null, machine: boolean, projects: string[] }` | `workflow.project` names the owner of a project workflow, absent for built-in/installed; `null` clears. Refused with 400 **before anything is written** when: a project name is unknown, no target, the workflow is not a row of `listWorkflows`, or a target is `disabled` for it by `defaultTargets`. Else `chooseDefaults`; 200 with `{ results: [...] }` even when some targets failed |
| POST | `/api/workflows/install` | `{ repo, default?: { machine: boolean, projects: string[] } }` | same checks as before (repo in the list, not installed, not busy) plus the target checks above on the folder the clone will take, all before cloning; install; then `chooseDefaults` on the installed folder's name (full name when its short name is `default`); 200 with `{ installed, dir, results? }` — a failed target no longer turns the answer into a 400 |

  `use` and `project` on install, and `scope`/`project`/`name` on default, are
  removed (the page is the only caller; old shapes get a 400 naming the new one).
- **Page.** The view is no longer refetched when the header menu changes (AC-2).
  Defaults: the machine card, then one card per project (default, config file,
  effective with its origin), each with its **Change** menu whose items come from
  `defaultTargets` read the other way (workflows that target can take) plus **Not
  set**; it posts one target. Installed: rows grouped as above, badges `machine
  default` and `default of <project>` (one per project), shadowed note naming the
  projects, one **Use as default…** button. The new popup `useAsDefaultView(name,
  targets, ticked)` renders the checkboxes (nothing ticked, "already" ticked and
  disabled, disabled rows with their reason), a confirm button "Use as the default
  of N" disabled at 0, and the line on started tasks; the page keeps the ticked set
  in its state. `defaultResultsView(results)` shows the per-target outcome. For
  **Install and use as default…**, the popup comes first, then
  `confirmInstallView(entry, targets)` lists the ticked targets with the AC-21
  warning. `chooseUseView` and the `data-use` buttons go. With no known project the
  popup offers only the machine and the project parts show the AC-2 line (now:
  "start a task in a project to set its default", no mention of the menu).

Alternatives set aside:

- **Fetch the marketplace in the browser:** the spec asks the server to do it
  (AC-18), and it reuses the `gh` fallback and the test override.
- **Reuse `site/lib/marketplace.ts` as is:** it is async, uses `fetch` with a token
  and reads three files per repo (slow, and the rate limit). The CLI keeps the
  `curl`/`gh` path; the item → entry mapping (title, archived filter) is shared by
  making the site import `workflowTitle` and a new `marketplaceItem` mapper from
  `src/marketplace.ts` (T7).
- **Snapshot the process into the task state at start**, for a done task whose
  workflow was uninstalled: only helps new tasks. The UI falls back on the recorded
  history instead (T12).
- **Pin every open task on a default change** (simpler than comparing folders): the
  spec only pins tasks whose workflow would change.
- **One request per ticked target from the page** (no API change for defaults):
  the workflow would be checked N times, a marketplace install could not carry its
  targets, and a crafted request could still mix targets. One request, checked once,
  answering per target, follows AC-4c directly.
- **All-or-nothing writes for the popup:** AC-4c asks that the other targets are
  still written when one fails.

## Current state

- `src/config.ts`: `setWorkflowInConfig(file, value)` replaces or prepends the line;
  no way to clear it. `Config.workflow` is the only default.
- `src/workflow.ts`: `resolveWorkflow(null)` = built-in; `localWorkflow("default")`
  can match an installed folder whose title is `default`; `installedWorkflows`.
- `src/find-workflow.ts`: `findWorkflow`, `fromGit` (clones, validates, installs
  skills, deletes the folder on failure, refuses another remote with "already
  installed from").
- `src/commands/start.ts:106` records `workflow_ref` only for a named workflow;
  `src/state.ts:94` documents that.
- `src/commands/workflow.ts`: `workflow(ctx, value, { makeDefault, ask, update })`.
- `src/cli.ts` `case "workflow"`: `--default`, `--update`, `--no-update`.
- `src/marketplace.ts`: `searchMarketplace(name)` only; `askGitHub` uses
  `FACTORY_MARKETPLACE_URL` for any path.
- `src/ui/server.ts`: GET `/api/state|history|task|report`; POST actions with the
  Origin check; `openApp` finds a project's root.
- `src/ui/data.ts`: `summaries` drops a task whose workflow cannot be loaded (so
  uninstalling the workflow of a done task would hide it from the history today).
- `src/ui/page.html`: header (brand, headline, project menu, updates), hash router
  with `view=history`, one `confirm` dialog used by "remove session".
- Tests: `test/helpers.ts` `marketplace(repos)` writes a search answer with
  `full_name`, `name`, `clone_url`, `archived` only.

State after the first round (on this branch, not committed): T1–T17 are in the
working tree (`src/defaults.ts`, `src/machine-config.ts`, `src/marketplace-cache.ts`,
`src/uninstall-workflow.ts`, `src/workflows-list.ts`, the routes in
`src/ui/server.ts`, the view in `src/ui/view.ts:701-928`, the wiring in
`src/ui/page.html:370-640`). What the revision touches:

- `src/workflows-list.ts`: `listWorkflows(home, root | null)` and
  `defaultsInfo(home, root | null)` take one project; rows carry `project_default`
  and `shadowed_by`.
- `src/defaults.ts`: `chooseDefault(ctx, { scope, root, value })` finds, checks and
  writes one target; `pinOpenTasks` already walks every task without `workflow_ref`,
  done ones included.
- `src/ui/server.ts:259` `projectRoot`; `createWorkflowRoutes`: `rootOf(project)`,
  `setDefault` (`scope`, `project`, `name`), `install` (`use`, `project`).
- `src/ui/view.ts`: `defaultsSection` (one project + machine + effective),
  `installedSection` (`data-use="project|machine"`), `chooseUseView`,
  `confirmDefaultView`, `confirmInstallView(entry, use)`, `noProject()` pointing at
  the menu.
- `src/ui/page.html:370`: `/api/workflows?project=<menu>`, refetched on menu change;
  `askInstall(repo, chooseUse)`.
- `src/commands/workflow.ts`: `--default` and `--global` each call `chooseDefault`
  (the workflow is checked twice when both are given).
- Tests of the first round on these shapes: `test/workflows-list.test.ts`,
  `test/ui-workflows.test.ts`, `test/ui-workflows-view.test.ts`.

## Changes

### factory

Order: core first (T1–T8), then the CLI (T9–T10), then the server (T11–T13), then
the page (T14–T16), then docs (T17). Each task test first.

- [x] **T1:** `src/config.ts`: `clearWorkflowInConfig(file)` removes the
  `^workflow:.*\n?` line, rest untouched. `setWorkflowInConfig` and the clear parse
  the file first (`parseConfig`) so an invalid file is refused with its name and left
  unchanged; a write error is rethrown naming the file. Covers AC-5, edge "config
  cannot be written".
- [x] **T2:** `src/machine-config.ts` (see Approach). Covers AC-6, edge "machine
  config invalid".
- [x] **T3:** `src/defaults.ts`: `effectiveWorkflow`, `resolveEffective`,
  `effectiveRef`. `src/workflow.ts`: `localWorkflow("default")` returns the built-in
  folder whatever is installed. Covers AC-3 (from), AC-16, edge "short name
  `default`".
- [x] **T4:** Use the resolution everywhere: `src/task.ts` `load`
  (`task.workflow_ref ?? effective`), `src/commands/start.ts` (`wanted = workflowName
  ?? effective.ref`; a machine default not found names the machine config),
  `src/commands/status.ts`, `src/commands/graph.ts`. `start()` always records
  `workflow_ref` (`found?.ref ?? "default"`); update the `workflow_ref` comment in
  `src/state.ts`. Covers AC-14 (first bullet), AC-16.
- [x] **T5:** `src/defaults.ts`: `pinOpenTasks` and `chooseDefault` (pins, then
  writes; `findWorkflow` with `update: "no"` for a name already installed).
  Covers AC-4, AC-5, AC-6, AC-7, AC-14 (second bullet).
- [x] **T6:** `src/uninstall-workflow.ts`. Messages:
  `<name> is the machine default (<file>): clear or change the machine default first`,
  `<name> is the default of <project> (<file>): change the default of <project> in <file> first`,
  `<name> is used by the open task <project> <branch>: finish or remove the task first`,
  `<name> is not an installed workflow (<home>/workflows): only installed workflows can be uninstalled`
  (built-in and project workflows get this one, naming why). Covers AC-11, AC-12.
- [x] **T7:** `src/marketplace.ts`: `listMarketplace`, `marketplaceProcess`, the
  `askGitHub` override option and a raw `Accept` header; a `marketplaceItem` mapper
  shared with `site/lib/marketplace.ts` (site keeps its behaviour, its tests stay
  green). `test/helpers.ts` `marketplace()` accepts optional `description`,
  `stargazers_count`, `pushed_at`, `html_url`, `archived` per repo (existing callers
  unchanged). Covers AC-17, AC-18, AC-20.
- [x] **T8:** `src/marketplace-cache.ts` (one hour, `force`, last list kept on
  failure with its date). Covers AC-18, AC-19.
- [x] **T9:** `src/commands/workflow.ts`: options `makeDefault`, `makeGlobal` go
  through `chooseDefault`; the output's header gets `global: true|false` and
  `machine_config: <file>`, and the selection line names each file written. New
  `uninstall(ctx, name)` rendering `type: workflow`, `uninstalled: <name>`,
  `folder`, then `## Warnings` when any. Covers AC-13, AC-15.
- [x] **T10:** `src/cli.ts`: `global` and `uninstall` boolean options in `args()`,
  the combinations refused (see Approach), usage lines. `uninstall` and `global`
  join the state-writing commands list if that list governs locking. Covers AC-13,
  AC-15.
- [x] **T11:** `src/workflows-list.ts`: `listWorkflows`, `defaultsInfo`. Covers
  AC-3, AC-8, AC-9, edges "machine default deleted by hand", "path or URL in the
  config", "shared name / shadowed", "project folder gone".
- [x] **T12:** `src/ui/data.ts`: `summaries` and `taskDetail` use the effective
  resolution; a **done** task whose workflow can no longer be resolved is no longer
  dropped: its steps are those of its history, in first-run order, type unknown shown
  as plain steps. Covers edge "uninstalling the workflow of a done task".
- [x] **T13:** `src/ui/server.ts`: `projectRoot` helper, the seven routes, an
  `installing` set (second install of the same repo while one runs → 409), names
  checked against the factory's own lists, errors as `{ error }` with the status
  (400 refused, 404 unknown, 409 busy, 502 marketplace). Covers AC-4–AC-7, AC-10,
  AC-11, AC-12, AC-17–AC-24.
- [x] **T14:** `src/ui/view.ts`: `workflowsView` with the three tabs and the
  no-project line (AC-1, AC-2), `defaultsSection` (AC-3, Change menus with **Not
  set**, AC-4), `installedSection` (rows, kind, source, steps, badges, graph on
  demand, error row, shadowed note, **Use for this project** / **Use on this
  machine**, **Uninstall** only on installed rows; AC-8–AC-11),
  `marketplaceSection` (filter, rows, **Installed** badge, **Install** / **Install
  and use as default** → this project / this machine, progress state, error with the
  cached list's date and the website link, graph on demand or "cannot read" line with
  the repo link; AC-17, AC-19–AC-21, AC-23), the three confirmation dialogs with the
  file written / folder deleted / repo link and the warning text of AC-21. All text
  from repos escaped with `esc`.
- [x] **T15:** `src/ui/page.html`: **Workflows** button next to the project menu,
  `view=workflows&tab=…` in the hash, back button to the tasks, data loading rules
  (see Approach), click handlers for every action, the confirm dialog generalised
  (`data-confirm="remove|default|install|uninstall"`), buttons disabled during an
  install, refresh of Installed (and the marketplace badges) when it ends. CSS for
  tabs, badges, the graph (reuse the history/site styles). Covers AC-1, AC-2, AC-23,
  AC-25.
- [x] **T16:** `desktop/`: nothing expected (same page, AC-25); check by hand that
  the desktop app opens the view and that GitHub links open outside the window like
  the PR links do.
- [x] **T17:** Docs: `docs/reference.md` — `<FACTORY_HOME>/config.yaml`, the
  effective workflow order, `--global`, `--uninstall` and its refusals, the
  marketplace cache, the dashboard's Workflows view, `workflow_ref` always recorded.
  `README.md` "Use a workflow": the dashboard's Workflows button. CLI usage text.
  `skill/factory/SKILL.md` only if it describes how the project's workflow is chosen
  (one line on the machine default).

### factory — revision after human-test feedback

Order: core (T18–T20), server (T21–T22), view and page (T23–T25), CLI and docs
(T26–T27). Each task test first; the first-round tests on the old shapes are
rewritten in the same task as the code they cover, not deleted up front.

- [x] **T18:** `src/workflows-list.ts`: `knownProjects(home)`; `defaultsInfo(home)`
  → `{ machine, projects }` with a per-project `effective`;
  `listWorkflows(home, projects)` with project rows for every known project,
  `project`, `default_of`, `machine_default`, `shadowed_in`. `src/ui/server.ts`
  `projectRoot` uses `knownProjects`. Covers AC-2, AC-3, AC-8, AC-9, edges "shared
  name / shadowed", "project folder gone", "path or URL in the config".
- [x] **T19:** `src/ui/targets.ts` (+ its `/targets.js` entry in `modules`): `defaultTargets(data, workflow)` (pure, over `WorkflowsData`), with
  the workflow given as `{ name, project? }` or, for a marketplace entry, the folder
  its clone will take. Covers AC-4b, AC-10, AC-21 (targets), edge "short name
  `default`".
- [x] **T20:** `src/defaults.ts`: `checkDefault`, `writeDefault`, `chooseDefaults`
  (check once, per-target results, others written when one fails); `chooseDefault`
  as a wrapper; `pinOpenTasks` → `pinTasks`. Covers AC-4c, AC-5, AC-6, AC-7, AC-14.
- [x] **T21:** `src/ui/server.ts`: `GET /api/workflows` for all projects;
  `POST /api/workflows/default` with `{ workflow, machine, projects }`, validation
  before any write (unknown project, no target, unknown workflow, disabled target),
  answer `{ results }`. Covers AC-2, AC-4, AC-4b, AC-4c, AC-24.
- [x] **T22:** `src/ui/server.ts`: `POST /api/workflows/install` with
  `default: { machine, projects }`, target checks before cloning, `chooseDefaults`
  after, `results` in the answer. Covers AC-21, AC-22, AC-24.
- [x] **T23:** `src/ui/view.ts`: `defaultsSection` (machine + one card per project,
  Change menu per target with **Not set**), `installedSection` (grouping, `default
  of <project>` badges, shadowed note with the projects, one **Use as default…**,
  Uninstall unchanged), `noProject()` text. Covers AC-2, AC-3, AC-4, AC-8, AC-10.
- [x] **T24:** `src/ui/view.ts`: `useAsDefaultView(name, targets, ticked)`,
  `defaultResultsView(results)`, `confirmDefaultView` for the Change action (file
  written, started tasks keep theirs), `confirmInstallView(entry, targets)`;
  `marketplaceSection` "Install and use as default…" opens the popup; `chooseUseView`
  removed. Covers AC-4, AC-4b, AC-4c, AC-21.
- [x] **T25:** `src/ui/page.html`: no `project` query and no refetch on menu
  change; popup state (ticked set, confirm count), the flows Use as default… →
  popup → POST → results → refresh, Change → confirm → POST, Install and use as
  default… → popup → install confirm → POST → results; CSS for the checkbox list
  and disabled reasons. Covers AC-2, AC-4b, AC-4c, AC-21, AC-23, AC-25.
- [x] **T26:** `src/commands/workflow.ts`: `--default --global` through
  `chooseDefaults` (checked once; output unchanged: each file written; a failure on
  one target names its file and exits 1 after writing the other). Covers AC-7,
  AC-15.
- [x] **T27:** Docs: `docs/reference.md` dashboard paragraph (every known project,
  the popup, per-target results); README unchanged unless it mentions the two
  buttons. `.factory/specs/feat-ui-workflows/test-plan.md` predates the spec
  revision: its manual cases for "Use for this project" / "Use on this machine" are
  updated by the test-plan step, not here.

## Tests

All written first, failing. Integration tests use `demoProject` in a temporary
`FACTORY_HOME`, local `file://` repos for marketplace workflows (`initRepo` with a
`process.yaml`), `FACTORY_MARKETPLACE_URL` from `marketplace({...})`, a fake `curl`
/ `gh` on `PATH` for the GitHub-limit cases. Server tests call `createHandler`
directly with the page's `Origin`.

| Test | AC | Level | File |
| --- | --- | --- | --- |
| TEST-1: `clearWorkflowInConfig` removes only the `workflow:` line; set/clear on invalid YAML throws naming the file and leaves it unchanged | AC-5, Edge | unit | `test/config.test.ts` |
| TEST-2: machine config: missing = null; set creates file and folder; clear leaves an empty file; unknown key, non-string, invalid YAML throw naming the file | AC-6, Edge | unit | `test/machine-config.test.ts` |
| TEST-3: `effectiveWorkflow`: project wins, else machine, else built-in, with `from` | AC-3, AC-16 | unit | `test/defaults.test.ts` |
| TEST-4: `localWorkflow("default")` is the built-in even with `factory-workflow-default` installed | Edge | unit | `test/workflow.test.ts` |
| TEST-5: with a machine default, `factory start` in a project without `workflow:` uses it; `status`, `graph` and task loading too | AC-16 | integration | `test/start.test.ts`, `test/status.test.ts`, `test/graph.test.ts` |
| TEST-6: machine default naming a deleted workflow: `start` fails with "workflow not found" naming `<home>/config.yaml` | AC-16, Edge | integration | `test/start.test.ts` |
| TEST-7: `start` records `workflow_ref` for the project default, the machine default and `default` | AC-14 | integration | `test/start.test.ts` |
| TEST-8: `chooseDefault` project: writes the short name, clears, refuses an invalid workflow (nothing written, error names the file at fault) | AC-4, AC-5, AC-7 | integration | `test/defaults.test.ts` |
| TEST-9: `chooseDefault` machine: writes `<home>/config.yaml`; refuses a project folder or a relative path | AC-6, AC-15 | integration | `test/defaults.test.ts` |
| TEST-10: pinning: an old open task without `workflow_ref` gets the current ref when the default changes, keeps nothing new when its workflow stays the same, done tasks untouched; a task with `workflow_ref` is unchanged | AC-14 | integration | `test/defaults.test.ts` |
| TEST-11: uninstall deletes the folder with its `.agents/`; refused for the machine default, a known project's default (named with its file), an open task's workflow (project and branch); built-in and project workflows refused; nothing deleted on refusal | AC-11, AC-12 | integration | `test/uninstall-workflow.test.ts` |
| TEST-12: uninstall with a known project whose config is invalid: done, with a warning naming the file; uninstalling the workflow of a done task is allowed | AC-12, Edge | integration | `test/uninstall-workflow.test.ts` |
| TEST-13: CLI `factory workflow web --uninstall`: YAML header `type: workflow`, `uninstalled: web`; same refusal messages, exit 1; refused with `--default`, `--global`, a request | AC-13 | integration | `test/cli.test.ts`, `test/workflow-command.test.ts` |
| TEST-14: CLI `--global`: machine default written, output names the file; `--default --global` writes both; `--global` with a request refused | AC-15 | integration | `test/workflow-command.test.ts`, `test/cli.test.ts` |
| TEST-15: `listMarketplace`: sorted by stars, archived dropped, fields mapped; 403 → `gh api`; limited and no `gh` → the `gh auth login` message | AC-17, AC-18, AC-19 | unit | `test/marketplace.test.ts` |
| TEST-16: `marketplaceProcess` reads a `file://` repo's `process.yaml`; a repo without one throws a readable error | AC-20 | unit | `test/marketplace.test.ts` |
| TEST-17: site still builds its entries through the shared mapper (existing site tests green, one new case on the mapper) | Constraints | unit | `test/site-marketplace.test.ts` |
| TEST-18: cache: second call within an hour does not fetch (fake curl counts calls); after an hour or with `force` it fetches; on failure returns the last list, its date and the error | AC-18, AC-19 | unit | `test/marketplace-cache.test.ts` |
| TEST-19: `listWorkflows`: order built-in, project, installed; kinds; source = git remote or folder; steps; badges; broken folder listed with its error; shadowed installed row | AC-8, AC-9, Edge | integration | `test/workflows-list.test.ts` |
| TEST-20: `defaultsInfo`: values, "not set" cases, effective with its origin, machine default not found flagged, project folder gone reported with its path, invalid machine config reported | AC-3, AC-2, Edge | integration | `test/workflows-list.test.ts` |
| TEST-21: UI data: a done task whose workflow was uninstalled stays in the history and its detail lists its steps from the history | Edge | integration | `test/ui.test.ts` |
| TEST-22: server GET `/api/workflows?project=demo` and without project | AC-1, AC-2, AC-3, AC-8 | integration | `test/ui-workflows.test.ts` |
| TEST-23: server POST `/api/workflows/default` project and machine, set and clear; unknown name, unknown project → 400/404; wrong Origin → 403; a path in `name` refused | AC-4–AC-7, AC-10, AC-24 | integration | `test/ui-workflows.test.ts` |
| TEST-24: server install: from the list (local `file://` repo) installs and lists it; with `use: "project"` writes the default; repo not in the list → 400; already installed → 400; failing validation leaves no folder | AC-21, AC-22, AC-24 | integration | `test/ui-workflows.test.ts` |
| TEST-25: server install twice at once (two concurrent requests): the second gets 409 | AC-23, Edge | integration | `test/ui-workflows.test.ts` |
| TEST-26: server uninstall: done; refused with the CLI's message | AC-11, AC-12 | integration | `test/ui-workflows.test.ts` |
| TEST-27: server marketplace: list with `installed` titles; refresh; unreachable → error + cached list + date; `/api/marketplace/process` graph and error | AC-17–AC-20 | integration | `test/ui-workflows.test.ts` |
| TEST-28: view: three tabs in order, back button, no-project line hides the project parts | AC-1, AC-2 | unit | `test/ui-workflows-view.test.ts` |
| TEST-29: view Defaults: values, "not set: uses the machine default" / "…: uses `default`", effective with origin, Change menu lists built-in, installed (and project workflows only for the project), **Not set**; confirmation names the file and says started tasks keep their workflow | AC-3, AC-4 | unit | `test/ui-workflows-view.test.ts` |
| TEST-30: view Installed: row content, badges, error row, Uninstall only on installed rows, its confirmation names the folder | AC-8–AC-11 | unit | `test/ui-workflows-view.test.ts` |
| TEST-31: view Marketplace: order, filter (name and description), Installed badge, Install buttons hidden when installed, install confirmation has the repo link and the warning text, disabled with progress while running, error block with cached date and website link, text from repos escaped | AC-17, AC-19, AC-21, AC-23 | unit | `test/ui-workflows-view.test.ts` |
| TEST-32: page serves the **Workflows** button and `view.js` exports the new functions (smoke) | AC-1, AC-25 | integration | `test/ui.test.ts` |

Manual (developer, at the human test step): open the view in the browser and in the
desktop app, change both defaults, install a real marketplace workflow, uninstall it,
cut the network and look at the Marketplace tab (AC-19, AC-25).

Tests of the revision (written first, failing; the first-round tests on the old
shapes are rewritten alongside):

| Test | AC | Level | File |
| --- | --- | --- | --- |
| TEST-33: `knownProjects`: one per project, root of its latest task, sorted; `projectRoot` agrees | AC-2, AC-24 | unit | `test/workflows-list.test.ts` |
| TEST-34: `defaultsInfo` with two projects: each with value, file, effective and origin; one with its folder gone has its error and the other is intact; no project → `projects: []`, machine still filled | AC-2, AC-3, Edge | integration | `test/workflows-list.test.ts` |
| TEST-35: `listWorkflows` with two projects: built-in, then each project's own rows with `project`, then installed; `default_of` lists both projects when both use it; `machine_default`; `shadowed_in` names the project with a same-name folder | AC-8, Edge | integration | `test/workflows-list.test.ts` |
| TEST-36: `defaultTargets`: installed workflow → machine and every project available; already default → `already`; shadowed in A → A disabled with reason; project workflow of A → only A available, machine and B disabled; project with error → disabled with its path; marketplace folder name shadowed → disabled | AC-4b, AC-10, AC-21, Edge | unit | `test/ui-targets.test.ts` |
| TEST-37: `chooseDefaults`: machine + two projects written, results per target; workflow checked once (invalid → nothing written, error names the file at fault); one project config read-only → its error naming the file, machine and the other project written; `value: null` clears each | AC-4c, AC-5, AC-6, AC-7, Edge | integration | `test/defaults.test.ts` |
| TEST-38: pinning on a default change pins a **done** task without `workflow_ref` whose workflow would change, and leaves one whose workflow stays | AC-14 | integration | `test/defaults.test.ts` |
| TEST-39: server GET `/api/workflows` covers every known project; `?project=` makes no difference | AC-2 | integration | `test/ui-workflows.test.ts` |
| TEST-40: server POST default `{ workflow, machine, projects }`: writes the ticked targets and answers `results`; unknown project → 400 and nothing written (machine included); no target → 400; another project's own workflow for B → 400; shadowed target → 400; partial failure → 200 with the failing target's error; `workflow: null` clears one project; old `scope` shape → 400 naming the new one; wrong Origin → 403 | AC-4, AC-4b, AC-4c, AC-24 | integration | `test/ui-workflows.test.ts` |
| TEST-41: server install with `default: { machine: true, projects: [A] }`: installs, writes both, `results`; a project with its own folder of that name → 400 before cloning (no folder created); unknown project → 400 before cloning | AC-21, AC-22, AC-24 | integration | `test/ui-workflows.test.ts` |
| TEST-42: view Defaults: machine card then one card per project sorted, each with its Change menu (the project's own workflows only on its card, shadowed installed one absent from that card, **Not set**); no project → the AC-2 line, machine card still there | AC-2, AC-3, AC-4 | unit | `test/ui-workflows-view.test.ts` |
| TEST-43: view Installed: rows grouped by project, `default of A` and `default of B` badges, shadowed note naming the projects, one **Use as default…** per readable row, no `data-use` buttons left | AC-8, AC-10 | unit | `test/ui-workflows-view.test.ts` |
| TEST-44: view popup: nothing ticked, `already` ticked and disabled, disabled targets show their reason, confirm reads "Use as the default of 2" with two ticked and is disabled at 0, started-tasks line; results view lists each target with file and written/error | AC-4b, AC-4c | unit | `test/ui-workflows-view.test.ts` |
| TEST-45: view install confirmation lists the ticked targets, the repo link and the AC-21 warning | AC-21 | unit | `test/ui-workflows-view.test.ts` |
| TEST-46: CLI `--default --global` with an invalid workflow writes neither file; valid → both files named in the output | AC-7, AC-15 | integration | `test/workflow-command.test.ts` |

Manual, added to the human test: with two known projects, open the view while the
menu shows one of them, tick the machine and both projects in the popup, check the
three files; make one project config read-only and check the per-target result;
install a marketplace workflow with "Install and use as default…" on one project.

## Traceability

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-1 | T14, T15 | TEST-22, TEST-28, TEST-32 |
| AC-2 | T11, T14, T15 | TEST-20, TEST-22, TEST-28 |
| AC-3 | T3, T11, T14 | TEST-3, TEST-20, TEST-22, TEST-29 |
| AC-4 | T5, T13, T14 | TEST-8, TEST-23, TEST-29 |
| AC-5 | T1, T5 | TEST-1, TEST-8, TEST-23 |
| AC-6 | T2, T5 | TEST-2, TEST-9, TEST-23 |
| AC-7 | T5 | TEST-8, TEST-23 |
| AC-8 | T11, T14 | TEST-19, TEST-22, TEST-30 |
| AC-9 | T11, T14 | TEST-19, TEST-30 |
| AC-10 | T13, T14 | TEST-23, TEST-30 |
| AC-11 | T6, T13, T14 | TEST-11, TEST-26, TEST-30 |
| AC-12 | T6, T13 | TEST-11, TEST-12, TEST-26 |
| AC-13 | T9, T10 | TEST-13 |
| AC-14 | T4, T5 | TEST-7, TEST-10 |
| AC-15 | T5, T9, T10 | TEST-9, TEST-14 |
| AC-16 | T3, T4 | TEST-3, TEST-5, TEST-6 |
| AC-17 | T7, T13, T14 | TEST-15, TEST-27, TEST-31 |
| AC-18 | T7, T8, T13 | TEST-15, TEST-18, TEST-27 |
| AC-19 | T8, T13, T14 | TEST-15, TEST-18, TEST-27, TEST-31 |
| AC-20 | T7, T13, T14 | TEST-16, TEST-27 |
| AC-21 | T13, T14 | TEST-24, TEST-31 |
| AC-22 | T13 | TEST-24 |
| AC-23 | T13, T14, T15 | TEST-25, TEST-31 |
| AC-24 | T13 | TEST-23, TEST-24 |
| AC-25 | T15, T16 | TEST-32, manual |
| Edge cases | T1–T3, T6, T11, T12 | TEST-1, TEST-2, TEST-4, TEST-6, TEST-12, TEST-19, TEST-20, TEST-21, TEST-25 |

Revision:

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-2 | T18, T21, T23, T25 | TEST-33, TEST-34, TEST-39, TEST-42 |
| AC-3 | T18, T23 | TEST-34, TEST-42 |
| AC-4 | T21, T23, T24 | TEST-40, TEST-42 |
| AC-4b | T19, T21, T24, T25 | TEST-36, TEST-40, TEST-44 |
| AC-4c | T20, T21, T24, T25 | TEST-37, TEST-40, TEST-44 |
| AC-5, AC-6, AC-7 | T20, T26 | TEST-37, TEST-46 |
| AC-8 | T18, T23 | TEST-35, TEST-43 |
| AC-10 | T19, T23 | TEST-36, TEST-43 |
| AC-14 | T20 | TEST-38 |
| AC-15 | T26 | TEST-46 |
| AC-21 | T19, T22, T24, T25 | TEST-36, TEST-41, TEST-45 |
| AC-22 | T22 | TEST-41 |
| AC-24 | T18, T21, T22 | TEST-33, TEST-40, TEST-41 |
| AC-25 | T25 | manual |

## Risks and decisions for the developer

- [ ] **Open question of the spec — `factory workflow` with no name listing the
  workflows:** recommended out of scope (as the spec proposes); `listWorkflows`
  makes it a small follow-up.
- [ ] **`localWorkflow("default")` always built-in (T3):** today an installed
  `factory-workflow-default` would be picked for `workflow: default`. Recommended:
  change it, since `start` now records `default` in every task. Alternative: keep it
  and record `null`/no ref for the built-in, which weakens AC-14.
- [ ] **`--global` refuses a project folder or a path (T5, T9):** the spec lists only
  built-in and installed workflows for the machine default (AC-4) but does not say
  what the CLI does with a path. Recommended: refuse, naming why (it would break in
  every other project). Alternative: accept absolute paths.
- [ ] **Blocking server during network work:** `curl`/`gh` and `git clone` (plus
  `npx skills` for a workflow's skills) run with `Bun.spawnSync`, as the CLI does; the
  dashboard's 3 s polling waits meanwhile (up to ~25 s for a GitHub search, longer
  for an install with skills). Recommended: accept for this version, the view shows
  progress (AC-23). Alternative: async `Bun.spawn` copies of these paths, more code
  and a second implementation to keep in step.
- [ ] **Concurrent installs (AC-23, edge):** with synchronous handlers two requests
  are already serialized; the `installing` set plus the "already installed" refusal
  make the second one fail cleanly. A second `factory ui` server on the machine is not
  covered (the "already installed from" / existing folder check is the only guard).
- [ ] **Marketplace process read (AC-20):** for GitHub repos it uses the contents
  API, which counts against the anonymous rate limit (60/h) and falls back on `gh`.
  The `FACTORY_MARKETPLACE_URL` override keeps replacing the search only; the
  process read in tests goes through `file://` clone URLs. If you prefer
  `raw.githubusercontent.com` (no API limit), say so.
- [ ] **Done task whose workflow was uninstalled (T12):** the spec says "its detail
  page shows its steps as recorded"; the state does not record the process, so the
  steps are rebuilt from the history (ids only, no types, no steps that never ran).
  Recommended: accept. Alternative: also snapshot the step list into the task at
  start (only helps tasks started after this change).
- [ ] **Pinning old tasks (AC-14):** a task started before this change, and whose
  project default is a path or URL, is pinned with that exact value; it keeps
  working as long as the folder exists.
- [ ] **Installed badge by short name (AC-17):** two marketplace repos sharing a short
  name both show **Installed** when either is; acceptable since installing the other
  one fails with the existing "already installed from" error.
- [ ] **Scope of the change:** 17 tasks touching the resolution used by every command
  (T4). Worth a careful review of `start`/`load` against the existing tests before
  the UI work.

Raised by the revision:

- [ ] **Validation before writing vs per-target errors (T21, T22):** a request
  naming an unknown project, or a target the popup shows disabled, is refused whole
  with nothing written (AC-24 says so for unknown projects; the others can only come
  from a crafted request). Write errors (file not writable, invalid YAML) are
  per-target (AC-4c). Recommended as planned.
- [ ] **API shape changes (T21, T22):** `/api/workflows/default` and
  `/api/workflows/install` change their bodies; the page is their only caller and
  the branch is not released, so no compatibility layer, only a 400 naming the new
  shape.
- [ ] **A project workflow is named with its owner** (`workflow: { name, project }`):
  without the owner, `x` could mean the installed `x` or project A's own `x`, and
  only the owner tells which folder the developer meant. Alternative: a row id from
  `listWorkflows`; the pair is enough and stays a name, as AC-24 asks.
- [ ] **`defaultTargets` shared by server and page (T19):** the page's modules are
  not bundled: each is transpiled alone and served by path (`/view.js`,
  `/markdown.js`, `/logos.js`). So `targets.ts` lives in `src/ui/`, has only type
  imports, and gets its own `/targets.js` entry; TEST-32's smoke check gains it. No
  bundler is introduced.
- [ ] **Two clones of the same project name:** `knownProjects` keeps one root per
  name (the latest task's), as `/api/open` does today; the other clone does not
  appear. Acceptable; noted in the docs paragraph.
- [ ] **Cost of reading every known project:** `GET /api/workflows` now reads each
  project's config and `workflows/` folder and runs `git remote get-url` per row; it
  is fetched only when the view opens and after an action, never on the 3 s tick.
  Fine for tens of projects.
- [ ] **"Already its default" targets are skipped, not rewritten:** shown ticked and
  disabled in the popup; if sent anyway, the server reports them `written: false`
  with "already its default" and does not touch the file.

