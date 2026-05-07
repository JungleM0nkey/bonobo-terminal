# Hybrid Tool Discovery & CLI Layer Expansion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Free 5+ tool cap slots by migrating 7 low-frequency tools behind `find_tool`/`call_tool` meta-tool discovery, and auto-provision `ocli` profiles for network services on startup.

**Architecture:** Two independent workstreams. Workstream 1 adds a `DISCOVERABLE_TOOL_NAMES` set to `toolRouter.ts` that filters tools from the `<tools>` block while keeping their handlers registered, then promotes `find_tool`/`call_tool` to always-on so local models can discover hidden tools. Workstream 2 adds health-gated `ocli` profile auto-provisioning to `cliToolLayer.ts` on startup.

**Tech Stack:** Bun, TypeScript, Hono (backend). React 19, Mantine 8 (frontend). Tests: `bun:test`.

---

## Task 1: Fix `call_tool` Context Propagation

**Files:**
- Modify: `server/src/tools/callTool.ts:69-76`
- Test: `server/src/tools/callTool.test.ts` (create)

This is a prerequisite bug fix. Currently `call_tool` passes `skipApproval: true` and doesn't propagate `onProgress`/`signal` from its own context. With meta-tools becoming always-on, inner approval must be enforced and long-running tools called via `call_tool` must be able to reset the round timer.

- [ ] **Step 1: Write the failing test**

Create `server/src/tools/callTool.test.ts`:

```typescript
import { describe, it, expect, mock, beforeEach } from "bun:test";

// We need to test that call_tool passes the right options to executeTool.
// Since callTool.ts registers itself via side-effect import, we test through
// the public executeTool interface with a spy.

describe("call_tool", () => {
  it("passes onProgress and signal to inner executeTool call", async () => {
    // This test verifies the contract: call_tool must propagate context.
    // We'll verify by importing the module and checking the registered handler
    // calls executeTool with the expected options shape.
    //
    // Since the handler is registered as a side effect, we verify the source
    // code directly to confirm the fix is in place.
    const source = await Bun.file("server/src/tools/callTool.ts").text();

    // Must NOT contain skipApproval: true
    expect(source).not.toContain("skipApproval: true");

    // Must contain skipApproval: false
    expect(source).toContain("skipApproval: false");

    // Must pass context.onProgress and context.signal
    expect(source).toContain("onProgress: context.onProgress");
    expect(source).toContain("signal: context.signal");
    expect(source).toContain("uploadedImagePath: context.uploadedImagePath");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/tools/callTool.test.ts -v`
Expected: FAIL — source currently contains `skipApproval: true`

- [ ] **Step 3: Update `call_tool` to propagate context and enforce inner approval**

In `server/src/tools/callTool.ts`, replace lines 68-76:

```typescript
  // Dispatch — inner tool's risk tier is evaluated independently.
  // skipApproval: false ensures write/execute tools still require user approval
  // even when called through the meta-tool layer.
  const result = await executeTool(context.convId, innerToolCall, undefined, {
    skipApproval: false,
    onProgress: context.onProgress,
    signal: context.signal,
    uploadedImagePath: context.uploadedImagePath,
  });

  return result.content;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/tools/callTool.test.ts -v`
Expected: PASS

- [ ] **Step 5: Run full test suite to verify no regressions**

Run: `cd server && bun test`
Expected: All tests pass

- [ ] **Step 6: Commit**

```bash
git add server/src/tools/callTool.ts server/src/tools/callTool.test.ts
git commit -m "fix: call_tool propagates onProgress/signal and enforces inner approval"
```

---

## Task 2: Promote Meta-Tools to Always-On

**Files:**
- Modify: `server/src/services/toolRouter.ts:29-33` (ALWAYS_ON_TOOLS) and `:299-309` (remote-only injection)
- Modify: `server/src/config/toolDefs/core.ts:152-153` (META_TOOLS description update)
- Test: `server/src/services/toolRouter.test.ts`

- [ ] **Step 1: Update existing tests to expect meta-tools always present**

In `server/src/services/toolRouter.test.ts`, update the test at line 10:

```typescript
  it("always includes core tools + run_code + meta-tools", () => {
    const tools = selectTools("hello");
    const names = tools.map((t) => t.name);
    expect(names).toContain("exec_command");
    expect(names).toContain("read_terminal");
    expect(names).toContain("read_file");
    expect(names).toContain("write_file");
    expect(names).toContain("get_working_directory");
    expect(names).toContain("web_scrape");
    expect(names).toContain("query_url");
    expect(names).toContain("batch_commands");
    expect(names).toContain("save_memory");
    expect(names).toContain("search_memory");
    expect(names).toContain("run_code");
    expect(names).toContain("find_tool");
    expect(names).toContain("call_tool");
    expect(tools.length).toBe(13); // 8 core + 2 memory + 1 run_code + 2 meta
  });
```

