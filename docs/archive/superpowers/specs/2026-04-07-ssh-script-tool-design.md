# SSH Script Tool (`ssh_script`) Design Spec

**Date:** 2026-04-07
**Status:** Draft
**Problem:** The model chains 20+ individual `ssh_run` calls for multi-step SSH operations (audits, diagnostics, deployments), each requiring manual approval. A system audit of melmbox produced 22 `ssh_run` calls across 6 LLM rounds, taking 127 seconds and requiring 22 approval clicks.

## Goal

Introduce an `ssh_script` tool that lets the model write a complete bash script, send it as a single tool call, and execute it over SSH with one user approval. This eliminates per-command approval fatigue while preserving the user's ability to review what will run.

## Design

### Tool contract

```typescript
ssh_script({
  connection_id: string,   // Required. Active SSH connection UUID.
  script: string,          // Required. Multi-line bash script.
  stop_on_error?: boolean, // Default: true. Prepend `set -euo pipefail`.
  timeout_ms?: number,     // Default: 120000 (2 min). Max: 600000 (10 min).
})
```

**Returns:** Combined stdout + stderr + exit code, same format as `ssh_run`.

### How it works

1. Model calls `ssh_script` with a bash script
2. `toolExecutor` checks risk tier (`execute`) and requests user approval via WebSocket
3. User sees the script in the approval card, approves or denies
4. On approval, the tool prepends `set -euo pipefail\n` (if `stop_on_error` is true) and passes the full string to `sshManager.runCommand()`
5. `ssh2` library's channel sends the string to the remote shell, which interprets newlines as command separators
6. Output streams back, truncated at the existing 1MB `MAX_OUTPUT` limit
7. Result returned to the model as `stdout\n[stderr] ...\n[exit code: N]`

No changes to `sshManager.ts` — `runCommand()` already handles multi-line strings.

### Risk tier

`execute` — the same tier as `ssh_run`. The `SAFE_COMMAND_PATTERNS` auto-approval does NOT apply to `ssh_script` because scripts are opaque multi-line strings that cannot be classified by single-command patterns. This is intentional: the user should always review a script before it runs.

### Default timeout

120 seconds (vs 30 seconds for `ssh_run`). Scripts typically do more work. Clamped to `[5000, 600000]` ms.

### Error handling (`set -euo pipefail`)

When `stop_on_error` is true (default), the tool prepends:
```bash
set -euo pipefail
```

This means:
- `set -e` — exit immediately on any non-zero exit code
- `set -u` — treat unset variables as errors
- `set -o pipefail` — pipeline fails if any command in a pipe fails

The model receives partial output up to the failure point, plus the exit code.

When `stop_on_error` is false, the script runs all commands regardless of failures. Useful for audit-style operations where some commands are expected to fail (e.g., checking whether a package is installed).

### System prompt integration

Update the SSH Operations Guide task pattern (`server/data/task-patterns.json`, id: `ssh-operations`) to add:

```
For multi-step operations (audits, diagnostics, setup scripts), write a bash script and
use `ssh_script` instead of chaining `ssh_run` calls. This requires only one approval
for the entire script. Use `ssh_run` for single ad-hoc commands.
```

### Approval UX

The existing approval card (`ToolCallInline.tsx`) already renders tool arguments. For `ssh_script`, the `script` argument will be visible in the approval card as a multi-line string. No frontend changes needed — the card already handles multi-line argument values.

### Terminal panel output

Mirror the script execution to the terminal panel, following the same pattern as `batch_commands`:

```
──── AI: ssh_script (melmbox) ────
$ <first 3 lines of script>...
<stdout output>
[stderr] <if any>
[exit code: 0]
──────────────────────────────────
```

## Files to change

| File | Change | Size |
|------|--------|------|
| `server/src/tools/sshScript.ts` | New tool handler | ~50 lines |
| `server/src/config/toolDefs/ssh.ts` | Add `ssh_script` tool definition | ~25 lines |
| `server/src/tools/index.ts` | Add import | 1 line |
| `server/src/services/commandRisk.ts` | Add `ssh_script: "execute"` to `RISK_TIERS` | 1 line |
| `server/data/task-patterns.json` | Update SSH Operations Guide prompt | ~3 lines |
| `CLAUDE.md` | Update SSH tool group table | ~2 lines |

**No changes to:** `sshManager.ts`, `toolExecutor.ts`, `approvalHandler.ts`, `toolRouter.ts`, or any frontend code.

## What this does NOT do

- **No sandbox/isolation** — the remote host IS the sandbox. The user controls what runs there via the approval gate.
- **No streaming** — output is collected and returned when the script completes. Streaming would require changes to `sshManager` and the SSE protocol; out of scope.
- **No file upload** — the script is passed as a string via the SSH channel, not uploaded via SFTP. This limits script size to what fits in an SSH channel (~1MB), which is more than sufficient.
- **No interactive commands** — same limitation as `ssh_run`. Scripts must be non-interactive.

## Example: before and after

**Before (22 approval prompts):**
```
User: "audit melmbox"
Model: ssh_list_connections()              -> approve
Model: ssh_connect(host="melmbox")         -> approve
Model: ssh_run("hostname && uname -a")     -> approve
Model: ssh_run("df -h")                    -> approve
Model: ssh_run("free -h")                  -> approve
... 17 more ssh_run calls, each needing approval ...
```

**After (2 approval prompts):**
```
User: "audit melmbox"
Model: ssh_list_connections()              -> auto (read tier)
Model: ssh_connect(host="melmbox")         -> approve
Model: ssh_script(script="#!/bin/bash      -> approve
  hostname && uname -a
  echo '---'
  df -h
  echo '---'
  free -h
  echo '---'
  lsblk -o NAME,SIZE,TYPE,MOUNTPOINT
  ...")
```

## Success criteria

1. A system audit that previously required 22 approvals requires at most 3 (list connections, connect, run script)
2. All existing `ssh_run` tests continue to pass
3. The model naturally chooses `ssh_script` for multi-command SSH tasks when guided by the updated task pattern
4. Scripts with `set -euo pipefail` correctly stop on first error and return partial output
