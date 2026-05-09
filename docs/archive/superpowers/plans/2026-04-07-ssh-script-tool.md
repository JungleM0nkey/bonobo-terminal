# SSH Script Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an `ssh_script` tool that executes a multi-line bash script over SSH with a single user approval, eliminating per-command approval fatigue.

**Architecture:** New tool handler `sshScript.ts` calls the existing `sshManager.runCommand()` with the full script string. Tool definition added to the SSH group. Risk tier is `execute` (always requires approval). System prompt updated to guide the model toward `ssh_script` for multi-command SSH tasks.

**Tech Stack:** Bun, TypeScript, ssh2 (via existing sshManager), bun:test

---

## File Structure

| File | Action | Responsibility |
|------|--------|---------------|
| `server/src/tools/sshScript.ts` | Create | Tool handler: validates args, prepends `set -euo pipefail`, calls sshManager, mirrors output to terminal |
| `server/src/config/toolDefs/ssh.ts` | Modify | Add `ssh_script` tool definition to `SSH_TOOLS` array |
| `server/src/tools/index.ts` | Modify | Add import for `sshScript.js` |
| `server/src/services/commandRisk.ts` | Modify | Add `ssh_script: "execute"` to `RISK_TIERS` |
| `server/src/services/commandRisk.test.ts` | Modify | Add tests for `ssh_script` risk tier |
| `server/data/task-patterns.json` | Modify | Update SSH Operations Guide to mention `ssh_script` |
| `CLAUDE.md` | Modify | Add `ssh_script` to SSH tool group table |

---

### Task 1: Add `ssh_script` to risk tier registry and test it

**Files:**
- Modify: `server/src/services/commandRisk.ts:38` (add to RISK_TIERS)
- Modify: `server/src/services/commandRisk.test.ts` (add new describe block)

- [ ] **Step 1: Write the failing tests**

Add at the end of `server/src/services/commandRisk.test.ts`:

```typescript
describe("ssh_script risk tier", () => {
  it("ssh_script is always execute tier regardless of content", () => {
    expect(getRiskTier("ssh_script", { script: "ls -la" })).toBe("execute");
    expect(getRiskTier("ssh_script", { script: "hostname && uname -a" })).toBe("execute");
  });

  it("ssh_script with destructive content stays execute (not escalated)", () => {
    // ssh_script doesn't parse script content for SAFE/DESTRUCTIVE patterns
    // because scripts are opaque multi-line strings — the user reviews the full script
    expect(getRiskTier("ssh_script", { script: "rm -rf /tmp/*" })).toBe("execute");
  });

  it("ssh_script requires approval", () => {
    expect(needsApproval("ssh_script", { script: "ls" })).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/services/commandRisk.test.ts`

Expected: FAIL — `ssh_script` is not in `RISK_TIERS`, so it falls through to the default `"execute"`. Actually, the first two tests will pass (default is `"execute"`), but the third test (`needsApproval`) will also pass because unknown tools default to auto-approved (return `false`). Let me correct the test expectations.

Actually, looking at `commandRisk.ts` line 214-218: unknown tools not in `RISK_TIERS` return `false` for `needsApproval`. So the `needsApproval` test WILL fail until we add `ssh_script` to `RISK_TIERS`. Run the tests to confirm this.

- [ ] **Step 3: Add `ssh_script` to RISK_TIERS**

In `server/src/services/commandRisk.ts`, add after the `ssh_run: "execute"` line (currently line 37):

```typescript
  ssh_run: "execute",
  ssh_script: "execute",
  ssh_tunnel: "execute",
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/services/commandRisk.test.ts`

Expected: All 77+ tests pass (74 existing + 3 new).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/commandRisk.ts server/src/services/commandRisk.test.ts
git commit -m "feat(ssh_script): add risk tier registration and tests"
```

---

### Task 2: Add tool definition to SSH_TOOLS

**Files:**
- Modify: `server/src/config/toolDefs/ssh.ts` (add to SSH_TOOLS array)

- [ ] **Step 1: Add the tool definition**

In `server/src/config/toolDefs/ssh.ts`, add a new entry to the `SSH_TOOLS` array after the `ssh_run` entry (after line 35):

```typescript
  {
    name: "ssh_script",
    description:
      "Execute a multi-line bash script on a remote SSH host in a single call. " +
      "Use this instead of chaining multiple ssh_run calls -- it requires only one approval " +
      "for the entire script. By default, scripts run with `set -euo pipefail` (stop on " +
      "first error). Set stop_on_error=false for audit-style scripts where some commands " +
      "may fail. Do not use for interactive commands.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string", description: "Active SSH connection UUID from ssh_connect." },
        script: { type: "string", description: "Multi-line bash script to execute on the remote host." },
        stop_on_error: {
          type: "boolean",
          description: "Prepend `set -euo pipefail` to stop on first error. Default: true. Set to false for audit scripts where failures are expected.",
        },
        timeout_ms: {
          type: "integer",
          description: "Execution timeout in milliseconds. Default: 120000 (2 min). Max: 600000 (10 min).",
        },
      },
      required: ["connection_id", "script"],
    },
    riskTier: "execute",
  },