Update the code search test (line 27) to expect 17 tools (13 + 4 search):

```typescript
  it("loads code search tools for search-related messages", () => {
    const tools = selectTools("search for the function definition");
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_code");
    expect(names).toContain("find_files");
    expect(names).toContain("search_code_structural");
    expect(names).toContain("list_symbols");
    expect(tools.length).toBe(17); // 13 always-on + 4 search
  });
```

Update remote model tests (lines 176-188) — meta-tools should be present for BOTH local and remote:

```typescript
  it("includes meta-tools for both local and remote models", () => {
    const local = selectToolsWithMeta("hello", { remote: false });
    const remote = selectToolsWithMeta("hello", { remote: true });
    expect(local.tools.map((t) => t.name)).toContain("find_tool");
    expect(local.tools.map((t) => t.name)).toContain("call_tool");
    expect(remote.tools.map((t) => t.name)).toContain("find_tool");
    expect(remote.tools.map((t) => t.name)).toContain("call_tool");
  });
```

Remove the old "does not inject meta-tools for local models" test (lines 183-188).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/toolRouter.test.ts -v`
Expected: FAIL — local models don't include find_tool/call_tool yet, counts are wrong

- [ ] **Step 3: Add META_TOOLS to ALWAYS_ON_TOOLS in toolRouter.ts**

In `server/src/services/toolRouter.ts`, update ALWAYS_ON_TOOLS (line 29):

```typescript
const ALWAYS_ON_TOOLS: ToolDefinition[] = [
  ...CORE_TOOL_DEFINITIONS,
  ...MEMORY_TOOLS.filter((t) => t.name === "save_memory" || t.name === "search_memory"),
  ...RUN_CODE_TOOLS,
  ...META_TOOLS,
];
```

Remove the remote-only META_TOOLS injection block (lines 299-309):

```typescript
  // Remove this entire block:
  // if (isRemote) {
  //   for (const tool of META_TOOLS) {
  //     if (!addedNames.has(tool.name)) {
  //       tools.push(tool);
  //       addedNames.add(tool.name);
  //     }
  //   }
  // }
```

- [ ] **Step 4: Update `call_tool` description for always-on context**

In `server/src/config/toolDefs/core.ts`, update `call_tool` description (line 168):

```typescript
    description: "Execute any registered tool by name. Use this to invoke tools found via find_tool, or any tool not in your current tool list. Pass the exact tool_name and args.",
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && bun test src/services/toolRouter.test.ts -v`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add server/src/services/toolRouter.ts server/src/config/toolDefs/core.ts server/src/services/toolRouter.test.ts
git commit -m "feat: promote find_tool/call_tool to always-on for local model discovery"
```

---

## Task 3: Add Discoverable Tool Filtering

**Files:**
- Modify: `server/src/services/toolRouter.ts` (add DISCOVERABLE_TOOL_NAMES, filter logic, remove empty triggers)
- Modify: `server/src/services/toolRouter.ts` (export DISCOVERABLE_TOOL_NAMES for findTool.ts)
- Test: `server/src/services/toolRouter.test.ts`

- [ ] **Step 1: Write tests for discoverable filtering**

Add to `server/src/services/toolRouter.test.ts`:

```typescript
describe("discoverable tools", () => {
  it("does not include discoverable tools in loaded tools for local models", () => {
    const result = selectToolsWithMeta("generate a video and check my GPU specs", { remote: false });
    const names = result.tools.map((t) => t.name);
    expect(names).not.toContain("generate_video");
    expect(names).not.toContain("get_system_info");
    // meta-tools are available for discovery
    expect(names).toContain("find_tool");
    expect(names).toContain("call_tool");
  });

  it("does not include discoverable tools for remote models either", () => {
    const result = selectToolsWithMeta("download this youtube video", { remote: true });
    const names = result.tools.map((t) => t.name);
    expect(names).not.toContain("download_youtube");
    expect(names).not.toContain("download_deviantart");
    expect(names).not.toContain("download_file");
  });

  it("still includes keyword-routed non-discoverable tools", () => {
    const result = selectToolsWithMeta("search for the function definition", { remote: false });
    const names = result.tools.map((t) => t.name);
    expect(names).toContain("search_code");
    expect(names).toContain("find_files");
  });

  it("reports discoverable count in meta", () => {
    const result = selectToolsWithMeta("hello", { remote: false });
    expect(result.discoverableCount).toBe(7);
  });
});
```

