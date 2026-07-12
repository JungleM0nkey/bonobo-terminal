---
id: public.guides.tools-and-approvals
title: Tools and approvals
summary: Tool risk tiers, approval gate, and sandboxing.
description: Tool risk tiers, approval gate, and sandboxing.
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
public_path: /docs/guides/tools-and-approvals/
source_paths:
  - server/data/tool-definitions.json
  - server/src/services/tools/commandRisk.ts
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: true
nav:
  section: guides
  order: 20
---

Every tool call the model makes (a file read, a shell command, an SSH
connection) is classified into one of four risk tiers before it runs, and
that tier decides whether you're asked first.

## Risk tiers

| Tier | Behavior | Examples |
| --- | --- | --- |
| `read` | Runs immediately, no prompt | `read_file`, `search_code`, `search_memory` |
| `write` | Asks first | `write_file`, `update_project`, `export_repomap` |
| `execute` | Asks first | `exec_command`, `run_code`, `ssh_run`, `browse_web` |
| `destructive` | Always asks, individually | `delete_project_file`, `install_model_for_hardware` |

Every built-in tool carries an explicit tier in its own definition. MCP
tools without one fall back to whatever risk annotation the MCP server
itself reports, and if even that's missing, they default to `execute`.
Nothing unrecognized gets treated as safe-to-read.

You can also turn individual tools off entirely from **Settings → Toolbox**,
which lists every built-in tool grouped by category.

## The approval gate

When a call needs a prompt, an approval card shows the tool name and its
arguments, with options to approve, deny, or approve more broadly:

- **Approve all (this turn)** auto-approves every subsequent
  non-destructive call for the rest of that turn.
- **Approve all remaining** appears when a multi-step tool chain is
  running, and covers just the calls left in that chain.

`destructive` calls always re-prompt individually regardless. That floor is
enforced server-side, not just hidden in the UI. If nothing is answered
within 60 seconds, or the approval connection drops, the call is denied
automatically rather than left hanging.

## Sandboxing

Shell and script tools that get approved (`exec_command`, `exec_script`,
project script runs) execute inside a `bubblewrap` (`bwrap`) sandbox by
default:

- a fresh tmpfs `$HOME`, with nothing visible except a short read-only
  allowlist (`.gitconfig`, `.bun`, `.config/bun`)
- the working directory bind-mounted read-write, with `.env` and credential
  files inside that bind masked to `/dev/null`
- no network namespace unless the tool opts in
- cgroup limits on memory, CPU quota, and process count

`run_code` can alternatively run inside a SmolVM microVM, a full Linux
guest kernel per invocation. The shipped Docker image pins
`SANDBOX_BACKEND=bwrap`; left on `auto`, the runner prefers SmolVM whenever
its probe passes and falls back to bwrap only when SmolVM isn't available.
See [Configuration](/docs/reference/configuration/) for the
`SANDBOX_BACKEND` switch.

`bwrap` isolation depends on unprivileged user namespaces, which most Docker
hosts disable by default. See [Known issues](/docs/reference/known-issues/)
for what happens when that probe fails and how to check which mode is
actually active on your install.

For the full mount and isolation logic, see the
[sandbox builder source](https://github.com/legitm0nkey/bonobo-terminal/blob/main/server/src/config/sandbox/builders/execProfile.ts)
and the [SmolVM pilot notes](https://github.com/legitm0nkey/bonobo-terminal/blob/main/docs/reference/sandbox-smolvm.md)
on GitHub.
