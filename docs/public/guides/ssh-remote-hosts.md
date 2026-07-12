---
id: public.guides.ssh-remote-hosts
title: SSH and remote hosts
summary: SSH tooling, hosts, and capability bindings.
description: SSH tooling, hosts, and capability bindings.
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
public_path: /docs/guides/ssh-remote-hosts/
source_paths:
  - server/src/services/hosts/**
  - server/src/services/capabilities/**
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: false
nav:
  section: guides
  order: 60
---

Bonobo Terminal can reach beyond its own container: eight tools let the
agent open an SSH session to a remote host, run a command or script on it,
read and write files over SFTP, and forward a local port through the
connection. Everything after `ssh_connect` is scoped to the
`connection_id` it returns; nothing implicitly reuses a prior session.

## Tools

| Tool | Effect |
| --- | --- |
| `ssh_connect` | Opens a connection, returns a `connection_id` |
| `ssh_run` | Runs one command (30s default timeout) |
| `ssh_script` | Runs a multi-line script (2min default timeout, 5s–10min range), wrapped in `set -euo pipefail` unless `stop_on_error` is turned off |
| `ssh_read_file` / `ssh_write_file` | Read/write a remote file over SFTP |
| `ssh_tunnel` | Forward a local port to a `host:port` reachable from the remote side (defaults to `127.0.0.1`) |
| `ssh_list_connections` | List active connections |
| `ssh_disconnect` | Close a connection |

## Authentication

`ssh_connect` supports three auth methods: `password`, `key` (a private key
path, optionally passphrase-protected), and `agent` (via `SSH_AUTH_SOCK`).
If none is passed explicitly, it picks one in this order:

1. Key auth, if `~/.ssh/config` has an `IdentityFile` entry for that host.
2. Agent auth, if `SSH_AUTH_SOCK` is set.
3. The key at `~/.ssh/id_rsa`.

## Guardrails

`ssh_read_file` and `ssh_write_file` reject relative paths, paths with
null bytes, and anything under `/proc`, `/sys`, or `/dev` on the remote
host. `ssh_tunnel` refuses to forward to a small set of cloud metadata
endpoints (`169.254.169.254`, `metadata.google.internal`,
`metadata.internal`) so a compromised remote can't be used to reach
instance-metadata secrets.

These tools talk to the *remote* host's own shell over the SSH protocol.
They don't run inside the local bwrap sandbox that wraps `exec_command`
and `run_code` (see [Tools & approvals](/docs/guides/tools-and-approvals/)).
That sandbox's cgroup limits are sized to tolerate an SSH client
subprocess running locally, not to constrain whatever happens once you're
connected to another machine.

Source: [`server/src/tools/ssh/`](https://github.com/legitm0nkey/bonobo-terminal/tree/main/server/src/tools/ssh)
