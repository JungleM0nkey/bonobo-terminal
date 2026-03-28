# Dynamic Tool Architecture — Implementation Plan

**Date**: 2026-03-27
**Spec**: `docs/superpowers/specs/2026-03-27-dynamic-tool-architecture-design.md`
**Estimated steps**: 20 (across 2 workstreams + testing)

## Overview

Two parallel workstreams plus a shared testing phase:

- **WS1**: `run_code` sandbox (Steps 1-10)
- **WS2**: Meta-tool layer for remote models (Steps 11-18)
- **WS3**: Testing (Steps 19-20)

WS1 and WS2 share only `toolDefinitions.ts` and `commandRisk.ts`. They can be built in parallel after those shared files are updated. The plan lists them sequentially for readability but marks parallelizable steps.

## Prototype First (Step 0)

**Before any integration work**, validate the bwrap mount model with a standalone script:

1. Build bwrap args for a Python script that tries to `cat /workspace/.env`
2. Spawn bwrap, verify `.env` is masked (empty or unreadable via `--ro-bind /dev/null`)
3. Verify Python can `import json, os, csv` (confirms system library mounts are sufficient)
4. Verify Bun can execute TS inside the sandbox (confirms `~/.bun` mount works)
5. Measure sensitive-file glob scan latency on the project tree

This validates the security model and mount completeness. If the glob scan is too slow (>50ms), switch to a hardcoded list of well-known paths.

**Riskiest piece**: bwrap mount ordering — sensitive file masks must come AFTER the CWD bind. bwrap processes mounts sequentially; later mounts overlay earlier ones.

---

## Workstream 1: `run_code` Sandbox

### Step 1: `server/src/config/sandboxPolicy.ts` (NEW)

Pure configuration module. Zero side effects on import.

**Exports**:
- `probeBwrap(): Promise<boolean>` — run `bwrap --ro-bind /usr /usr -- /bin/true`, cache result
- `isSandboxAvailable(): boolean` — cached probe result
- `resolveInterpreters(): Record<Language, string | null>` — `which python3/bash/bun/node`, cached
- `getAvailableLanguages(): Language[]` — languages with resolved interpreters
- `buildBwrapArgs(opts): string[]` — core arg builder, handles:
  - System mounts (`/usr`, `/lib`, `/lib64` if exists, `/proc`, `/dev`, `/bin` symlink)
  - Bun mount (dirname of resolved bun path)
  - Script mount at `/sandbox/script.<ext>`
  - Output mount (`--bind scratchDir /output`)
  - Input mounts (`--ro-bind <host> /input/<basename>` per validated input)
  - CWD fallback (`--ro-bind cwd /workspace` when no inputs)
  - Sensitive file masks (AFTER CWD bind — ordering is critical)
  - Isolation flags (`--die-with-parent`, `--new-session`, `--cap-drop ALL`)
  - Interpreter + script as final args
- `validateInputPaths(inputs, allowedRoots): { valid, invalid }` — `realpath()` resolve, check within CWD/tmp/Downloads
- `SENSITIVE_PATTERNS: string[]` — globs for `.env*`, `.auth-token`, `*secret*`, `credentials*`
- `buildSystemdRunPrefix(memoryMb): string[]` — systemd-run wrapper when available

**Dependencies**: None. Follows `networkRegistry.ts` pattern (pure config + cached probes).

### Step 2: `server/src/config/toolDefinitions.ts` (MODIFY)

Add `RUN_CODE_TOOLS` export:
```
{ name: "run_code", riskTier: "execute", parameters: { code, language, inputs, timeout_s, max_output } }
```

Add `META_TOOLS` export (for WS2):
```
{ name: "find_tool", riskTier: "read", parameters: { query } }
{ name: "call_tool", riskTier: "execute", parameters: { tool_name, args } }
```

**Dependencies**: None. Pure data.

### Step 3: `server/src/services/commandRisk.ts` (MODIFY)

