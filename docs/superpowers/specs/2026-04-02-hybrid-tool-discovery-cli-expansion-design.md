# Hybrid Tool Discovery & CLI Layer Expansion — Design Spec

**Date**: 2026-04-02
**Status**: Draft
**Approach**: B — Meta-Tool Migration + CLI Expansion (two independent workstreams)

---

## Problem Statement

Bonobo Terminal's tool system has two compounding constraints:

1. **Tool cap pressure.** Local models are capped at 16 tools per request. Core tools (10) + code search (4) = 14, leaving only 2 slots for web, SSH, browser, downloads, video, diagrams, system info, and updates. When a user message triggers multiple keyword groups, low-frequency tools crowd out high-value ones.

2. **External API access is manual.** The CLI tool layer (`ocli`/`mcp2cli`) enables token-efficient on-demand API access, but profile setup is manual. Network services with known OpenAPI specs (Gitea, Meilisearch, Qdrant) require explicit user action to become accessible.

## Goals

1. **Free 5+ tool cap slots** by migrating 7 low-frequency tools behind on-demand meta-tool discovery (`find_tool` → `call_tool`), with zero capability loss.
2. **Auto-provision `ocli` profiles** for reachable network services with OpenAPI specs — zero manual setup, health-gated, read-only by default.
3. **Promote `find_tool`/`call_tool`** from remote-only to always-on, enabling local models to discover and invoke any registered tool.
4. **Maintain rollback safety** — a single `Set<string>` controls which tools are discoverable; removing a name instantly restores keyword routing.

## Non-Goals

- Raising the 16-tool cap for local models (small models degrade with too many schemas).
- Dynamic tool cap based on context budget (premature optimization).
- Converting native tool handlers to CLI binaries (tools keep full in-process capabilities).
- Replacing the keyword routing system (it stays for high-frequency tools).
- Changes to MCP native integration (Crawl4AI, SearXNG stay as-is).

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                   toolRouter.ts                          │
│                                                          │
│  ALWAYS_ON_TOOLS (core + find_tool + call_tool)          │
│  + keyword-triggered tools (code search, web, SSH, ...)  │
│  - DISCOVERABLE_TOOL_NAMES (filtered out before cap)     │
│  = final tools[] injected into <tools> block             │
│                                                          │
│  Cap: 16 local / 24 remote (unchanged)                   │
└────────────────────┬────────────────────────────────────┘
                     │
        ┌────────────┼────────────────┐
        │            │                │
  ┌─────▼─────┐ ┌───▼────┐  ┌───────▼───────┐
  │ find_tool  │ │call_tool│  │ exec_command   │
  │ (always on)│ │(always) │  │ (always on)    │
  │            │ │         │  │                │
  │ Searches   │ │Dispatch │  │ ocli commands  │
  │ loaded AND │ │to any   │  │ mcp2cli --list │
  │ discoverable│ │handler  │  │ (CLI layer)    │
  │ tools      │ │         │  │                │
  └────────────┘ └─────────┘  └────────────────┘