```

- [ ] **Step 2: Verify types compile**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | grep -E "ssh.ts|toolDefs" | head -5`

Expected: No new errors in `ssh.ts` or `toolDefs/`.

- [ ] **Step 3: Commit**

```bash
git add server/src/config/toolDefs/ssh.ts
git commit -m "feat(ssh_script): add tool definition to SSH_TOOLS"
```

---

### Task 3: Create the tool handler

**Files:**
- Create: `server/src/tools/sshScript.ts`
- Modify: `server/src/tools/index.ts` (add import)

- [ ] **Step 1: Create the tool handler**

Create `server/src/tools/sshScript.ts`:

```typescript
import { registerTool } from "../services/toolExecutor.js";
import { sshManager } from "../services/sshManager.js";
import { ptyManager } from "../services/ptyManager.js";
import { str, num, bool } from "../utils/toolArgs.js";
import { DIM, CYAN, RED, RESET } from "../utils/ansi.js";

/** Default timeout for scripts: 2 minutes (vs 30s for ssh_run). */
const DEFAULT_TIMEOUT_MS = 120_000;
/** Absolute max timeout: 10 minutes. */
const MAX_TIMEOUT_MS = 600_000;
/** Minimum timeout: 5 seconds. */
const MIN_TIMEOUT_MS = 5_000;

registerTool("ssh_script", async (args, context) => {
  const connectionId = str(args, "connection_id");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const script = str(args, "script");
  if (!script.trim()) {
    return "Error: no script provided";
  }

  const stopOnError = bool(args, "stop_on_error", true);
  const rawTimeout = args.timeout_ms ? num(args, "timeout_ms", DEFAULT_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(rawTimeout, MAX_TIMEOUT_MS));

  // Prepend strict mode if requested
  const fullScript = stopOnError
    ? `set -euo pipefail\n${script}`
    : script;

  // Mirror script preview to terminal panel
  const previewLines = script.split("\n").slice(0, 3);
  const preview = previewLines.join("\n");
  const ellipsis = script.split("\n").length > 3 ? "\n..." : "";
  const termHeader = [
    `\r\n${DIM}──── AI: ssh_script ────${RESET}`,
    `${CYAN}$ ${preview}${ellipsis}${RESET}`,
  ].join("\r\n");
  ptyManager.writeOutput(context.convId, termHeader);

  const result = await sshManager.runCommand(connectionId, fullScript, timeoutMs);

  // Build output for LLM (same format as ssh_run)
  const parts: string[] = [];
  if (result.stdout) {
    parts.push(result.stdout);
  }
  if (result.stderr) {
    parts.push(`[stderr] ${result.stderr}`);
  }
  parts.push(`[exit code: ${result.exitCode}]`);

  // Mirror result to terminal
  const termOutput: string[] = [];
  if (result.stdout) {
    for (const line of result.stdout.split("\n").slice(0, 50)) {
      termOutput.push(line);
    }
    if (result.stdout.split("\n").length > 50) {
      termOutput.push(`${DIM}... (${result.stdout.split("\n").length - 50} more lines)${RESET}`);
    }
  }
  if (result.stderr) {
    for (const line of result.stderr.split("\n").slice(0, 10)) {
      termOutput.push(`${RED}${line}${RESET}`);
    }
  }
  if (result.exitCode !== 0) {
    termOutput.push(`${RED}exit ${result.exitCode}${RESET}`);
  }
  termOutput.push(`${DIM}──────────────────────────${RESET}\r\n`);
  ptyManager.writeOutput(context.convId, "\r\n" + termOutput.join("\r\n"));

  return parts.join("\n");
});
```

- [ ] **Step 2: Add import to tools/index.ts**

In `server/src/tools/index.ts`, add after the `import "./sshDisconnect.js";` line (line 40):

```typescript
import "./sshScript.js";
```

- [ ] **Step 3: Verify types compile**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | grep -E "sshScript|tools/index" | head -5`

Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add server/src/tools/sshScript.ts server/src/tools/index.ts
git commit -m "feat(ssh_script): implement tool handler with terminal output"
```