Add to `RISK_TIERS` record:
```
find_tool: "read",
call_tool: "execute",
run_code: "execute",
```

Add `call_tool` delegation branch in `getRiskTier()` (before the `cmdArg` block):
- If `toolName === "call_tool"` and `args?.tool_name`:
  - Recursion guard: `if (innerTool === "call_tool") return "execute"`
  - Otherwise: `return getRiskTier(innerTool, innerArgs)`

**Dependencies**: None.

### Step 4: `server/src/tools/runCode.ts` (NEW)

Main sandbox executor. Registers `run_code` via `registerTool()`.

**Handler logic** (follows `generateVideo.ts` pattern):

1. **Validate**: `isSandboxAvailable()`, language has interpreter, code non-empty, clamp limits
2. **Input validation**: `validateInputPaths()` if inputs provided
3. **Concurrency gate**: module-level counter (max 3), FIFO queue (max depth 2, 30s timeout)
4. **Tmpdir setup**: `/tmp/bonobo-sandbox-<ts>-<rand>/`, write script, create scratchDir
5. **Output cleanup**: sweep `.bonobo-sandbox-output/` for dirs >24h, cap at 1GB
6. **Build bwrap args**: `buildBwrapArgs()`, optionally wrap with `buildSystemdRunPrefix()`
7. **Spawn**: `Bun.spawn(bwrapCmd, { stdout: "pipe", stderr: "pipe" })`
8. **Health heartbeat**: `setInterval(() => markChunkReceived(), 10_000)` — cleared in `finally`
9. **Timeout**: `setTimeout(() => proc.kill(), timeout_s * 1000)`
10. **Capture**: read stdout/stderr with truncation limits
11. **Collect outputs**: move files from scratchDir to `.bonobo-sandbox-output/<ts>/`
12. **Cleanup**: remove tmpdir (not output dir)
13. **Return**: `{ stdout, stderr, exit_code, output_files, duration_ms }`

**Orphan tracking**: module-level `Set<number>` of active PIDs, `process.on('exit')` kills all.

**Dependencies**: Step 1 (sandboxPolicy), Step 2 (tool definition), Step 3 (risk tier).

### Step 5: `server/src/tools/index.ts` (MODIFY)

Add `import "./runCode.js";`

**Dependencies**: Step 4.

### Step 6: `server/src/services/toolRouter.ts` (MODIFY — WS1 part)

- Import `RUN_CODE_TOOLS` from toolDefinitions
- Add `...RUN_CODE_TOOLS` to `ALWAYS_ON_TOOLS` (run_code available on every request)
- Re-export `RUN_CODE_TOOLS`

**Dependencies**: Step 2.

### Step 7: `server/src/services/chatOrchestrator.ts` (MODIFY)

Add `"run_code"` to `DISCOVERY_TOOLS` set (higher 16K char limit for script output).

### Step 8: `server/src/services/systemPrompt.ts` (MODIFY)

Add to `TOOL_GUIDELINES`:
```
- run_code for multi-step data processing, file transformations, or calculations.
  Inputs at /input/, write results to /output/. Prefer over chaining 3+ exec_command calls.
```

### Step 9: `server/src/tools/discoverTools.ts` (MODIFY)

- Import `RUN_CODE_TOOLS` (and `META_TOOLS` for WS2)
- Add to `builtIn` array and `groupMap` with labels "Sandbox" and "Meta-Tools"

### Step 10: Verify WS1

- Run `bun test` on new test files
- Manual test: start dev server, ask the model to "write a python script that counts files in the current directory"
- Verify approval dialog shows code preview
- Verify script output appears in chat

---

## Workstream 2: Meta-Tool Layer

### Step 11: `server/src/tools/findTool.ts` (NEW)

Registers `find_tool` via `registerTool()`.