```

Two independent workstreams:

- **Workstream 1 — Meta-Tool Migration**: Move low-frequency tools behind `find_tool`/`call_tool` discovery.
- **Workstream 2 — CLI Layer Expansion**: Auto-provision `ocli` profiles for network services.

---

## Workstream 1: Meta-Tool Migration

### Tool Tier Classification

| Tier | Tools | Injection |
|------|-------|-----------|
| **Always loaded** | `exec_command`, `read_file`, `write_file`, `batch_commands`, `get_working_directory`, `web_scrape`, `query_url`, `save_memory`, `search_memory`, `run_code`, `find_tool`, `call_tool` | Always in `<tools>` block (12 tools) |
| **Keyword routed** | `search_code`, `find_files`, `search_code_structural`, `list_symbols`, `internet_search`, `web_crawl`, `search_web_index`, `ssh_*` (7 tools), `browse_web`, `search_tool_results`, `search_knowledge`, `analyze_image`, `discover_tools`, `connect_mcp_server` | Injected when keywords match, subject to cap |
| **Discoverable** | `generate_video`, `download_youtube`, `download_deviantart`, `download_file`, `get_system_info`, `check_llama_updates`, `generate_network_diagram` | NOT in `<tools>` block. Reachable via `find_tool` → `call_tool` |

### Cap Impact

Before migration (worst case — user says "download this youtube video and check my GPU"):
- 10 core + 4 download/youtube/deviantart + 1 system info + 1 code search = 16 (cap hit, no room for web/SSH)

After migration (same message):
- 12 always-on (core + meta-tools) + 0 keyword-triggered (none of the keywords match non-discoverable groups) = 12 (4 slots free)
- Model calls `find_tool("download youtube video")` → gets `download_youtube` → calls via `call_tool`

Typical request ("help me fix this bug"):
- Before: 10 core + 4 code search = 14
- After: 12 always-on + 4 code search = 16 (same effective cap usage, but meta-tools provide discovery as a bonus)

### Changes to `toolRouter.ts`

```typescript
/** Tools available via find_tool/call_tool but NOT injected into <tools>. */
const DISCOVERABLE_TOOL_NAMES = new Set([
  "generate_video",
  "download_youtube",
  "download_deviantart",
  "download_file",
  "get_system_info",
  "check_llama_updates",
  "generate_network_diagram",
]);
```

In `selectToolsWithMeta()`, after keyword matching and before cap enforcement:
```typescript
// Filter out discoverable tools — they're reachable via find_tool/call_tool
const loadedTools = allMatchedTools.filter(t => !DISCOVERABLE_TOOL_NAMES.has(t.name));
```

Move `META_TOOLS` (`find_tool`, `call_tool`) from the remote-only injection path into `ALWAYS_ON_TOOLS`:
```typescript
const ALWAYS_ON_TOOLS = [
  ...CORE_TOOL_DEFINITIONS,
  ...MEMORY_TOOLS,
  ...RUN_CODE_TOOLS,
  ...META_TOOLS,  // NEW: was previously remote-only
];
```

Remove the separate `if (opts.remote) inject META_TOOLS` logic since they're now always present.

### Changes to `find_tool` (`findTool.ts`)

Current behavior: fuzzy search over all `ToolDefinition[]` arrays, returns top 5 with name + description + parameter schema.

Add badges to each result:
```typescript
const badge = DISCOVERABLE_TOOL_NAMES.has(tool.name)
  ? "[discoverable — use call_tool to invoke]"
  : "[loaded — call directly]";
```

This teaches the model whether to call the tool directly or go through `call_tool`.

### Changes to `call_tool` (`callTool.ts`)

**Critical fix — `onProgress`/`signal` propagation:**

Current code calls `executeTool(convId, innerToolCall, undefined, { skipApproval: true })` without passing the calling tool's context. This means:
- `generate_video` called via `call_tool` cannot reset the round timer via `onProgress`
- Long-running tools called via `call_tool` cannot be cancelled via `signal`

Fix: pass through the outer `ToolContext`:
```typescript
const result = await executeTool(convId, innerToolCall, batchInfo, {
  skipApproval: false,  // approval still applies based on inner tool's risk tier
  onProgress: context.onProgress,
  signal: context.signal,
  uploadedImagePath: context.uploadedImagePath,
});
```

Note: `skipApproval` changes from `true` to `false`. The inner tool's risk tier should be evaluated — a `call_tool("write_file", {...})` should still require approval. The current `true` was a shortcut for remote models where all meta-tool calls were already gated; with local models using `call_tool`, inner approval must be enforced.

### Changes to `systemPrompt.ts`

Add to `TOOL_GUIDELINES`:
```
Some specialized tools (video generation, downloads, system diagnostics) are not listed above but are available on demand. Use find_tool to search by description, then call_tool to invoke the discovered tool.
```

Cost: ~35 tokens, always present. Teaches the discovery pattern without listing every discoverable tool.

### Changes to `toolRouter.ts` — Trigger Cleanup

With all download-group tools migrated to discoverable, several keyword triggers no longer have any tools to inject. These triggers are removed from `TOOL_TRIGGERS`:

| Trigger label | Pattern | Tools (all now discoverable) |
|--------------|---------|------------------------------|
| `download` | `/download\|\.gguf\|huggingface\|pull.*model/i` | `download_file`, `download_youtube`, `download_deviantart` |
| `youtube` | `/youtube\|video download\|playlist/i` | `download_youtube` |
| `deviantart` | `/deviantart\|artwork download\|art gallery/i` | `download_deviantart` |
| `video` | `/generate video\|ltx\|animate/i` | `generate_video` |
| `diagram` | `/network diagram\|topology diagram/i` | `generate_network_diagram` |
| `system-info` | `/gpu\|vram\|hardware\|specs\|topology/i` | `get_system_info` |
| `llama-updates` | `/update\|upgrade\|version\|build/i` | `check_llama_updates` |

7 triggers removed. Their keyword patterns are no longer needed since all their tools are discoverable. The trigger definitions are kept commented out (not deleted) to support instant rollback.

### Telemetry Updates (`telemetryCollector.ts`)

Add `toolsDiscoverable: number` to the telemetry payload alongside existing `toolsLoaded` and `toolCap`. This lets us track whether the cap would have been exceeded without migration.

### Frontend Updates

**`ToolBudgetBar`** (in `SettingsDrawer.tsx` Toolbox tab):
- Currently shows: `loaded / cap`
- Change to: `loaded / cap (+N discoverable)` where N is the count of discoverable tools

---

## Workstream 2: CLI Layer Expansion

### Auto-Provisioning Flow

New function `autoProvisionProfiles()` added to `cliToolLayer.ts`, called at end of `init()`:

```
init()
  ├── detectBinaries()        (existing)
  ├── refreshProfiles()       (existing)
  └── autoProvisionProfiles() (NEW)
        ├── for each NETWORK_HOSTS service with apiSpecPath:
        │     ├── skip if manual profile already covers this baseUrl
        │     ├── health check (GET healthPath, 3s timeout)
        │     │     └── skip if unhealthy
        │     ├── spec probe (GET apiSpecPath, 3s timeout)
        │     │     └── skip if spec not found/invalid
        │     ├── ocli profiles add --name <hostId>-<service> --base-url <url> --spec-url <specUrl>
        │     ├── set access level to "read-only" in profile-access.json
        │     └── tag as autoProvisioned in metadata
        └── stale cleanup: remove auto-provisioned profiles whose service is unreachable
