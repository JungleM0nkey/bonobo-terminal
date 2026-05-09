# Dynamic Tool Architecture — Design Spec

**Date**: 2026-03-27
**Status**: Draft
**Approach**: B — Full Stack (run_code sandbox + meta-tool layer)

## Problem Statement

Bonobo Terminal's tool system injects 10-16 tool schemas per request, consuming 1,600-3,200 tokens of context budget. This overhead is constant regardless of whether the tools are used, compounding across multi-round tool sessions. Additionally, complex tasks that require data processing or multi-step logic force the agent into sequential tool call chains (3-6 rounds), each burning a full LLM inference cycle.

Cloudflare's Dynamic Workers demonstrated that collapsing tool surfaces behind meta-tools and enabling code execution can reduce tool definition overhead by 70-80% while cutting multi-step tasks from N rounds to 1.

## Goals

1. **Reduce token overhead** on tool definitions for remote models — constant ~2,068 token surface regardless of query complexity, saving 35-41% on multi-group queries vs current keyword-triggered approach
2. **Add sandboxed code execution** so the agent can write scripts instead of chaining tool calls
3. **Tier-aware architecture** — local 9B models keep keyword routing (works best for small models), remote models get meta-tool discovery (maximizes 128K+ context efficiency)
4. **Maintain separation** between built-in tool meta-tools and Airis MCP meta-tools

## Non-Goals

- Replacing Airis MCP gateway (it stays as-is for MCP tool discovery)
- Adding code execution helper libraries (Approach C, deferred to future)
- Changing the local model tool routing (keyword-based, proven reliable for 9B)

## Architecture Overview

Two parallel workstreams that integrate at the orchestrator level:

```
                    ┌─────────────────────────────────────┐
                    │         chatOrchestrator.ts          │
                    │                                       │
                    │  preset.remote?                       │
                    │    YES → META_TOOL_SURFACE            │
                    │      (core + find/call/run_code       │
                    │       + Airis meta-tools)             │
                    │    NO  → selectTools(message)         │
                    │      (keyword routing + run_code      │
                    │       added to CORE)                  │
                    └──────────┬────────────────────────────┘
                               │
            ┌──────────────────┼──────────────────┐
            │                  │                  │
     ┌──────▼──────┐   ┌──────▼──────┐   ┌──────▼──────┐
     │  find_tool   │   │  call_tool   │   │  run_code   │
     │  (discovery) │   │ (delegation) │   │  (sandbox)  │
     │              │   │              │   │              │
     │ Search all   │   │ Validate +   │   │ bwrap spawn │
     │ tool groups  │   │ dispatch to  │   │ Python/Bash │
     │ Return names │   │ inner tool   │   │ JS/TS       │
     │ + schemas    │   │ Inherit risk │   │ I/O capture │
     └──────────────┘   └──────────────┘   └──────────────┘
```

## Workstream 1: `run_code` Tool & Sandbox

### Tool Definition

```typescript
{
  name: "run_code",
  description: "Execute a script in a sandboxed environment. Supports python, bash, javascript, typescript.",
  parameters: {
    type: "object",
    properties: {
      code: { type: "string", description: "Script source code" },
      language: { type: "string", enum: ["python", "bash", "javascript", "typescript"] },
      inputs: { type: "array", items: { type: "string" }, description: "Host paths to mount read-only into /input/" },
      timeout_s: { type: "integer", description: "Wall-clock timeout. Default: 60, max: 300" },
      max_output: { type: "integer", description: "Max stdout chars. Default: 20000" },
    },
    required: ["code", "language"],
  },
  riskTier: "execute",
}
```

### Sandbox Implementation (bubblewrap)

bubblewrap (bwrap) provides namespace-based Linux sandboxing with ~4ms overhead. Already installed on the host system (v0.11.0). Used in production by Flatpak and Claude Code.

**Execution flow:**

1. Write code to `tmpdir/script.{py,sh,js,ts}`
2. Validate `inputs[]` paths — must exist, `realpath()` resolve must be within allowed directories (CWD tree, `/tmp`, `~/Downloads`)
3. Build bwrap command with sandbox policy
4. `Bun.spawn()` with wall-clock timeout
5. Capture stdout + stderr (truncate at limits)
6. Collect files written to `/output/` — move them to a persistent location (`$CWD/.bonobo-sandbox-output/<timestamp>/`) so the agent can reference them with `read_file` in subsequent rounds
7. Cleanup tmpdir (script file and mount scaffolding only; output files already moved)