---

### Task 4: Update task pattern and CLAUDE.md

**Files:**
- Modify: `server/data/task-patterns.json` (update `ssh-operations` prompt)
- Modify: `CLAUDE.md` (update SSH tool group row)

- [ ] **Step 1: Update the SSH Operations Guide task pattern**

In `server/data/task-patterns.json`, find the entry with `"id": "ssh-operations"` and replace its `prompt` value. The new prompt:

```
## SSH Operations Guide

1. **Check existing connections**: Call `ssh_list_connections` first to avoid duplicates.
2. **Connect**: Call `ssh_connect` with host, username, and auth method. Extract the `connection_id` from the result — you MUST use this exact ID for all subsequent calls.
3. **Multi-command scripts**: For multi-step operations (audits, diagnostics, setup), write a bash script and use `ssh_script` instead of chaining `ssh_run` calls. This requires only one approval for the entire script. Set `stop_on_error=false` for audits where some commands may fail.
4. **Single commands**: Use `ssh_run` with the `connection_id` for one-off ad-hoc commands.
5. **File operations**: Use `ssh_read_file` / `ssh_write_file` with the `connection_id`.
6. **Disconnect**: Call `ssh_disconnect` when done.

WARNING: Never run interactive commands (top, tail -f, watch, vim) — they will timeout.
WARNING: The connection_id must be extracted from ssh_connect output. Never fabricate one.
```

- [ ] **Step 2: Update CLAUDE.md SSH tool group**

In `CLAUDE.md`, find the SSH row in the tool groups table (line 124) and add `ssh_script`:

```
| SSH | \bssh\b, \bscp\b, remote host/server, deploy to/on... | `ssh_connect`, `ssh_run`, `ssh_script`, `ssh_read_file`, `ssh_write_file`, `ssh_tunnel`, `ssh_list_connections`, `ssh_disconnect` |
```

- [ ] **Step 3: Verify task-patterns.json is valid JSON**

Run: `python3 -c "import json; json.load(open('server/data/task-patterns.json')); print('OK')"`

Expected: `OK`

- [ ] **Step 4: Commit**

```bash
git add server/data/task-patterns.json CLAUDE.md
git commit -m "docs(ssh_script): update SSH task pattern and CLAUDE.md"
```

---

### Task 5: Add `ssh_script` to SSH tool trigger group in toolRouter

**Files:**
- Modify: `server/src/services/toolRouter.ts` (add to SSH trigger group)

The SSH keyword trigger group in `toolRouter.ts` must include the new `ssh_script` tool so it gets loaded when SSH-related keywords are detected. Without this, the model won't see `ssh_script` in its `<tools>` block.

- [ ] **Step 1: Find the SSH trigger entry in toolRouter.ts**

The SSH trigger group references `SSH_TOOLS` from `toolDefinitions.ts`. Since `ssh_script` was already added to `SSH_TOOLS` in Task 2, it will be included automatically via the spread in the trigger definition. Verify this by checking the import chain.

Run: `cd /home/ishevchenko/bonobo-terminal && grep -n "SSH_TOOLS" server/src/services/toolRouter.ts`

If `SSH_TOOLS` is referenced directly (e.g., `tools: SSH_TOOLS`), then `ssh_script` is already picked up. If individual tools are listed, add `ssh_script` manually.

- [ ] **Step 2: Verify ssh_script appears in tool selection**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/services/commandRisk.test.ts`

Expected: All tests pass (confirms risk tier is registered).

- [ ] **Step 3: Commit (if changes were needed)**

```bash
git add server/src/services/toolRouter.ts
git commit -m "feat(ssh_script): ensure tool is in SSH trigger group"
```

---

### Task 6: Final verification

**Files:** None (verification only)

- [ ] **Step 1: Run all commandRisk tests**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/services/commandRisk.test.ts`

Expected: All tests pass (74 existing + 3 new = 77).

- [ ] **Step 2: Run full server typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | grep -c "error TS"` and verify the count hasn't increased from the pre-existing baseline.

- [ ] **Step 3: Verify task-patterns.json is valid**

Run: `python3 -c "import json; json.load(open('server/data/task-patterns.json')); print('OK')"`

Expected: `OK`

- [ ] **Step 4: Quick smoke test (manual)**

Start the dev server (`bun run dev`), connect to an SSH host, and confirm:
1. `ssh_script` appears in the tool list when SSH keywords are in the message
2. The approval card shows the full script content
3. A simple script runs and returns output
4. `stop_on_error=true` stops on first failing command
5. Terminal panel shows the script preview and output
