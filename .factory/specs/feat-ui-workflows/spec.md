# Workflows in factory ui: browse, choose the default, install from the marketplace

- **Status:** Draft (revised after human-test feedback)
- **Branch:** feat/ui-workflows
- **Request:** "je veux améliorer la factory. Je veux qu'il y ait un bouton dans l'ui pour voir les workflow : déjà installé, par défaut, marketplace. On doit ainsi pouvoir changer de workflow par défaut et en découvrir des nouveaux."

## Problem

Workflows can only be handled from the terminal or the coding agent:
`factory workflow <name> [--default]`, `/factory workflow <name> "…"`. The dashboard
(`factory ui` and the AI Factory app) shows tasks but says nothing about workflows: the
developer cannot see which workflow a project uses, which ones are on the machine, nor
discover the marketplace without leaving for the website. There is also no way to set
a workflow for every project of the machine: a project without `workflow:` in its
config always gets the built-in `default` workflow.

## Users

- Developer, in the dashboard: sees the workflows (the defaults, the installed ones,
  the marketplace), makes a workflow the default of the projects they tick and/or of
  the machine,
  installs a workflow from the marketplace, removes one they no longer want.
- Orchestrating agent and developer in the terminal: get the machine-wide default and
  the removal with `factory workflow` too, so the dashboard does nothing the CLI cannot.

## Goals

- A **Workflows** button in the dashboard header opens a workflows view with three
  sections: **Defaults**, **Installed**, **Marketplace**.
- Make a workflow the default of one or several projects, and/or of the machine, by
  ticking them in one popup, whatever project the header menu shows.
- Discover the marketplace's workflows, see what each one does, and install one (and,
  in the same action, make it a default).
- Uninstall an installed workflow.

## Non-goals

- No workflow editor: creating or changing a workflow stays with `/factory-process`.
- No publishing to the marketplace from the dashboard.
- No update of an installed workflow from the dashboard (still done by
  `factory workflow <name> --update` or when a task starts with it), and no check for
  updates in the list.
- No change to the workflow of a task already started (see AC-14).
- No install from an arbitrary git URL in the dashboard: only marketplace workflows
  (other URLs stay with `factory workflow <url>`).
- No removal of the built-in `default` workflow, nor of a project's own
  `workflows/<name>` folder (it belongs to the repo).
- No search engine of its own: the marketplace list is the GitHub topic search the
  website already uses, filtered in the page.

## Definitions

- **Built-in workflow:** `default`, shipped in the factory binary.
- **Installed workflow:** a folder of `<FACTORY_HOME>/workflows/` (as
  `installedWorkflows` lists them). Its name is the folder name; its short name drops
  the factory prefixes (`workflowTitle`).
- **Known project:** a project the factory has a task for (open or done), with its
  root folder the `project_root` of its most recent task, as `/api/open` finds it
  today. The header's `project` menu lists the same projects.
- **Project workflow:** a folder `<project root>/workflows/<name>` of a known project;
  it can be chosen as the default of that project only, and cannot be uninstalled.
- **Project default:** the `workflow:` key of the project config
  (`.factory/config.yaml` or `factory.yaml`), as `factory workflow <name> --default`
  writes it today.
- **Machine default (new):** the `workflow:` key of a new file
  `<FACTORY_HOME>/config.yaml`. It holds only that key for now; any other key is an
  error naming the file.
- **Effective workflow of a project:** the project default if set, else the machine
  default if set, else `default`. The view shows which level it comes from.
- **Marketplace workflow:** a public, non-archived GitHub repo with the topic
  `software-factory-workflow` (`TOPIC` in `src/marketplace.ts`).

## Acceptance criteria

### Entry point and layout

- **AC-1:** The dashboard header has a **Workflows** button, next to the project menu.
  It opens the workflows view in the main area; the view has a way back to the tasks.
  The view's sections are **Defaults**, **Installed** and **Marketplace**, in that
  order, reachable as tabs.
- **AC-2:** The view does not depend on the header's `project` menu: it covers every
  known project, whatever the menu shows, and changing the menu changes nothing in it.
  With no known project yet, the project parts are hidden and a line says to start a
  task in a project to set its default; the machine default still works.

### Defaults