**bwrap arguments:**

```bash
bwrap \
  --ro-bind /usr /usr \
  --ro-bind /lib /lib \
  --ro-bind /lib64 /lib64 \
  --symlink usr/bin /bin \
  --ro-bind ~/.bun ~/.bun \
  --proc /proc \
  --dev /dev \
  --tmpfs /tmp \
  --bind <scratchDir> /output \
  --ro-bind <input1> /input/<basename1> \
  --ro-bind <tmpdir>/script.py /sandbox/script.py \
  --chdir /sandbox \
  --die-with-parent \
  --new-session \
  --cap-drop ALL \
  -- <interpreter> /sandbox/script.py
```

**Interpreter mapping** (resolved at startup via `which`, not hardcoded):

| Language | Default path | Fallback |
|---|---|---|
| `python` | `which python3` | `which python` |
| `bash` | `which bash` | always available on Linux |
| `javascript` | `which bun` | `which node` |
| `typescript` | `which bun` | disabled if bun not found |

Missing interpreter disables only that language, not the entire `run_code` tool. Resolved paths are cached in `sandboxPolicy.ts` at startup.

### Filesystem layout inside sandbox

```
/sandbox/script.{py,sh,js,ts}   # the code (read-only)
/input/<basename>                # mounted inputs (read-only)
/output/                         # writable scratch, files returned to host
/tmp/                            # writable tmpfs
/workspace/                      # CWD fallback (read-only, only when no inputs)
/usr/, /lib/, /bin/              # system binaries (read-only)
```

**CWD fallback**: When the agent omits `inputs`, the current working directory is mounted read-only at `/workspace/` and set as the working directory. This covers "process these project files" without requiring path enumeration.

**CWD security**: The CWD mount exposes all project files read-only, which may include sensitive files (`.env`, `server/.auth-token`, SSH keys). Since the sandbox has network access and stdout is returned to the LLM, a malicious script could exfiltrate secrets. Mitigation: mask known sensitive paths with `--ro-bind /dev/null` overlays:

```bash
# In sandboxPolicy.ts, when CWD is mounted:
--ro-bind /dev/null /workspace/.env
--ro-bind /dev/null /workspace/server/.auth-token
--ro-bind /dev/null /workspace/.env.local
```

The `sandboxPolicy.ts` module maintains a `SENSITIVE_PATTERNS` list (globs: `**/.env*`, `**/.auth-token`, `**/*secret*`, `**/credentials*`) and masks matching files in the CWD bind. This is defense-in-depth — the primary gate is the user approval dialog showing the code before execution.

**Network**: Always allowed (no `--unshare-net`). The agent runs in a trusted personal assistant context where the user approves each execution.

### Process lifecycle & health monitor

**Health monitor heartbeat**: The sandbox executor must call `llamaManager.markChunkReceived()` on a 10s interval during execution, following the existing pattern used for tool approval waits. Without this, any sandbox execution exceeding 30s triggers the health monitor's "inference stuck" detection and restarts llama-server mid-conversation. Clear the interval in a `finally` block.

**Orphan cleanup**: Register a `process.on('exit')` handler in `runCode.ts` that kills any running sandbox PIDs. On server startup, sweep for orphaned `systemd-run` scopes matching `bonobo-sandbox-*` and clean them up.

**Output directory cleanup**: Sandbox output directories (`$CWD/.bonobo-sandbox-output/<timestamp>/`) grow without bound. Clean up directories older than 24 hours on each `run_code` invocation (before spawning the new sandbox). Cap total output directory size at 1GB with oldest-first eviction.

### Deployment constraints

`run_code` requires Linux with unprivileged user namespaces enabled (`kernel.unprivileged_userns_clone=1`). This is the default on Ubuntu 24.04+ and NixOS.

**Not supported**:
- Docker containers (unless `--privileged` or `--security-opt seccomp=unconfined` + `SYS_ADMIN`)
- WSL2 without user namespace support enabled
- macOS (no bwrap; future: consider `sandbox-exec` fallback)

When bwrap is unavailable, `run_code` is disabled but all other tools function normally.

### Resource limits