**Three-tier scoring algorithm**:
1. Name substring match: score +3
2. Description substring match: score +2
3. Trigger group match: score +1 (query tested against TOOL_TRIGGERS regexes, all tools in matching groups scored)

Additive, case-insensitive, return top 5 with full parameter schemas inline. No-match returns category listing for guidance. Searches built-in tools only (not MCP).

**Requires**: Export `TOOL_TRIGGERS` from `toolRouter.ts` (currently module-private).

**Dependencies**: Step 2 (META_TOOLS definition), Step 6 (TOOL_TRIGGERS export).

### Step 12: `server/src/services/toolExecutor.ts` (MODIFY)

Add `skipApproval?: boolean` to executeTool options:

```typescript
// In options type:
skipApproval?: boolean

// In approval gate (1 line change):
if (!options?.skipApproval && needsApproval(toolCall.name, toolCall.arguments)) {
```

3-line change total. Only used by `call_tool`.

**Dependencies**: None.

### Step 13: `server/src/tools/callTool.ts` (NEW)

Registers `call_tool` via `registerTool()`.

**Handler logic**:
1. Validate `tool_name` is a string and exists in `getRegisteredToolNames()`
2. MCP guard: if starts with `"mcp_"`, return error with Airis guidance
3. Self-call guard: if `tool_name === "call_tool"`, return error
4. Missing required args: check against tool definition schema, return schema for self-correction
5. Unknown tool: Levenshtein distance on registered names, suggest top 3
6. Dispatch: construct inner ToolCall, call `executeTool(convId, innerToolCall, undefined, { skipApproval: true })`
7. Return inner result content

**Levenshtein**: 15-line inline function, no external dependency.

**Dependencies**: Step 2, Step 3, Step 12 (skipApproval).

### Step 14: `server/src/services/toolRouter.ts` (MODIFY — WS2 part)

- Export `TOOL_TRIGGERS` (add `export` to line 57 declaration)
- Import and re-export `META_TOOLS` from toolDefinitions
- Add `META_TOOL_SURFACE` constant: `[...ALWAYS_ON_TOOLS, ...META_TOOLS]`
- Add `selectToolsForRemote(): ToolSelectionMeta`:
  - Returns `META_TOOL_SURFACE` + Airis meta-tools from `getMcpTools("")`
  - Fixed set regardless of message content
  - `triggersFired: ["meta-tool-surface"]` for telemetry
  - Respects `MAX_TOOLS = 16` cap

**Dependencies**: Step 2, Step 6 (ALWAYS_ON_TOOLS now includes RUN_CODE_TOOLS).

### Step 15: `server/src/services/orchestrationPrep.ts` (MODIFY)

Reorder: move preset resolution BEFORE tool selection.

**Current order** (lines ~256-294):
1. Tool selection → 2. Preset resolution

**New order**:
1. Preset resolution → 2. Branch tool selection:
   - `preset?.remote` → `selectToolsForRemote()`
   - else → `selectToolsWithMeta(message)`

Import `selectToolsForRemote` from toolRouter. The readiness gate stays between preset resolution and the rest — no dependency conflict.

**Dependencies**: Step 14 (selectToolsForRemote exists).

### Step 16: `server/src/services/chatOrchestrator.ts` (MODIFY — WS2 part)

Add `"find_tool"` to `DISCOVERY_TOOLS` set (already adding `"run_code"` in Step 7 — combine changes).

### Step 17: `server/src/tools/index.ts` (MODIFY — WS2 part)

Add `import "./findTool.js";` and `import "./callTool.js";`

**Dependencies**: Steps 11, 13.

### Step 18: Verify WS2

- Run `bun test` on new and modified test files
- Manual test with remote preset: verify model sees only 13 core + meta tools
- Test: ask "what tools can search code?" → model calls `find_tool` → gets schemas → calls `call_tool("search_code", ...)`
- Verify `call_tool` approval dialog shows inner tool name and correct risk tier
- Verify `find_tool` is auto-approved (read tier)