- **AC-3:** The Defaults section shows:
  - the machine default: its value, or "not set: uses `default`", and its file;
  - one line per known project, sorted by name: its default from the config (or "not
    set: uses the machine default" / "…: uses `default`"), its config file, and its
    effective workflow with where it comes from (`project`, `machine`, `built-in`).
- **AC-4:** Each of these lines has a **Change** action: a list of every workflow that
  can be its default (the built-in `default`, the installed ones, and for a project
  that project's own workflows), plus **Not set** to clear it. Choosing one asks for
  confirmation, saying which file is written (the project config path, or
  `<FACTORY_HOME>/config.yaml`) and that tasks already started keep their workflow.
- **AC-4b:** Every other way to make a workflow a default (AC-10, AC-21) opens one
  popup, **"Use `<name>` as the default of…"**, where the developer ticks what it
  applies to:
  - **This machine** (`<FACTORY_HOME>/config.yaml`), with the current machine default;
  - each known project, sorted by name, with its current default and config file.
  Nothing is ticked at first. A target that already uses this workflow as its default
  is shown ticked and disabled ("already its default"). A target that cannot take it
  is shown disabled with the reason: another project's own workflow (only its project
  can take it), an installed workflow shadowed in that project by its own folder of
  the same name, a project whose folder or config cannot be read (the error, with the
  path). The confirm button names how many targets change and is disabled while none
  is ticked; the popup recalls that tasks already started keep their workflow.
- **AC-4c:** Confirming the popup checks the workflow once (AC-7), then writes each
  ticked target (AC-5, AC-6). The result lists each target with its file and whether
  it was written; a target that fails (file not writable, invalid YAML) shows its
  error naming the file, and the others are still written. The view then refreshes.
- **AC-5:** Setting the project default writes `workflow: <name>` in the project config
  exactly as `factory workflow <name> --default` does (`setWorkflowInConfig`); clearing
  it removes the `workflow:` line, leaving the rest of the file untouched. The written
  value is the short name when it resolves to the same folder, as the CLI does.
- **AC-6:** Setting the machine default writes `<FACTORY_HOME>/config.yaml`, creating
  it if needed; clearing it removes the key (the file may stay empty).
- **AC-7:** A workflow chosen as a default is checked first (`validateWorkflow`);
  invalid, nothing is written and the error, naming the file at fault, is shown.

### Installed

- **AC-8:** The Installed section lists the built-in `default`, then the known
  projects' own workflows (grouped by project), then the installed workflows, sorted
  by name. Each row shows: its name, its kind (`built-in`, `project` with the project
  name, `installed`), where it comes from (the git remote URL, or the folder), its
  number of steps, a badge `machine default` and a badge `default of <project>` for
  each project whose default it is, and the drawing of its steps (`processGraph`),
  shown on demand.
- **AC-9:** A workflow folder that cannot be read (no or invalid `process.yaml`) is
  still listed, with the error instead of its steps, so it can be uninstalled.
- **AC-10:** Each readable row has one **Use as default…** button that opens the
  AC-4b popup for that workflow (for a project workflow, only its project can be
  ticked; the machine cannot take it).

### Uninstall

- **AC-11:** Installed workflows (and only those) have **Uninstall**. It asks for
  confirmation, naming the folder that will be deleted, then deletes
  `<FACTORY_HOME>/workflows/<name>` with everything in it (its skills live there).
- **AC-12:** Uninstall is refused, deleting nothing, with a message that says why and
  what to do, when the workflow:
  - is the machine default (`clear or change the machine default first`);
  - is the default of a project the factory knows (a project with a task), named in
    the message with its config file (`change the default of <project> in <file>
    first`);
  - is used by an open task (not done), named by project and branch (`finish or
    remove the task first`).
  A project config that cannot be read does not block the uninstall; it is reported
  as a warning in the result.
- **AC-13:** The CLI gets the same action: `factory workflow <name> --uninstall`, same
  checks, same messages, output in Markdown with a YAML header (`type: workflow`,
  `uninstalled: <name>`).

### Tasks keep their workflow

- **AC-14:** Changing a default never changes the workflow of a task already started:
  - from now on, `factory start` always records the task's `workflow_ref`, including
    when it came from the project default, the machine default, or `default`;
  - before writing a new default (project or machine, from the dashboard or the CLI),
    tasks without `workflow_ref` (open or done) that would resolve to another workflow after
    the change get their current workflow recorded as `workflow_ref`.

### Machine default in the CLI and in resolution

- **AC-15:** `factory workflow <name> --global` makes it the machine default (with the
  same find, download and check as `--default`); its output says so and gives the
  file. `--default` and `--global` may be given together.
- **AC-16:** Wherever the project's workflow is resolved (`factory start`,
  `factory status`, `factory graph`, task loading, the dashboard), a project without
  `workflow:` uses the machine default when set, else `default`. A machine default
  that names a workflow no longer on the machine fails with the usual "workflow not
  found" error, naming `<FACTORY_HOME>/config.yaml`.

### Marketplace

- **AC-17:** The Marketplace section lists the marketplace workflows, most stars
  first: short name, `owner/repo` (link to the repo), description, stars, last update,
  and a badge **Installed** when a workflow of the same short name is installed.
  A filter field narrows the list by name and description, in the page.
- **AC-18:** The list is fetched by the server, not by the browser, the same way as
  `searchMarketplace` (anonymous `curl`, then `gh api` when GitHub limits it, and
  `FACTORY_MARKETPLACE_URL` to replace GitHub in tests). It is cached in
  `<FACTORY_HOME>/cache/` for one hour; a **Refresh** action fetches it again.