| Limit | Default | Max | Enforcement |
|---|---|---|---|
| Wall-clock timeout | 60s | 300s | `Bun.spawn` kill signal |
| Stdout capture | 20,000 chars | 100,000 chars | Truncation + `[truncated]` suffix |
| Stderr capture | 5,000 chars | 5,000 chars | Always capped |
| Memory | 256 MB | 512 MB | `systemd-run --scope -p MemoryMax=` (best-effort, see note below) |
| Concurrent sandboxes | 3 | 3 | Counter in `runCode.ts`, FIFO queue (max depth 2) with 30s timeout. Error on queue full: "sandbox queue full, try again later" |

### Return format

```typescript
{
  stdout: string,           // truncated at max_output
  stderr: string,           // always capped at 5K
  exit_code: number,        // -1 for timeout kill
  output_files: Array<{     // files moved to .bonobo-sandbox-output/<ts>/
    path: string,           // absolute host path (readable via read_file)
    size_bytes: number,
  }>,
  duration_ms: number,
}
```

## Workstream 2: Meta-Tool Layer for Remote Models

### Activation

Controlled by `preset.remote === true` in `toolRouter.ts`. Local presets are unaffected.

### `find_tool` — Tool Discovery

```typescript
{
  name: "find_tool",
  description: "Search available built-in tools by name or capability. Returns matching tool names, descriptions, and parameter schemas.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "What you need to do (e.g. 'search code', 'SSH into server', 'generate video')" },
    },
    required: ["query"],
  },
  riskTier: "read",
}
```

**Search strategy** (three-tier scoring, return top 5 by score):

1. **Name substring match** (score: 3) — `query` appears in tool name (e.g., "ssh" matches `ssh_connect`, `ssh_run`)
2. **Description substring match** (score: 2) — `query` appears in tool description
3. **Trigger group match** (score: 1) — `query` matches any `TOOL_TRIGGERS` regex pattern; all tools in that group are included (e.g., "deploy" triggers the SSH group via `/ssh|remote|server|connect|tunnel|deploy|infrastructure/i`)

Tools can score on multiple tiers (additive). Sort by total score descending, return top 5 with full parameter schemas inline (eliminates the need for a separate "get schema" round). Case-insensitive matching throughout.

**Scope**: `find_tool` searches built-in tools only. MCP tools remain discoverable via Airis meta-tools (`mcp_airis_airis_find`). This maintains the stated goal of separation between built-in and MCP meta-tool surfaces.

**Response format:**

```
Found 2 matching tools:

1. ssh_connect — Connect to remote host via SSH.
   Parameters: { host: string (required), user: string, port: integer, password: string, key_path: string, use_agent: boolean }

2. ssh_run — Run command on remote SSH host.
   Parameters: { connection_id: string (required), command: string (required), timeout_ms: integer }
```

### `call_tool` — Tool Delegation

```typescript
{
  name: "call_tool",
  description: "Execute a built-in tool by name. Use find_tool first to discover available tools and their parameters.",
  parameters: {
    type: "object",
    properties: {
      tool_name: { type: "string", description: "Exact tool name from find_tool results" },
      args: { type: "object", description: "Tool arguments matching the parameter schema" },
    },
    required: ["tool_name", "args"],
  },
  riskTier: "execute",
}
```

**Risk tier delegation**: `call_tool`'s effective risk tier is determined by the inner tool. All three new tools must be added to the `RISK_TIERS` record in `commandRisk.ts` (the map at line 8) — not just as `riskTier` on the tool definition:

```typescript
// In RISK_TIERS record:
find_tool: "read",
call_tool: "execute",
run_code: "execute",

// In getRiskTier() — delegation for call_tool (max 1 level, no recursion):
if (toolName === "call_tool" && args?.tool_name) {
  const innerTool = String(args.tool_name);
  if (innerTool === "call_tool") return "execute"; // prevent infinite recursion
  const innerArgs = (args.args as Record<string, unknown>) ?? {};
  return getRiskTier(innerTool, innerArgs);
}
```

Without the `RISK_TIERS` entry, `needsApproval()` short-circuits at `if (!(toolName in RISK_TIERS)) return false` before `getRiskTier()` is ever called — the recursive delegation would never fire.

The approval dialog renders the inner tool name: "call_tool -> ssh_connect (execute)".

