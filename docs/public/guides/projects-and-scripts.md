---
id: public.guides.projects-and-scripts
title: Projects and scripts
summary: Projects and the script runner.
description: Projects and the script runner.
kind: guide
classification: public
status: published
owners:
  - product-docs
  - runtime
authorship: authored
profiles:
  - public
  - engineering
public_path: /docs/guides/projects-and-scripts/
source_paths:
  - server/src/routes/projects/**
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: false
nav:
  section: guides
  order: 30
---

A project is a name plus an absolute working directory (`cwd`), with an
optional description and tags. Projects link to conversations, and most
project tools default to whichever project is linked to the current
conversation unless you pass `project_id` or `project_name` explicitly.
Creating a project auto-creates its `cwd` on disk if it doesn't already
exist.

## Scripts

A script is a small saved snippet (name, content, language) stored as its
own row, separate from the project's files on disk. When no language is
given, `add_script_to_project` guesses it from the script's filename
extension and falls back to `bash`.

| Tool | Effect |
| --- | --- |
| `add_script_to_project` | Save a new script to a project |
| `update_project_script` | Edit a script's content, name, or language without touching disk |
| `rename_project_script` | Rename a script |
| `delete_project_script` | Remove a script row |

Saved scripts can also be run over the API:

```http
POST /api/projects/:id/scripts/:scriptId/run
```

This pipes the script's content through the sandboxed shell runner in the
project's `cwd`, with a two-minute timeout, and records the exit code
against the script afterward.

## Files & working directory

A project's files are whatever lives in its `cwd`; there's no separate file
ledger to keep in sync. `move_project_file` and `delete_project_file`
operate directly on disk and refuse any path that resolves outside the
project's `cwd`. `set_project_cwd` re-anchors a project to a new directory,
optionally merging the old `cwd`'s contents into the new one.

## Project info

`get_project_info` returns a project's metadata plus a capped summary of
its scripts (up to 50) and files (up to 100) in one call, a quick way to
see what's already tracked before adding or editing anything.
`update_project` covers renaming a project or editing its description and
tags.

Beyond one-off scripts, a project can also launch longer-lived dev servers
through a separate run-config/runner subsystem with its own live-preview
proxy; see the
[source](https://github.com/legitm0nkey/bonobo-terminal/blob/main/server/src/routes/projects/projectRunnerRoutes.ts)
for specifics.

Source: [`server/src/tools/projects/`](https://github.com/legitm0nkey/bonobo-terminal/tree/main/server/src/tools/projects), [`server/src/routes/projects/`](https://github.com/legitm0nkey/bonobo-terminal/tree/main/server/src/routes/projects)