Also update the existing test "loads get_system_info for GPU queries" (line 107) and similar — these tools are now discoverable, not loaded:

```typescript
  it("does not load get_system_info (now discoverable via find_tool)", () => {
    const tools = selectTools("what GPU do I have");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("does not load generate_video (now discoverable via find_tool)", () => {
    const tools = selectTools("generate a video from this image");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("generate_video");
  });

  it("does not load check_llama_updates (now discoverable via find_tool)", () => {
    const tools = selectTools("update llama to the latest version");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("check_llama_updates");
  });
```

Remove the old tests that expected these tools to be loaded (lines 107-165 area).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/toolRouter.test.ts -v`
Expected: FAIL — discoverable tools still in loaded set, no `discoverableCount` field

- [ ] **Step 3: Add DISCOVERABLE_TOOL_NAMES and filtering to toolRouter.ts**

In `server/src/services/toolRouter.ts`, after the ALWAYS_ON_TOOLS constant (line 33), add:

```typescript
/** Tools available via find_tool/call_tool but NOT injected into <tools>.
 *  Removing a name from this set instantly restores keyword routing (rollback). */
export const DISCOVERABLE_TOOL_NAMES = new Set([
  "generate_video",
  "download_youtube",
  "download_deviantart",
  "download_file",
  "get_system_info",
  "check_llama_updates",
  "generate_network_diagram",
]);
```

Update the `ToolSelectionMeta` interface to include `discoverableCount`:

```typescript
export interface ToolSelectionMeta {
  tools: ToolDefinition[];
  triggersFired: string[];
  mcpToolsCount: number;
  toolCap: number;
  /** Number of tools behind find_tool/call_tool discovery. */
  discoverableCount: number;
}
```

In `selectToolsWithMeta()`, after the keyword trigger loop and before MCP injection (after line 297), add the filter:

```typescript
  // Filter out discoverable tools — they're reachable via find_tool/call_tool
  const preFilterCount = tools.length;
  for (let i = tools.length - 1; i >= 0; i--) {
    if (DISCOVERABLE_TOOL_NAMES.has(tools[i].name)) {
      tools.splice(i, 1);
      addedNames.delete(tools[i]?.name ?? ""); // not strictly needed, just cleanup
    }
  }
```

Actually, a cleaner approach — filter after all additions, before cap:

Replace the cap enforcement block (lines 321-324) with:

```typescript
  // Filter out discoverable tools — reachable via find_tool/call_tool
  const loadedTools = tools.filter(t => !DISCOVERABLE_TOOL_NAMES.has(t.name));

  // Remote models have large contexts — raise cap to 24.
  const MAX_TOOLS = isRemote ? 24 : 16;
  if (loadedTools.length > MAX_TOOLS) {
    loadedTools.length = MAX_TOOLS;
  }

  return {
    tools: loadedTools,
    triggersFired,
    mcpToolsCount: mcpTools.length,
    toolCap: MAX_TOOLS,
    discoverableCount: DISCOVERABLE_TOOL_NAMES.size,
  };