```

### Identifying Auto-Provisioned Profiles

Add an `autoProvisioned` field to the access levels JSON (or a separate `auto-provisioned.json` file). This distinguishes auto-provisioned profiles from manually-added ones:
- Auto-provisioned profiles are cleaned up when their service is unreachable
- Manually-added profiles are never touched by the cleanup

Approach: extend `profile-access.json` entries from `"read-only" | "read-write"` to `{ access: "read-only" | "read-write", autoProvisioned?: boolean }`. Backward compatible — string values are treated as `{ access: value, autoProvisioned: false }`.

### Network Registry Updates

Add Qdrant `apiSpecPath`:
```typescript
{ name: "Qdrant", port: 6333, healthPath: "/healthz", apiSpecPath: "/openapi.json", apiLabel: "Qdrant Vector DB API" },
```

### Auto-Provisioned Profiles

| Profile name | Service | Host | Base URL | Spec URL |
|-------------|---------|------|----------|----------|
| `raidbox-gitea` | Gitea | raidbox | `http://192.168.20.2:3032` | `/swagger.v1.json` |
| `melmbox-meilisearch` | Meilisearch | melmbox | `http://192.168.30.50:7700` | `/openapi.json` |
| `melmbox-qdrant` | Qdrant | melmbox | `http://192.168.30.50:6333` | `/openapi.json` |

All read-only by default. User can upgrade to read-write in the Toolbox settings UI.

### Keyword Gate Update

Add `qdrant` to `CLI_CONTEXT_KEYWORDS` in `cliToolLayer.ts`:
```typescript
const CLI_CONTEXT_KEYWORDS =
  /\b(api|ocli|mcp2cli|gitea|swagger|openapi|rest\s*api|endpoint|profile|bearer|mcp\s*server|meilisearch|searxng|webhook|crawl4ai|qdrant)\b/i;
```

### Prompt Builder Update (`cliPromptBuilder.ts`)

Add a line to the CLI section showing discoverable tool count:
```
Additionally, N specialized tools are available on demand via find_tool/call_tool (video generation, downloads, system diagnostics, etc.).
```

This connects the two workstreams — the CLI section reminds the model that discovery tools exist alongside API profiles.

---

## Integration Points and Edge Cases

### `call_tool` + XML Mode Compatibility

When local models use XML tool calling (`FORCE_XML_TOOLS=1`), `call_tool`'s `arguments` parameter is a JSON string. The model generates:
```xml
<tool_call><function=call_tool><parameter=name>generate_video</parameter><parameter=arguments>{"image_path": "/tmp/img.png", "prompt": "..."}</parameter></function></tool_call>
```

`toolCallParser.ts` extracts `arguments` as a string. `callTool.ts` does `JSON.parse(args.arguments)`. This should work, but needs explicit testing with local models in XML mode.

### `call_tool` + Approval Flow

`call_tool`'s own risk tier is `execute`. But the inner tool's risk tier should be evaluated independently:
- `call_tool("read_file", {...})` → inner tier is `read` → auto-approved
- `call_tool("write_file", {...})` → inner tier is `write` → requires approval

Current implementation in `callTool.ts` passes `skipApproval: true`, which bypasses inner approval entirely. This was acceptable when `call_tool` was remote-only (remote models are trusted more). With local models, inner approval must be enforced.