**Dispatch path**: `call_tool`'s handler routes through `executeTool()` for the inner call, passing a `skipApproval: true` option. This preserves all side effects that `executeTool()` provides: session recording (`session.recordAction`), WebSocket notifications (`sendToolResult`), terminal previews for shell commands, and ocli profile tracking. The approval for the outer `call_tool` (with the delegated risk tier) serves as the single approval gate. The `skipApproval` option is a 3-line guard in `executeTool()`:

```typescript
if (!options?.skipApproval && needsApproval(toolCall.name, toolCall.arguments)) {
  // existing approval flow
}
```

The handler must validate that `tool_name` maps to a registered built-in handler (not MCP tools — those use Airis).

**Error handling:**
- Unknown tool name: Levenshtein distance on tool names, suggest top 3 closest matches
- Missing required args: return the tool's parameter schema for self-correction
- Inner tool failure: pass through unchanged
- MCP tool name passed: return error "Use mcp_airis_airis_exec for MCP tools. call_tool handles built-in tools only."

### Remote model tool surface

When `preset.remote === true`, the model sees 17 tools:

```
Always-on (10): exec_command, read_terminal, read_file, write_file,
                get_working_directory, web_scrape, web_search, batch_commands,
                save_memory, search_memory
Meta-tools (3): find_tool, call_tool, run_code
Airis MCP (4):  mcp_airis_airis_find, mcp_airis_airis_exec,
                mcp_airis_airis_schema, mcp_airis_airis_commands
```

17 tools total, but the MAX_TOOLS cap (16) applies. Since Airis tools are injected last, `mcp_airis_airis_commands` may be trimmed. This is acceptable — the 3 primary Airis meta-tools cover all use cases.

The 25+ specialized built-in tools (SSH, code search, video, diagram, etc.) are discoverable via `find_tool` but cost zero tokens until needed.

**Note on `discover_tools`**: The existing `discover_tools` tool (in `WEB_TOOLS` group) overlaps with `find_tool`. For remote models, `discover_tools` is not in the meta-tool surface — `find_tool` replaces it. For local models, `discover_tools` remains available via keyword trigger as before. `find_tool`'s implementation delegates to the same tool registry that `discover_tools` reads, but returns schemas inline rather than just names/descriptions.

### Token savings

| Scenario | Current | With meta-tools | Savings |
|---|---|---|---|
| Simple query (core only) | 1,618 tok | 2,068 tok (+meta defs) | -450 tok (slight increase) |
| Code search query | 2,393 tok | 2,068 tok | 325 tok (14%) |
| SSH + code search | 3,493 tok | 2,068 tok | 1,425 tok (41%) |
| Complex multi-group | 3,200 tok | 2,068 tok | 1,132 tok (35%) |
| 6-round tool session | ~19,200 tok | ~12,408 tok | ~6,792 tok (35%) |

The meta-tool surface is **constant** regardless of query complexity. Savings increase with query complexity and conversation length.

## Integration Points

### Modified files

| File | Change |
|---|---|
| `server/src/services/toolRouter.ts` | New `META_TOOL_SURFACE` constant. New `selectToolsForRemote()` function that returns the fixed meta-tool surface. Existing `selectToolsWithMeta()` unchanged (used by local presets). |
| `server/src/services/orchestrationPrep.ts` | Tool selection must move AFTER preset resolution (currently at line 256, before `resolveRemoteConfig` at line 294). Branch: `if (preset.remote) selectToolsForRemote()` else `selectToolsWithMeta(message)`. |
| `server/src/services/chatOrchestrator.ts` | Add `find_tool` to `DISCOVERY_TOOLS` set (higher 16K char limit for tool results that contain schemas). |
| `server/src/services/commandRisk.ts` | Add `find_tool: "read"`, `call_tool: "execute"`, `run_code: "execute"`. Recursive tier resolution for `call_tool`. |
| `server/src/config/toolDefinitions.ts` | Add `RUN_CODE_TOOLS`, `META_TOOLS` exports |
| `server/src/tools/discoverTools.ts` | Include new tools in catalog |
| `server/src/tools/index.ts` | Import new tool modules |
| `server/src/services/systemPrompt.ts` | Add `run_code` usage guidance to TOOL_GUIDELINES |

### New files

| File | Purpose |
|---|---|
| `server/src/tools/runCode.ts` | Sandbox executor — bwrap spawn, I/O capture, cleanup |
| `server/src/tools/findTool.ts` | Tool discovery — search across all tool groups |
| `server/src/tools/callTool.ts` | Tool delegation — validate + dispatch to inner tool |
| `server/src/config/sandboxPolicy.ts` | bwrap argument builder, interpreter mapping, input path validation |