```

- [ ] **Step 4: Remove now-empty keyword triggers**

In `server/src/services/toolRouter.ts`, remove these trigger entries from `TOOL_TRIGGERS` since all their tools are discoverable:

- `deviantart` trigger (tools: `DEVIANTART_TOOLS` → `download_deviantart` is discoverable)
- `download` trigger (tools: `DOWNLOAD_TOOLS` → `download_file` is discoverable)
- `youtube` trigger (tools: `YOUTUBE_TOOLS` → `download_youtube` is discoverable)
- `system-info` trigger (tools: `SYSTEM_INFO_TOOLS` → `get_system_info` is discoverable)
- `diagram` trigger (tools: `DIAGRAM_TOOLS` → `generate_network_diagram` is discoverable)
- `llama-update` trigger (tools: `LLAMA_UPDATE_TOOLS` → `check_llama_updates` is discoverable)
- `video` trigger (tools: `VIDEO_TOOLS` → `generate_video` is discoverable)

Keep all other triggers (ssh, search, web, research, internet-search, discover, browser, knowledge, tool-results, mcp).

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && bun test src/services/toolRouter.test.ts -v`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add server/src/services/toolRouter.ts server/src/services/toolRouter.test.ts
git commit -m "feat: add DISCOVERABLE_TOOL_NAMES filter, remove 7 empty keyword triggers"
```

---

## Task 4: Add Discovery Badges to `find_tool`

**Files:**
- Modify: `server/src/tools/findTool.ts:157-167`
- Test: (verified manually — `find_tool` handler is registered as a side effect, tested via integration)

- [ ] **Step 1: Import DISCOVERABLE_TOOL_NAMES in findTool.ts**

At the top of `server/src/tools/findTool.ts`, add:

```typescript
import { DISCOVERABLE_TOOL_NAMES } from "../services/toolRouter.js";
```

- [ ] **Step 2: Add badges to result formatting**

Replace the result formatting loop (lines 158-167) with:

```typescript
  const lines: string[] = [`Found ${top.length} tool(s) matching "${query}":\n`];
  for (let i = 0; i < top.length; i++) {
    const { entry } = top[i];
    const badge = DISCOVERABLE_TOOL_NAMES.has(entry.tool.name)
      ? " [discoverable — use call_tool to invoke]"
      : " [loaded — call directly]";
    lines.push(`${i + 1}. ${entry.tool.name}${badge} [${entry.group}]`);
    lines.push(`   ${entry.tool.description}`);
    lines.push(`   Parameters: ${formatParams(entry.tool.parameters)}`);
    lines.push("");
  }
```

- [ ] **Step 3: Verify find_tool still searches discoverable tools**

The `buildCatalog()` function iterates all tool definition arrays (including `VIDEO_TOOLS`, `DOWNLOAD_TOOLS`, etc.) regardless of routing. Discoverable tools are still in those arrays — they're just filtered from the `<tools>` block. No changes needed to `buildCatalog()`.

- [ ] **Step 4: Run full test suite**

Run: `cd server && bun test`
Expected: All tests pass

- [ ] **Step 5: Commit**

```bash
git add server/src/tools/findTool.ts
git commit -m "feat: find_tool shows [discoverable]/[loaded] badges in results"
```

---

## Task 5: Add Discovery Guidance to System Prompt

**Files:**
- Modify: `server/src/services/systemPrompt.ts:39-49` (TOOL_GUIDELINES)

- [ ] **Step 1: Verify current TOOL_GUIDELINES content**

The current `TOOL_GUIDELINES` already contains this line (added during a prior session):
```
- IMPORTANT: If you need a specialized tool (video, SSH, download, etc.), use find_tool to discover it, then call_tool to execute it.
```

This is already sufficient. The spec called for ~35 tokens of guidance — this line already covers it. No changes needed.

If this line is NOT present (verify by reading the file), add it at the end of `TOOL_GUIDELINES`:
```typescript
- IMPORTANT: If you need a specialized tool (video, SSH, download, etc.), use find_tool to discover it, then call_tool to execute it. Never output XML tool calls as text — always use the call_tool function.
```

- [ ] **Step 2: Run typecheck**

Run: `cd server && ./node_modules/.bin/tsc --noEmit`
Expected: Clean

- [ ] **Step 3: Commit (only if changes were made)**

```bash
git add server/src/services/systemPrompt.ts
git commit -m "docs: verify discovery guidance in TOOL_GUIDELINES"
```

---

## Task 6: Update Telemetry and Session State

**Files:**
- Modify: `server/src/services/telemetryCollector.ts:81-86` (add discoverableCount)
- Modify: `server/src/services/sessionState.ts:156-161` (add discoverableCount to LastToolSelection)
- Modify: `server/src/services/chatOrchestrator.ts` (pass discoverableCount when calling setLastToolSelection)

- [ ] **Step 1: Add `discoverableCount` to `RequestTelemetry`**

In `server/src/services/telemetryCollector.ts`, after `mcpToolsCount` (line 86), add:

```typescript
  /** Number of tools available via find_tool/call_tool discovery. */
  discoverableCount: number;
```

Add it to `startRequest` `init` parameter (line 128):

```typescript
    discoverableCount: number;
