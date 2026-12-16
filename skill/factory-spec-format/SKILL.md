---
name: factory-spec-format
description: Default layout and templates for a feature's spec, implementation plan and manual test plan. Use only when the project has no spec format of its own, for example when its specs folder holds no spec yet.
---

# factory spec format

Use this format only when the project has no spec of its own. If the specs folder already holds specs, follow their format instead.

## Layout

One folder per task in the specs folder, named after the branch with every `/` replaced by `-`. For example, branch `feat/pdf-export` gives `specs/feat-pdf-export/`.

```
specs/feat-pdf-export/
├── spec.md        # what and why
├── plan.md        # how, repo by repo
└── test-plan.md   # what the developer checks by hand
```

The folder lives in the main repo, so the documents land in its PR. For a multi-repo task, the plan covers every repo. Diagrams, mock-ups or notes, if any, go in the same folder.

## IDs

- Each acceptance criterion in the spec gets a stable ID: `AC-1`, `AC-2`…
- The plan's tasks (`T1`) and tests (`TEST-1`) cite the ACs they cover.
- Each check of the test plan (`TP-1`) cites its ACs, so feedback can name it: "TP-2 fails".
- Never renumber. On feedback, strike a dropped AC through and say why: `~~**AC-3:** …~~ (dropped: reason)`.

## spec.md

```markdown
# <Feature name>

- **Status:** Draft | Approved
- **Branch:** <branch>
- **Request:** <the request, or a link to its issue>

## Problem

Who is affected and why the current behaviour does not work for them.

## Users

- <role>: <what they do with the feature>

## Goals

- <outcome the feature must deliver>

## Non-goals

- <what is deliberately left out>

## Acceptance criteria

- **AC-1:** <one observable behaviour, testable as written>
- **AC-2:** When <trigger>, <the system> <does what>.

## Edge cases

- <limit, error or unusual input, and the expected behaviour> (AC-n)

## Constraints

- <constraint> (source: <regulation, existing integration, performance…>)

## Open questions

- [ ] <decision still to make, and what it changes>
```

Rules:

- Describe what and why, never how: no endpoint, schema or framework in the ACs. Technical points go to Constraints or Open questions, or wait for the plan.
- One observable behaviour per AC. "When…, the system…" or Given/When/Then wording is welcome when it makes a behaviour clearer.
- Write unknowns as open questions instead of guessing.
- Past about 20 ACs, suggest splitting the request.

## plan.md

```markdown
# Plan: <feature name>

- **Spec:** spec.md
- **Status:** Draft | Approved
- **Repos:** <repo>, <repo>

## Approach

The chosen solution in a few paragraphs, and the alternatives set aside, with why.

## Current state

- <existing file, module or convention the change builds on> (`path`)

## Changes

### <repo>

- [ ] **T1:** <change> (`path/to/file`). Covers AC-1, AC-2.
- [ ] **T2:** <change>. Depends on T1.

## Tests

| Test | AC | Level | File |
| --- | --- | --- | --- |
| TEST-1: <scenario> | AC-1 | unit | `path/to/test` |

## Traceability

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-1 | T1 | TEST-1 |

## Risks and decisions for the developer

- [ ] <risk or choice, with the option you recommend>
```

Rules:

- Every AC appears in the traceability table. An AC with no automated test says it is covered by the test plan.
- The tests listed here are written first, failing, by the `tests` step, before any code.
- Check paths against the code, and flag new files as new.
- The builder ticks tasks as it goes.

## test-plan.md

```markdown
# Test plan: <feature name>

- **Spec:** spec.md

## Setup

1. <command to start the application from the task's worktree>
2. <data or account to prepare>

## Checks

### TP-1: <short title> (AC-1)

1. <action>
2. <action>

Expected: <what the developer should see>

## Edge cases to try

- <case> (expected: …)

## Not covered here

- <ACs covered only by automated tests>
```

Rule: one check per behaviour the developer can see, each citing its ACs.