Fix: change to `skipApproval: false`. The outer `call_tool` approval (if any) is handled by `toolExecutor.ts` before the handler runs. The inner `executeTool` call evaluates the inner tool's risk tier independently.

### Tool Result Aging

Tool results from `call_tool` are attributed to `call_tool` in the message history, not the inner tool name. `toolResultAger.ts` compresses by tool name — `call_tool` results get aged normally. No special handling needed.

### Compaction Overhead

Each `find_tool` → `call_tool` sequence adds 4 messages to history (find call, find result, call call, call result) vs 2 for a direct tool call. This is 2 extra messages per discovery. Layer 2 compaction (rolling summary) handles this well — discovery exchanges compress to "discovered and called X, result was Y". The overhead is acceptable for low-frequency tools.

### Frontend Tool Execution Display

SSE events `tool_executing` and `tool_result` for `call_tool` dispatches already carry the outer tool name (`call_tool`). The inner tool name is in the arguments. The frontend currently shows "Executing call_tool" — this could be improved to show "Executing generate_video (via call_tool)" but that's a UX polish item, not a blocker.

---

## Rollback and Safety

### Rollback Path

Remove tool names from `DISCOVERABLE_TOOL_NAMES` set → they immediately return to keyword-routed injection. The set is the single control point. Zero-downtime, no data migration.

### Shipping Order

1. **Phase 1**: Fix `call_tool` `onProgress`/`signal` propagation + inner approval enforcement. This is a bug fix independent of the migration.
2. **Phase 2**: Promote `find_tool`/`call_tool` to always-on. Verify local models can use meta-tools successfully with XML and native modes.
3. **Phase 3**: Add `DISCOVERABLE_TOOL_NAMES` filter and migrate tools. Verify each tool works through discovery path.
4. **Phase 4** (independent): CLI auto-provisioning. Can ship before, after, or alongside phases 1-3.

### Verification Checklist (per migrated tool)

- [ ] `find_tool("keyword")` returns the tool with `[discoverable]` badge
- [ ] `call_tool("tool_name", {...})` executes correctly
- [ ] Approval flow works (risk tier inherited from inner tool)
- [ ] `onProgress` propagates (for `generate_video`, `download_youtube`, `download_deviantart`)
- [ ] `signal` propagates (cancellation works)
- [ ] Tool result appears in frontend SSE events
- [ ] Tool result ages correctly in subsequent rounds

### What Does NOT Change

- Tool definitions stay in their current files and groups
- Tool handler registration (`registerTool()` side-effect imports) unchanged
- Tool keyword triggers stay defined in `TOOL_TRIGGERS` (the patterns just don't fire for discoverable tools) — makes rollback instant
- `search_knowledge` stays keyword-routed (knowledge tools are moderate frequency, RAG depends on reliable access)
- MCP native integration unchanged (Crawl4AI, SearXNG)
- The 16/24 tool cap values unchanged
- `commandRisk.ts` risk tiers unchanged

---

## Files Modified

### Workstream 1

| File | Change |
|------|--------|
| `server/src/services/toolRouter.ts` | Add `DISCOVERABLE_TOOL_NAMES` set, filter in `selectToolsWithMeta()`, move `META_TOOLS` to `ALWAYS_ON_TOOLS`, remove 7 now-empty keyword triggers |
| `server/src/tools/callTool.ts` | Fix `onProgress`/`signal`/`uploadedImagePath` propagation, change `skipApproval` to `false` |
| `server/src/tools/findTool.ts` | Add `[discoverable]`/`[loaded]` badges to results |
| `server/src/services/systemPrompt.ts` | Add discovery guidance to `TOOL_GUIDELINES` (~35 tokens) |
| `server/src/services/telemetryCollector.ts` | Add `toolsDiscoverable` to payload |
| `server/src/config/toolDefs/core.ts` | Move `META_TOOLS` into `ALWAYS_ON_TOOLS` constant (or adjust export grouping) |
| `src/components/settings/SettingsDrawer.tsx` | Update `ToolBudgetBar` to show discoverable count |

### Workstream 2

| File | Change |
|------|--------|
| `server/src/services/cliToolLayer.ts` | Add `autoProvisionProfiles()`, call in `init()`, extend access level schema, add `qdrant` to keyword gate |
| `server/src/config/networkRegistry.ts` | Add `apiSpecPath` + `apiLabel` for Qdrant service |
| `server/src/services/cliPromptBuilder.ts` | Add discoverable tool count line to prompt section |

### Shared

| File | Change |
|------|--------|
| `CLAUDE.md` | Update tool system documentation to reflect discoverable tier, CLI auto-provisioning |