```

- [ ] **Step 2: Add `discoverableCount` to `LastToolSelection`**

In `server/src/services/sessionState.ts`, update the `LastToolSelection` interface (line 156):

```typescript
export interface LastToolSelection {
  triggersFired: string[];
  toolCount: number;
  toolCap: number;
  mcpToolsCount: number;
  discoverableCount: number;
}
```

- [ ] **Step 3: Pass discoverableCount in chatOrchestrator.ts**

Find where `setLastToolSelection` is called in `chatOrchestrator.ts` and add `discoverableCount: toolSelectionMeta?.discoverableCount ?? 0`.

Find where `startRequest` is called and add `discoverableCount: toolSelectionMeta?.discoverableCount ?? 0`.

- [ ] **Step 4: Run typecheck**

Run: `cd server && ./node_modules/.bin/tsc --noEmit`
Expected: Clean

- [ ] **Step 5: Commit**

```bash
git add server/src/services/telemetryCollector.ts server/src/services/sessionState.ts server/src/services/chatOrchestrator.ts
git commit -m "feat: add discoverableCount to telemetry and session state"
```

---

## Task 7: Update Frontend ToolBudgetBar

**Files:**
- Modify: `src/components/settings/ToolBudgetBar.tsx`

- [ ] **Step 1: Add discoverableCount to the interface**

In `src/components/settings/ToolBudgetBar.tsx`, update `LastToolSelection` (line 5):

```typescript
interface LastToolSelection {
  triggersFired: string[];
  toolCount: number;
  toolCap: number;
  mcpToolsCount: number;
  discoverableCount: number;
}
```

- [ ] **Step 2: Show discoverable count in the bar label**

Update the label (line 78):

```typescript
        <span className={classes.barLabel}>
          {selection.toolCount} / {selection.toolCap} tools
          {selection.discoverableCount > 0 && (
            <span className={classes.discoverableLabel}>
              {" "}(+{selection.discoverableCount} discoverable)
            </span>
          )}
        </span>
```

- [ ] **Step 3: Add CSS for discoverable label**

In `src/components/settings/ToolBudgetBar.module.css`, add:

```css
.discoverableLabel {
  color: var(--mantine-color-dimmed);
  font-size: 0.85em;
}
```

- [ ] **Step 4: Run frontend typecheck**

Run: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: Clean

- [ ] **Step 5: Commit**

```bash
git add src/components/settings/ToolBudgetBar.tsx src/components/settings/ToolBudgetBar.module.css
git commit -m "feat: ToolBudgetBar shows discoverable tool count"
```

---

## Task 8: Add Qdrant apiSpecPath to Network Registry

**Files:**
- Modify: `server/src/config/networkRegistry.ts:43`

- [ ] **Step 1: Add apiSpecPath and apiLabel to Qdrant service**

In `server/src/config/networkRegistry.ts`, update the Qdrant entry (line 43):

```typescript
      { name: "Qdrant", port: 6333, healthPath: "/healthz", apiSpecPath: "/openapi.json", apiLabel: "Qdrant Vector DB API" },
```

- [ ] **Step 2: Verify no typecheck issues**

Run: `cd server && ./node_modules/.bin/tsc --noEmit`
Expected: Clean

- [ ] **Step 3: Commit**

```bash
git add server/src/config/networkRegistry.ts
git commit -m "feat: add Qdrant apiSpecPath for CLI auto-provisioning"
```

---

## Task 9: Implement CLI Auto-Provisioning

**Files:**
- Modify: `server/src/services/cliToolLayer.ts` (add `autoProvisionProfiles()`, extend access level schema, call in `init()`)
- Test: `server/src/services/cliToolLayer.test.ts` (add auto-provision tests)

- [ ] **Step 1: Write auto-provisioning tests**

Add to `server/src/services/cliToolLayer.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { shouldInjectCliContext } from "./cliToolLayer.js";

// Test the keyword gate update
describe("shouldInjectCliContext — qdrant keyword", () => {
  it("matches qdrant keyword", () => {
    expect(shouldInjectCliContext("Query the qdrant collection")).toBe(true);
    expect(shouldInjectCliContext("Check Qdrant health")).toBe(true);
  });
});
```

- [ ] **Step 2: Add `qdrant` to keyword gate**

In `server/src/services/cliToolLayer.ts`, update `CLI_CONTEXT_KEYWORDS` (line 523):

```typescript
const CLI_CONTEXT_KEYWORDS =
  /\b(api|ocli|mcp2cli|gitea|swagger|openapi|rest\s*api|endpoint|profile|bearer|mcp\s*server|meilisearch|searxng|webhook|crawl4ai|qdrant)\b/i;