---

## Workstream 3: Testing

### Step 19: Unit Tests

| Test file | # Cases | bwrap needed |
|---|---|---|
| `server/src/config/sandboxPolicy.test.ts` | 42 | No |
| `server/src/tools/runCode.test.ts` (unit portion) | 39 | No |
| `server/src/tools/findTool.test.ts` | 15 | No |
| `server/src/tools/callTool.test.ts` | 13 | No |
| `server/src/services/commandRisk.test.ts` (additions) | 18 | No |
| `server/src/services/toolRouter.test.ts` (additions) | 11 | No |
| **Total unit** | **138** | |

**Shared utility**: `server/src/test-utils/sandboxHelpers.ts`
- `hasBwrap: boolean` — probe via `Bun.spawnSync(["which", "bwrap"])`
- `hasPython: boolean` — probe for integration test guards
- `createTempDir()` / `cleanupTempDir()` — temp dir lifecycle

### Step 20: Integration Tests

| Test | bwrap needed | What it validates |
|---|---|---|
| Bash echo in sandbox | Yes | Real bwrap, stdout capture, exit code |
| /home not accessible | Yes | Filesystem isolation |
| /input/ mount read | Yes | Input file binding |
| /output/ mount write | Yes | Output file collection + persistence |
| Timeout kills process | Yes | `sleep 999` killed within timeout+1s |
| CWD at /workspace/ | Yes | Fallback mount, read-only verified |
| Sensitive files masked | Yes | `.env` unreadable inside sandbox |
| Symlink escape rejected | Yes | Validation blocks symlink to /etc |
| Python script I/O | Yes | End-to-end Python with /input/ + /output/ |
| JS (Bun) script runs | Yes | Bun runtime inside sandbox |
| Meta-tool round-trip | No | find_tool → call_tool → inner tool |
| **Total integration** | | **11** |

All bwrap-dependent tests guarded by `describe.skipIf(!hasBwrap)`.

---

## Implementation Order Summary

```
         Step 0: Prototype bwrap mounts (standalone script)
              │
    ┌─────────┴─────────┐
    │                    │
Step 1: sandboxPolicy  Step 2: toolDefinitions (shared)
    │                    │
    │              Step 3: commandRisk (shared)
    │                    │
    │         ┌──────────┼──────────┐
    │         │                     │
Step 4: runCode.ts          Step 11: findTool.ts
    │         │             Step 12: executeTool skipApproval
Step 5: index.ts            Step 13: callTool.ts
Step 6: toolRouter (WS1)   Step 14: toolRouter (WS2)
Step 7: chatOrchestrator    Step 15: orchestrationPrep
Step 8: systemPrompt        Step 16: chatOrchestrator (WS2)
Step 9: discoverTools       Step 17: index.ts (WS2)
Step 10: Verify WS1         Step 18: Verify WS2
    │                            │
    └──────────┬─────────────────┘
               │
         Steps 19-20: Testing
```

Steps 1-10 and 11-18 are parallelizable after Steps 2-3 complete.

---

## Critical Invariants

1. **bwrap mount ordering**: sensitive file masks (`--ro-bind /dev/null`) MUST come AFTER the CWD bind — bwrap processes sequentially, later mounts overlay earlier
2. **RISK_TIERS entry for call_tool**: without it, `needsApproval()` short-circuits at `if (!(toolName in RISK_TIERS)) return false` and call_tool executes with NO approval
3. **call_tool recursion guard**: `call_tool(call_tool(...))` MUST return "execute" immediately, not recurse
4. **Health heartbeat during sandbox**: without `markChunkReceived()` on 10s interval, sandboxes >30s trigger false "inference stuck" restart
5. **Tool selection after preset resolution**: `orchestrationPrep.ts` must know `preset?.remote` before choosing tool selection strategy
6. **skipApproval only from call_tool**: the option is intentionally narrow — document in comment