## Error Handling

### Sandbox failures

| Failure | Handling |
|---|---|
| bwrap not installed or not functional | Startup capability probe in `sandboxPolicy.ts`: execute `bwrap --ro-bind /usr /usr -- /bin/true` and verify exit 0. Also probe `systemd-run`. If bwrap binary missing OR namespace creation fails (Docker, hardened kernel, WSL2), `run_code` returns "sandbox unavailable: bubblewrap cannot create namespaces — check kernel.unprivileged_userns_clone=1 or container security policy". `systemd-run` absence disables memory limits only. Use `which python3`, `which bash`, `which bun` to resolve interpreter paths — missing interpreter disables only that language, not the entire tool. |
| Script timeout | Kill via signal. Return `{ exit_code: -1, stderr: "Script killed: exceeded Xs timeout" }` |
| Script crash | Normal path — return stdout + stderr + exit_code for LLM self-correction |
| Invalid input path | Reject before spawning. List invalid paths in error. |
| Symlink to sensitive file | `realpath()` resolve, reject if outside allowed directories |
| Output exceeds limit | Truncate + `[truncated at N chars]` suffix |
| Scratch dir huge files | Return paths + sizes only, not content |

### Meta-tool failures

| Failure | Handling |
|---|---|
| `find_tool`: no matches | Return available categories for guidance |
| `call_tool`: unknown tool | Fuzzy-match top 3 suggestions |
| `call_tool`: missing args | Return parameter schema for self-correction |
| `call_tool`: inner tool fails | Pass through inner tool's error unchanged |

## Testing Strategy

### Unit tests

| Test file | Coverage |
|---|---|
| `sandboxPolicy.test.ts` | bwrap arg builder per language, input path validation (rejects symlinks outside allowed dirs), interpreter mapping, limit clamping |
| `runCode.test.ts` | Script writing, stdout/stderr capture + truncation, timeout kill, output file collection, cleanup, concurrent execution limit |
| `findTool.test.ts` | Query matching across all groups, fuzzy suggestions, empty results, schema inclusion |
| `callTool.test.ts` | Dispatch to inner tool, risk tier delegation, unknown tool fuzzy match, missing args schema return |
| `toolRouter.test.ts` | Remote preset → META_TOOL_SURFACE, local preset → keyword routing + run_code |
| `commandRisk.test.ts` | `call_tool` recursive tier, `run_code` → execute, `find_tool` → read |

### Integration tests

| Test | Validates |
|---|---|
| Sandbox e2e | Real bwrap spawn, `echo hello` in bash, verify stdout, verify /home not accessible |
| Python I/O | Script reads /input/, writes /output/, verify files on host |
| Timeout enforcement | `sleep 999` killed within timeout_s + 1s |
| CWD fallback | No inputs → CWD at /workspace/ read-only |
| Meta-tool round-trip | `find_tool("SSH")` → schema → `call_tool("ssh_connect", ...)` → dispatched correctly |
| call_tool recursion guard | `call_tool({ tool_name: "call_tool", ... })` → returns "execute" tier, no stack overflow |

### CI notes

Integration tests requiring bwrap use `describe.skipIf(!hasBwrap)` guard (same pattern as existing Qdrant/Ollama tests). CI environments need `sysctl kernel.unprivileged_userns_clone=1` or tests run skipped with a log message. Unit tests for `sandboxPolicy.ts` (arg building, path validation) and `findTool.ts`/`callTool.ts` run without bwrap.

## Future Evolution

Once the base architecture is proven, potential next steps:

1. **Helper library inside sandbox** (Approach C evolution): A `bonobo` Python/JS package pre-installed in the sandbox that wraps tool calls via HTTP bridge. Agent writes `from bonobo import tools; tools.search_code("pattern")`.
2. **Persistent sandbox sessions**: Keep a sandbox alive across multiple `run_code` calls within a conversation for stateful workflows.
3. **smolBSD for untrusted code**: If the use case expands to running third-party/untrusted scripts, swap bwrap for smolBSD microVMs for VM-level isolation.
4. **Local model meta-tools**: If smaller models improve at discovery patterns, extend meta-tool surface to local presets as an opt-in experiment.