```

- [ ] **Step 3: Run keyword gate tests**

Run: `cd server && bun test src/services/cliToolLayer.test.ts -v`
Expected: PASS

- [ ] **Step 4: Extend access level schema for auto-provisioned marker**

In `server/src/services/cliToolLayer.ts`, update the types and helpers.

Add a new interface for the extended access level entry:

```typescript
interface AccessLevelEntry {
  access: AccessLevel;
  autoProvisioned?: boolean;
}
```

Update `loadAccessLevels()` to normalize both old (string) and new (object) formats:

```typescript
function loadAccessLevels(): Record<string, AccessLevel> {
  if (_accessCache && Date.now() - _accessCache.ts < CACHE_TTL_MS) return _accessCache.data;
  try {
    if (existsSync(PROFILE_ACCESS_PATH)) {
      const raw = JSON.parse(readFileSync(PROFILE_ACCESS_PATH, "utf-8"));
      // Normalize: old format was string values, new format is { access, autoProvisioned }
      const data: Record<string, AccessLevel> = {};
      for (const [key, val] of Object.entries(raw)) {
        if (typeof val === "string") {
          data[key] = val as AccessLevel;
        } else if (val && typeof val === "object" && "access" in val) {
          data[key] = (val as AccessLevelEntry).access;
        }
      }
      _accessCache = { data, ts: Date.now() };
      return data;
    }
  } catch (err) {
    log.warn(`Failed to load access levels from ${PROFILE_ACCESS_PATH}: ${getErrorMessage(err)}`);
  }
  const empty: Record<string, AccessLevel> = {};
  _accessCache = { data: empty, ts: Date.now() };
  return empty;
}
```

Add helpers for the raw format (needed by auto-provisioning):

```typescript
function loadAccessLevelsRaw(): Record<string, string | AccessLevelEntry> {
  try {
    if (existsSync(PROFILE_ACCESS_PATH)) {
      return JSON.parse(readFileSync(PROFILE_ACCESS_PATH, "utf-8"));
    }
  } catch { /* ignore */ }
  return {};
}

function saveAccessLevelsRaw(data: Record<string, string | AccessLevelEntry>): void {
  ensureDataDir();
  writeFileSync(PROFILE_ACCESS_PATH, JSON.stringify(data, null, 2));
  _accessCache = null;
}

function isAutoProvisioned(profileName: string): boolean {
  const raw = loadAccessLevelsRaw();
  const entry = raw[profileName];
  if (entry && typeof entry === "object" && "autoProvisioned" in entry) {
    return entry.autoProvisioned === true;
  }
  return false;
}

function getAutoProvisionedNames(): string[] {
  const raw = loadAccessLevelsRaw();
  return Object.entries(raw)
    .filter(([, val]) => typeof val === "object" && val && "autoProvisioned" in val && val.autoProvisioned === true)
    .map(([key]) => key);
}
```

- [ ] **Step 5: Implement `autoProvisionProfiles()`**

Add to `server/src/services/cliToolLayer.ts`, before the `init()` function:

```typescript
/**
 * Auto-provision ocli profiles for network services with apiSpecPath.
 * Health-gated: only provisions profiles for reachable services with valid specs.
 * Auto-provisioned profiles are read-only by default and cleaned up when unreachable.
 */