- **AC-19:** When the list cannot be fetched, the section shows the error (for example
  GitHub's limit with the `gh auth login` advice), the last cached list if there is
  one with its date, and a link to the marketplace website. The other sections keep
  working.
- **AC-20:** Opening a marketplace workflow shows its steps drawing, from the repo's
  `process.yaml` read on demand; when it cannot be read, a line says so and links to
  the repo.
- **AC-21:** Each marketplace workflow that is not installed has **Install** and
  **Install and use as default…**. The latter opens the AC-4b popup (machine and every
  known project) before installing. Both ask for confirmation showing the repo link,
  the ticked targets for the latter, and the warning: "A workflow holds
  instructions and scripts that run on your machine, and anyone can publish one. Look
  at its repo before you install it."
- **AC-22:** Installing does what `factory workflow <url>` does (`findWorkflow`: clone
  into `<FACTORY_HOME>/workflows/`, check, install its skills), with the clone URL
  taken from the server's marketplace list for the `owner/repo` the page sent; a repo
  not in that list is refused. A failed install leaves nothing behind (as today) and
  shows the error and writes no default. "Install and use as default…" then does
  AC-4c for the ticked targets.
- **AC-23:** While an install runs, its buttons are disabled and show progress; the
  view refreshes the Installed section when it ends.

### API and safety

- **AC-24:** Reads (`GET`) and actions (`POST`) follow the server's existing rules:
  only this machine's host, actions only with the page's `Origin`. Every action takes
  names (workflow name, `owner/repo`, project name), never a path or URL from the
  request: folders come from the factory's own lists. Setting defaults takes the
  workflow name, `machine` (true/false) and a list of project names; an unknown
  project name is refused before anything is written.
- **AC-25:** The view works in the AI Factory desktop app as in the browser (it is the
  same page).

## Edge cases

- The machine default names a workflow that was deleted by hand: the Defaults section
  shows it with a "not found" warning and the Change action still works. (AC-3, AC-16)
- The project config names a path (`./workflows/x`) or a git URL: shown as written;
  the list marks the matching folder when it can tell. (AC-3, AC-8)
- An installed workflow and a project workflow share a name: in that project, the
  project's wins, as in `localWorkflow`; both rows are shown, the shadowed one says in
  which projects, and that project is disabled for it in the popup. (AC-4b, AC-8)
- Two marketplace repos with the same short name: both shown with their `owner/repo`;
  installing the second one fails with the existing "already installed from" error.
  (AC-17, AC-22)
- A marketplace repo whose short name is `default`: listed, but "use as default" uses
  its full repo name so it is not taken for the built-in one. (AC-21)
- A known project's folder is gone: its line shows the error with the path, it is
  disabled in the popup; the machine and the other projects still work. (AC-3, AC-4b)
- The popup is confirmed with several projects, one of them read-only: the others and
  the machine are written, that one shows its error. (AC-4c)
- The header's project menu changes while the workflows view is open: the view stays
  as it is. (AC-2)
- The project config cannot be written (read-only, invalid YAML): nothing is
  changed, the error names the file. (AC-5)
- `<FACTORY_HOME>/config.yaml` invalid: every command that resolves a workflow fails
  with an error naming it; the dashboard shows it in the Defaults section. (AC-6, AC-16)
- Uninstalling the workflow of a done task: allowed; the task stays in the history,
  its detail page shows its steps as recorded. (AC-12)
- Two installs of the same workflow at once (two clicks, two windows): the second is
  refused while the first runs. (AC-23)
- No network: Installed and Defaults work; Marketplace shows AC-19. (AC-19)

## Constraints

- The dashboard is `src/ui/` (server `server.ts`, data `data.ts`, view `view.ts`,
  page `page.html`); view code is TypeScript sent to the browser and tested in
  TypeScript (source: existing code).
- Reuse the CLI's functions (`findWorkflow`, `validateWorkflow`, `installedWorkflows`,
  `localWorkflow`, `setWorkflowInConfig`, `processGraph`, `workflowTitle`); the
  marketplace list search is shared with `site/lib/marketplace.ts` where it can be
  (source: existing code).
- CLI output is Markdown with a YAML header via `src/output.ts`, no `--json`; errors
  name the file at fault (source: CLAUDE.md).
- Tests never touch the network, `~/.factory` or `~/.claude`: `FACTORY_HOME`,
  `FACTORY_CLAUDE_DIR`, `FACTORY_MARKETPLACE_URL` and local `file://` repos (source:
  CLAUDE.md, existing tests).
- `docs/reference.md` documents `<FACTORY_HOME>/config.yaml`, `--global` and
  `--uninstall`; README's "Use a workflow" mentions the dashboard (source: existing
  docs).

## Open questions

- [ ] Shall `factory workflow` with no name list the workflows (the CLI twin of the
  Installed section)? Proposed: out of scope for now.

## Changes after human-test feedback

- Making a workflow a default no longer depends on the project chosen in the header
  menu: the "Use `<name>` as the default of…" popup lists the machine and every known
  project, to tick (AC-2, AC-4b, AC-4c).
- The Defaults section shows every known project, not only the selected one (AC-3).
- The Installed section shows every known project's own workflows and a
  `default of <project>` badge per project; "Use for this project" / "Use on this
  machine" become one **Use as default…** button (AC-8, AC-10).
- "Install and use as default…" uses the same popup (AC-21, AC-22); the API takes a
  list of projects (AC-24).