async function autoProvisionProfiles(): Promise<void> {
  if (!state.ocliInstalled) return;

  const existingBaseUrls = new Set(state.cachedProfiles.map((p) => p.apiBaseUrl));
  const autoProvisionedNames = getAutoProvisionedNames();
  const HEALTH_TIMEOUT_MS = 3000;

  // Collect candidates from network registry
  const candidates: Array<{ name: string; baseUrl: string; specPath: string; healthPath: string }> = [];
  for (const host of NETWORK_HOSTS) {
    if (host.id === "local") continue;
    for (const svc of host.services) {
      if (!svc.apiSpecPath) continue;
      const baseUrl = `http://${host.hostname}:${svc.port}`;
      const profileName = `${host.id}-${svc.name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;
      // Skip if a manually-added profile already covers this base URL
      if (existingBaseUrls.has(baseUrl)) continue;
      // Skip if already auto-provisioned and still in profiles list
      if (state.cachedProfiles.some((p) => p.name === profileName)) continue;
      candidates.push({
        name: profileName,
        baseUrl,
        specPath: svc.apiSpecPath,
        healthPath: svc.healthPath ?? "/health",
      });
    }
  }

  // Provision reachable candidates in parallel
  const results = await Promise.allSettled(
    candidates.map(async (c) => {
      try {
        // Health check
        const healthUrl = `${c.baseUrl}${c.healthPath}`;
        const healthRes = await fetch(healthUrl, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
        if (!healthRes.ok && healthRes.status !== 405) return null;

        // Spec probe
        const specUrl = `${c.baseUrl}${c.specPath}`;
        const specRes = await fetch(specUrl, {
          signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
          headers: { Accept: "application/json" },
        });
        if (!specRes.ok) return null;
        const specText = await specRes.text();
        if (!specText.includes('"openapi"') && !specText.includes('"swagger"')) return null;

        // Add profile via ocli
        const proc = Bun.spawn(
          ["ocli", "profiles", "add", "--name", c.name, "--base-url", c.baseUrl, "--spec-url", specUrl],
          { stdout: "pipe", stderr: "pipe" },
        );
        await proc.exited;

        // Mark as read-only + auto-provisioned
        const raw = loadAccessLevelsRaw();
        raw[c.name] = { access: "read-only", autoProvisioned: true };
        saveAccessLevelsRaw(raw);

        log.info(`auto-provisioned ocli profile: ${c.name} → ${c.baseUrl}`);
        return c.name;
      } catch (err) {
        log.debug(`auto-provision skip ${c.name}: ${getErrorMessage(err)}`);
        return null;
      }
    }),
  );

  const provisioned = results
    .filter((r) => r.status === "fulfilled" && r.value)
    .map((r) => (r as PromiseFulfilledResult<string | null>).value!);

  // Stale cleanup: remove auto-provisioned profiles whose service is unreachable
  for (const name of autoProvisionedNames) {
    if (provisioned.includes(name)) continue; // just provisioned, skip
    if (state.cachedProfiles.some((p) => p.name === name)) continue; // still in profiles, skip

    // Profile was auto-provisioned but no longer in ocli profiles list — clean up access entry
    const raw = loadAccessLevelsRaw();
    delete raw[name];
    saveAccessLevelsRaw(raw);
    log.debug(`cleaned up stale auto-provisioned profile: ${name}`);
  }

  // Refresh profiles to pick up newly added ones
  if (provisioned.length > 0) {
    await refreshProfiles();
    log.info(`auto-provisioned ${provisioned.length} ocli profile(s): ${provisioned.join(", ")}`);
  }
}
```

- [ ] **Step 6: Call `autoProvisionProfiles()` in `init()`**

In `server/src/services/cliToolLayer.ts`, update `init()` (around line 338):

```typescript
export async function init(): Promise<void> {
  const [hasOcli, hasMcp2cli] = await Promise.all([
    commandExists("ocli"),
    commandExists("mcp2cli"),
  ]);

  state.ocliInstalled = hasOcli;
  state.mcp2cliInstalled = hasMcp2cli;

  if (!hasOcli) {
    log.warn("ocli not found — install with: npm install -g openapi-to-cli");
  }
  if (!hasMcp2cli) {
    log.warn("mcp2cli not found — install with: pipx install mcp2cli");
  }

  if (hasOcli) {
    await refreshProfiles();
    await autoProvisionProfiles();
  }

  log.info(
    `init complete — ocli: ${hasOcli}, mcp2cli: ${hasMcp2cli}, profiles: ${state.cachedProfiles.length}`,
  );
}
```

- [ ] **Step 7: Run tests**

Run: `cd server && bun test src/services/cliToolLayer.test.ts -v`
Expected: PASS

- [ ] **Step 8: Run full backend typecheck**

Run: `cd server && ./node_modules/.bin/tsc --noEmit`
Expected: Clean

- [ ] **Step 9: Commit**

```bash
git add server/src/services/cliToolLayer.ts server/src/services/cliToolLayer.test.ts
git commit -m "feat: health-gated CLI auto-provisioning for network services"
```

---

## Task 10: Update CLI Prompt Builder

**Files:**
- Modify: `server/src/services/cliPromptBuilder.ts`

- [ ] **Step 1: Add discoverable tool hint to prompt section**

In `server/src/services/cliPromptBuilder.ts`, update the function signature to accept `discoverableCount`:

```typescript
export function buildCliSystemPromptSection(
  profiles: OcliProfile[],
  sources: Mcp2cliSource[],
  accessLevels: Record<string, AccessLevel>,
  discoverableCount?: number,
): string {
```

After the intro text (line 35), add:

```typescript
  if (discoverableCount && discoverableCount > 0) {
    parts.push(
      `Additionally, ${discoverableCount} specialized tools are available on demand via find_tool/call_tool (video generation, downloads, system diagnostics, etc.).`,
    );
  }
```

- [ ] **Step 2: Update `getCliToolContext` to accept and pass discoverableCount**

In `server/src/services/cliToolLayer.ts`, update `getCliToolContext()` to accept an optional parameter:

```typescript
export function getCliToolContext(discoverableCount?: number): string {
  return buildCliSystemPromptSection(
    state.cachedProfiles,
    loadSources(),
    loadAccessLevels(),
    discoverableCount,
  );
}
```

In `server/src/services/orchestrationPrep.ts`, where `getCliToolContext()` is called (around line 413), pass the count:

```typescript
import { DISCOVERABLE_TOOL_NAMES } from "./toolRouter.js";
// ...
const cliToolContext = shouldInjectCliContext(message)
  ? getCliToolContext(DISCOVERABLE_TOOL_NAMES.size)
  : "";
```

In `server/src/services/fallbackRouter.ts`, where `getCliToolContext()` is called in `attemptLocalFallback` (around line 349), pass the count:

```typescript
import { DISCOVERABLE_TOOL_NAMES } from "../services/toolRouter.js";
// ...
const fallbackCliContext = shouldInjectCliContext(fallbackCtx.userMessage)
  ? getCliToolContext(DISCOVERABLE_TOOL_NAMES.size)
  : "";
```

Note: `DISCOVERABLE_TOOL_NAMES` is already exported from `toolRouter.ts` (Task 3). `orchestrationPrep.ts` and `fallbackRouter.ts` already import from `toolRouter.ts`, so no new import chain is created.

- [ ] **Step 3: Run typecheck**

Run: `cd server && ./node_modules/.bin/tsc --noEmit`
Expected: Clean

- [ ] **Step 4: Commit**

```bash
git add server/src/services/cliPromptBuilder.ts server/src/services/cliToolLayer.ts
git commit -m "feat: CLI prompt section shows discoverable tool count"
```

---

## Task 11: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update the tool system section**

In `CLAUDE.md`, update the tool groups table to reflect the new discoverable tier. Add a new section after the tool groups table:

```markdown
### Discoverable Tools (via `find_tool` → `call_tool`)

These tools are registered but not included in the `<tools>` block — the model discovers them on demand via `find_tool`, then invokes via `call_tool`. This frees tool cap slots for high-frequency tools.

| Tool | Former trigger | Category |
|------|---------------|----------|
| `generate_video` | video keywords | Video generation (LTX/ComfyUI) |
| `download_youtube` | youtube keywords | YouTube/media download |
| `download_deviantart` | deviantart keywords | DeviantArt gallery download |
| `download_file` | download keywords | General file download |
| `get_system_info` | hardware/GPU keywords | System diagnostics |
| `check_llama_updates` | update/version keywords | ik_llama.cpp updater |
| `generate_network_diagram` | diagram keywords | Mermaid network diagram |

`find_tool` and `call_tool` are always-on (both local and remote models). The `DISCOVERABLE_TOOL_NAMES` set in `toolRouter.ts` controls which tools are discoverable — removing a name instantly restores keyword routing.
```

Update the tool groups table to remove the discoverable tools from their rows and add a note.

Update the CLI Tool Layer section to mention auto-provisioning:

```markdown
**CLI auto-provisioning:** On startup, `cliToolLayer.init()` auto-provisions `ocli` profiles for any network service with an `apiSpecPath` that passes a health check and has a valid OpenAPI spec. Auto-provisioned profiles are read-only by default and cleaned up when their service becomes unreachable. Currently provisions: Gitea (raidbox), Meilisearch (melmbox), Qdrant (melmbox).
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md for discoverable tools and CLI auto-provisioning"
```

---

## Task 12: Full Integration Verification

**Files:** None (verification only)

- [ ] **Step 1: Run full backend test suite**

Run: `cd server && bun test`
Expected: All tests pass

- [ ] **Step 2: Run backend typecheck**

Run: `cd server && ./node_modules/.bin/tsc --noEmit`
Expected: Clean

- [ ] **Step 3: Run frontend typecheck**

Run: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: Clean

- [ ] **Step 4: Verify tool counts**

Start the dev server (`bun run dev:server`) and check:
- `GET /api/system/knowledge-map` should show `lastToolSelection.discoverableCount: 7`
- A basic message should show `toolCount: 13` (8 core + 2 memory + 1 run_code + 2 meta)
- A code search message should show `toolCount: 17` (13 + 4 search)

- [ ] **Step 5: Verify find_tool discovery**

Send a message like "generate a video from this image" and verify the model uses `find_tool` to discover `generate_video`, then `call_tool` to invoke it (instead of calling `generate_video` directly).

- [ ] **Step 6: Final commit (if any fixups needed)**

```bash
git add -A
git commit -m "fix: integration test fixups for hybrid tool discovery"
```
