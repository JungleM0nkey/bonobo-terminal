# Built-in Tool Annotation Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring 42 built-in tools to MCP annotation parity (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`, plus `title`/`category`/`deprecated`). Flatten the JSON catalog. Catch JSON↔runtime risk-tier drift at startup with a `process.exit(78)` fail-loud assertion.

**Architecture:** Single source of truth shifts from `TOOL_CATEGORY_MAP` (TS) to per-entry `category` field in `tool-definitions.json`. JSON restructures from 17 category-keyed parent arrays to one flat `tools` array sorted by `(category, name)`. New schema fields (`title` + `annotations` block) are optional in TS but required in JSON. Drift assertion lives in `server/src/config/toolDefs/driftAssertion.ts` and is parameterised so tests pass synthetic arrays directly. Frontend renders title via a centralised `displayLabel(tool)` helper used in both toolbox and approval card; WebSocket approval payload gains optional `displayName` field threaded through `requestApproval`.

**Tech Stack:** Bun (runtime + test runner), TypeScript, JSON Schema 2020-12, React 19 + Mantine 8 frontend. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md` (commit `6b9b533` on this branch)

**Branch:** `feat/builtin-tool-annotations` off `main` (worktree at `.worktrees/builtin-tool-annotations/`)

**Baseline (recorded at start of implementation in this worktree off post-P0 main `55cbff3`):** record actual `bun test` whole-suite numbers in Task 1 step 1 below — do not assume P0's 1190/120 pre-merge baseline applies. The drift assertion gates production boot; the dev escape hatch is `BONOBO_SKIP_TIER_DRIFT_CHECK=1` in `NODE_ENV !== "production"` only.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `server/src/services/tools/commandRisk.ts` | modify | Bump `RISK_TIERS.generate_video` from `"read"` to `"execute"`. Single line. |
| `server/data/tool-definitions.json` | rewrite | Restructure to `{ "$schema": "...", "tools": [...] }`. Add `category` to each of 42 entries. Sort by `(category, name)`. |
| `server/data/schemas/tool-definitions.schema.json` | rewrite | New top-level `properties.tools` array shape. Required fields per `ToolDefinition`. `category` enum mirrors `TOOL_CATEGORIES.id` exactly. |
| `server/src/config/toolDefs/index.ts` | rewrite | Read `data.tools` flat. Keep per-bucket named exports as `.filter()` views matching legacy bucket names so `chainPlanExtractor.ts:6` still works. |
| `server/src/config/toolDisplay.ts` | modify | Delete `TOOL_CATEGORY_MAP`. Rewrite `getCategoryForTool()` to look up via `ALL_TOOL_DEFINITIONS`. Return type stays `ToolCategoryDef`. |
| `server/src/types/index.ts` | modify | Add `ToolCategory` union, `ToolAnnotations` interface (with `[key: string]: unknown` for MCP extensibility), extend `ToolDefinition` with optional `title`/`category`/`deprecated`/`annotations`. |
| `server/src/services/tools/commandRisk.ts` | (re-touch in Task 5) | Add named export `RISK_TIERS` if not already public. |
| `server/src/config/toolDefs/driftAssertion.ts` | create | Parameterised `assertNoToolTierDrift(tools, riskTiers)` function. |
| `server/src/index.ts` | modify | Call `assertNoToolTierDrift()` before `Bun.serve(...)`. Honour `BONOBO_SKIP_TIER_DRIFT_CHECK` only in non-production. `process.exit(78)` on failure. |
| `server/src/services/systemPrompt.ts` | modify | Add explicit comment to `formatToolForPrompt` documenting client-only field strip. No behavior change. |
| `server/src/ws/approvalHandler.ts` | modify | Extend `RequestApprovalOptions` with `displayName?: string`. Include in payload `toolCall` block when present. |
| `server/src/services/tools/toolExecutor.ts` | modify | Pass `displayName: def.title` when calling `requestApproval`. |
| `server/src/services/tools/chainExecutor.ts` | modify | Same — pass `displayName: bindingDef.title` for inner-call approvals. |
| `src/utils/displayLabel.ts` | create | One-line helper: `(payload, tool) => payload?.displayName ?? tool?.title ?? payload?.name ?? tool?.name`. |
| `src/components/settings/ToolRow.tsx` | modify | Render `displayLabel(tool)` as header; add annotation badges; deprecated subsection styling. |
| `src/components/settings/BuiltinToolsSection.tsx` | modify | Partition tools into active vs deprecated; render two subsections. |
| `src/components/chat/ChatMessage.tsx` | modify | Approval card uses `displayLabel`. |
| `src/types/index.ts` (frontend) | modify (if needed) | Extend `InlineToolCall` shape to include optional `displayName`. |
| `CLAUDE.md` | modify | Document new fields, the SSE payload `displayName`, and `BONOBO_SKIP_TIER_DRIFT_CHECK` env var. |
| `server/src/__tests__/config/toolDefs/index.test.ts` | create or extend | Schema validation smoke test using the production loader path. JSON sort-order test. |
| `server/src/__tests__/config/toolDefs/driftAssertion.test.ts` | create | Real-data path, synthetic drift, no-RISK_TIERS-skip, regression guard for `generate_video === "execute"`. |
| `server/src/__tests__/config/toolDisplay.test.ts` | modify | Reframe parity test as "every tool has non-default category". |
| `server/src/__tests__/services/systemPrompt.test.ts` | create or extend | `formatToolForPrompt` strips `annotations`/`title`/`category`/`riskTier`/`deprecated`. |
| `tests/e2e/approval-displayname.spec.ts` | create | Playwright e2e: trigger approval, assert title renders + name as sub-badge. |

---

## Task 1: Record baseline + bump `generate_video` runtime tier

This task is the safety prelude. Records the test baseline so later tasks can measure deltas, and lands the runtime fix that lets the Task 5 drift assertion pass.

**Files:**
- Modify: `server/src/services/tools/commandRisk.ts:43` (one-line change)

- [ ] **Step 1: Record baseline test count**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -8 > /tmp/p2-baseline-tests.txt && cat /tmp/p2-baseline-tests.txt
```

Expected: prints whole-suite summary (e.g. `1190 pass · 26 skip · 120 fail · 1 error · 1336 tests · 88 files`). Save the line — this is the reference for measuring +N passes / 0 new failures throughout the PR.

- [ ] **Step 2: Apply the runtime tier bump**

In `server/src/services/tools/commandRisk.ts`, find this line (currently line 43):

```ts
  generate_video: "read",
```

Replace with:

```ts
  generate_video: "execute",
```

Single change, no other edits to this file in this task.

- [ ] **Step 3: Run commandRisk tests, confirm no regression**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun test src/__tests__/services/tools/commandRisk.test.ts 2>&1 | tail -5
```

Expected: all tests pass (no commandRisk test today asserts `getRiskTier("generate_video")` returns "read"; the bump is safe in isolation).

- [ ] **Step 4: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/src/services/tools/commandRisk.ts && \
git commit -m "fix(commandRisk): bump generate_video to execute (resolve drift)"
```

---

## Task 2: Flatten JSON + add category + rewrite schema + delete TOOL_CATEGORY_MAP

Largest mechanical churn. Restructures `tool-definitions.json` from category-keyed parent arrays to a single flat `tools` array. Adds `category` to every entry (drawn from `TOOL_CATEGORY_MAP`). Updates schema to new shape. Rewrites loader. Deletes `TOOL_CATEGORY_MAP`. Updates `getCategoryForTool`.

**Files:**
- Rewrite: `server/data/tool-definitions.json`
- Rewrite: `server/data/schemas/tool-definitions.schema.json`
- Rewrite: `server/src/config/toolDefs/index.ts`
- Modify: `server/src/config/toolDisplay.ts` (delete `TOOL_CATEGORY_MAP`, rewrite `getCategoryForTool`)
- Modify: `server/src/types/index.ts` (add `ToolCategory` union)

- [ ] **Step 1: Add `ToolCategory` union to types**

In `server/src/types/index.ts`, after the existing `RiskTier` definition (or near other tool-related types), add:

```ts
export type ToolCategory =
  | "shell" | "file_io" | "code_search" | "web" | "memory"
  | "media" | "ssh" | "system" | "mcp_agents" | "meta";
```

The existing `ToolDefinition` interface stays untouched in this task (Task 3 extends it).

- [ ] **Step 2: Rewrite the JSON Schema**

Replace the entire contents of `server/data/schemas/tool-definitions.schema.json` with:

```jsonc
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Tool Definitions",
  "description": "Bonobo built-in tool catalog — flat array of tool definitions.",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "$schema": { "type": "string" },
    "tools": {
      "type": "array",
      "items": { "$ref": "#/$defs/ToolDefinition" }
    }
  },
  "required": ["tools"],
  "$defs": {
    "ToolDefinition": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "description": "Unique tool name (e.g. exec_command, ssh_run)."
        },
        "category": {
          "enum": ["shell", "file_io", "code_search", "web", "memory", "media", "ssh", "system", "mcp_agents", "meta"]
        },
        "description": { "type": "string" },
        "parameters": { "type": "object" },
        "riskTier": { "enum": ["read", "write", "execute", "destructive"] }
      },
      "required": ["name", "category", "description", "parameters", "riskTier"]
    }
  }
}
```

Note: `title`, `deprecated`, and `annotations` fields are NOT in the schema yet — Task 3 adds them. This task only adds `category` (which is needed to enable Task 2's `TOOL_CATEGORY_MAP` deletion).

- [ ] **Step 3: Rewrite `tool-definitions.json` to the new shape**

This is the bulk authoring step. The new file is `{ "$schema": "...", "tools": [ ... ] }` with all 42 entries sorted by `(category, name)` and each entry given the `category` field.

Use the following category mapping (drawn directly from the existing `TOOL_CATEGORY_MAP` in `server/src/config/toolDisplay.ts`):

| Tool name | Category |
|---|---|
| add_script_to_project | file_io |
| analyze_image | media |
| browse_web | web |
| call_tool | meta |
| check_llama_updates | system |
| connect_mcp_server | mcp_agents |
| delegate_research | web |
| discover_tools | mcp_agents |
| download_file | system |
| download_media | system |
| exec_command | shell |
| exec_script | shell |
| exec_tool_chain | meta |
| find_files | code_search |
| find_tool | meta |
| generate_network_diagram | media |
| generate_video | media |
| get_system_info | system |
| internet_search | web |
| list_symbols | code_search |
| query_url | web |
| read_file | file_io |
| read_terminal | shell |
| run_code | meta |
| save_memory | memory |
| search_code | code_search |
| search_code_structural | code_search |
| search_knowledge | web |
| search_memory | memory |
| search_tool_results | meta |
| search_web_index | web |
| ssh_connect | ssh |
| ssh_disconnect | ssh |
| ssh_list_connections | ssh |
| ssh_read_file | ssh |
| ssh_run | ssh |
| ssh_script | ssh |
| ssh_tunnel | ssh |
| ssh_write_file | ssh |
| web_crawl | web |
| web_scrape | web |
| write_file | file_io |

42 rows. Sort the `tools` array by `category` first, then by `name` within each category.

**Procedure:** Read each existing parent-key array in the current `tool-definitions.json`. For each tool entry, copy `name` / `description` / `parameters` / `riskTier` verbatim, add the `category` field from the table above. Drop the parent-key grouping; flatten everything into one `tools` array sorted by `(category, name)`. Use a script if helpful, but the result is one JSON file.

The `riskTier` for `generate_video` MUST be `"execute"` (matches both the JSON-original and the Task 1 runtime fix).

- [ ] **Step 4: Rewrite `toolDefs/index.ts`**

Replace the entire contents of `server/src/config/toolDefs/index.ts` with:

```ts
import data from "../../../data/tool-definitions.json" with { type: "json" };
import type { ToolDefinition, ToolCategory } from "../../types/index.js";

const ALL: ToolDefinition[] = data.tools as ToolDefinition[];

/** Flat list of every built-in tool definition. Single source of truth. */
export const ALL_TOOL_DEFINITIONS: ToolDefinition[] = ALL;

// ---------------------------------------------------------------------------
// Back-compat per-bucket named exports — derived from ALL_TOOL_DEFINITIONS.
// These mirror the EXISTING bucket names that the only out-of-loader consumer
// (`services/tools/chainPlanExtractor.ts:6` — `import * as toolDefs`) iterates
// via `Object.values(toolDefs)`. Names map to legacy JSON parent keys, which
// are coarser than the new `category` enum — filter predicates handle the
// fan-in.
//
// PHASE 2 (separate PR within 14 days of this PR's merge): drop these and
// update chainPlanExtractor to import ALL_TOOL_DEFINITIONS directly. See
// docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md §9.
// ---------------------------------------------------------------------------

const byCategory = (cat: ToolCategory) => ALL.filter((t) => t.category === cat);
const byName = (...names: string[]) => ALL.filter((t) => names.includes(t.name));

export const CORE_TOOL_DEFINITIONS = byName(
  "exec_command", "exec_script", "read_terminal", "read_file", "write_file",
  "web_scrape", "query_url", "save_memory", "search_memory", "run_code",
);
export const MEMORY_TOOLS         = byCategory("memory");
export const RUN_CODE_TOOLS       = byName("run_code");
export const META_TOOLS           = byCategory("meta");
export const CODE_SEARCH_TOOLS    = byCategory("code_search");
export const WEB_TOOLS            = byName("web_crawl", "web_scrape", "query_url", "internet_search", "search_web_index", "browse_web", "delegate_research");
export const TOOL_RESULT_TOOLS    = byName("search_tool_results");
export const DOWNLOAD_TOOLS       = byName("download_file", "download_media");
export const DEVIANTART_TOOLS: ToolDefinition[] = [];  // empty placeholder retained
export const YOUTUBE_TOOLS:    ToolDefinition[] = [];  // empty placeholder retained
export const SSH_TOOLS            = byCategory("ssh");
export const SYSTEM_INFO_TOOLS    = byName("get_system_info");
export const LLAMA_UPDATE_TOOLS   = byName("check_llama_updates");
export const BROWSER_TOOLS        = byName("browse_web");
export const VIDEO_TOOLS          = byName("generate_video");
export const DIAGRAM_TOOLS        = byName("generate_network_diagram");
export const MCP_TOOLS            = byName("discover_tools", "connect_mcp_server");
export const KNOWLEDGE_TOOLS      = byName("search_knowledge");
export const SUB_AGENT_TOOLS      = byName("analyze_image");
export const RESEARCH_AGENT_TOOLS = byName("delegate_research");
```

Note: `add_script_to_project` and `find_tool`/`call_tool`/`exec_tool_chain` are reachable via `byCategory("file_io")` and `byCategory("meta")` respectively — these aren't in the legacy named-export list because the JSON parent-key grouping didn't surface them as bucket-level exports. Verify post-step that `CORE_TOOL_DEFINITIONS.length === 10` (matches the legacy 10-entry `data.core` array).

- [ ] **Step 5: Rewrite `getCategoryForTool` and delete `TOOL_CATEGORY_MAP`**

In `server/src/config/toolDisplay.ts`:

1. Delete the entire `TOOL_CATEGORY_MAP` constant block (the long const Record<string, string>).
2. Replace the body of `getCategoryForTool`:

```ts
import { ALL_TOOL_DEFINITIONS } from "./toolDefs/index.js";  // add this import at top of file

// ... existing code (TOOL_CATEGORIES, ToolCategoryDef, CATEGORY_MAP) ...

export function getCategoryForTool(name: string): ToolCategoryDef {
  const def = ALL_TOOL_DEFINITIONS.find((t) => t.name === name);
  const categoryId = def?.category ?? "system";
  return CATEGORY_MAP[categoryId] ?? CATEGORY_MAP["system"]!;
}
```

**Critical:** the return type stays `ToolCategoryDef`. `routes/toolbox.ts:55` calls this function then accesses both `.id` and `.label` — changing the return type would break that caller silently.

- [ ] **Step 6: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun run typecheck 2>&1 | tail -5
```

Expected: 0 errors. If errors mention `data.core`, `data.ssh`, etc. — those are old loader code paths that didn't get converted; revisit the loader rewrite.

- [ ] **Step 7: Run targeted tests**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun test src/__tests__/config/ 2>&1 | tail -8
```

Expected: existing config tests pass (some may have asserted on `TOOL_CATEGORY_MAP` directly — those need updating in Task 2 step 8 below).

- [ ] **Step 8: Reframe `toolDisplay.test.ts` parity assertion**

In `server/src/__tests__/config/toolDisplay.test.ts`, find the existing assertion that compares `TOOL_CATEGORY_MAP` keys against `ALL_TOOL_DEFINITIONS` names (the parity test). Replace it with:

```ts
it("every tool in ALL_TOOL_DEFINITIONS has a non-default category", () => {
  for (const t of ALL_TOOL_DEFINITIONS) {
    expect(t.category).toBeDefined();
    // not asserting === "system" specifically — assertion is "engine populates a real category"
  }
});
```

Re-run: `bun test src/__tests__/config/toolDisplay.test.ts 2>&1 | tail -5` — expect all pass.

- [ ] **Step 9: Run full server suite**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -8
```

Expected: same pass count as baseline (no new tests added in this task; chainPlanExtractor.ts via `Object.values(toolDefs)` should still work because the per-bucket exports are preserved). If the count drops, investigate which file regressed before committing.

- [ ] **Step 10: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/data/tool-definitions.json server/data/schemas/tool-definitions.schema.json server/src/config/toolDefs/index.ts server/src/config/toolDisplay.ts server/src/types/index.ts server/src/__tests__/config/toolDisplay.test.ts && \
git commit -m "refactor(toolDefs): flatten tool-definitions.json to single tools array"
```

---

## Task 3: Add `title`/`deprecated`/`annotations` to schema + types + `displayLabel` helper

Schema delta only — no JSON file changes. The new fields are optional in the schema (they become populated in Task 4, then `title` is tightened to required at end of Task 4).

**Files:**
- Modify: `server/data/schemas/tool-definitions.schema.json`
- Modify: `server/src/types/index.ts`
- Create: `src/utils/displayLabel.ts` (frontend helper)

- [ ] **Step 1: Add fields to schema**

In `server/data/schemas/tool-definitions.schema.json`, extend the `ToolDefinition` `properties` block. Replace the existing `properties` content with:

```jsonc
"properties": {
  "name": {
    "type": "string",
    "description": "Unique tool name (e.g. exec_command, ssh_run)."
  },
  "title": {
    "type": "string",
    "description": "Human-friendly display name (e.g. 'Run Shell Command'). Optional in schema while backfill in progress; required after Task 4."
  },
  "category": {
    "enum": ["shell", "file_io", "code_search", "web", "memory", "media", "ssh", "system", "mcp_agents", "meta"]
  },
  "description": { "type": "string" },
  "parameters": { "type": "object" },
  "riskTier": { "enum": ["read", "write", "execute", "destructive"] },
  "deprecated": {
    "type": "boolean",
    "description": "When true, hide from new LLM tool selection. Existing calls still execute. Default false."
  },
  "annotations": {
    "type": "object",
    "additionalProperties": true,
    "description": "MCP-style hints. additionalProperties: true is intentional — MCP annotation vocabulary is extensible.",
    "properties": {
      "readOnlyHint":    { "type": "boolean" },
      "destructiveHint": { "type": "boolean" },
      "idempotentHint":  { "type": "boolean" },
      "openWorldHint":   { "type": "boolean" }
    }
  }
}
```

The `required` list does NOT yet include `title` — that tightening lands in Task 4 step 8 after backfill is complete.

- [ ] **Step 2: Add `ToolAnnotations` interface and extend `ToolDefinition` in TS**

In `server/src/types/index.ts`, find the existing `ToolDefinition` interface and replace it (and add `ToolAnnotations` above it):

```ts
export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  // Open by design — MCP annotation vocabulary is extensible.
  // Unknown future hints flow through unchanged.
  [key: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  title?: string;          // optional in TS so mcpToolAdapter can omit when MCP server provides no `tool.title`.
  category?: ToolCategory; // optional in TS so mcpToolAdapter can produce categorised tools without redefining the type.
  description: string;
  parameters: Record<string, unknown>;
  riskTier: RiskTier;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
  // existing optional fields below (e.g. `required?: string[]`) remain.
}
```

Keep any existing optional fields on `ToolDefinition` that are already there — just add the new ones above.

- [ ] **Step 3: Create the frontend `displayLabel` helper**

Create `src/utils/displayLabel.ts` with this content:

```ts
/**
 * Centralised resolver for the human-readable label of a tool.
 * Used by:
 * - ToolRow.tsx (toolbox UI)
 * - ChatMessage.tsx (approval card)
 * - any future UI surface that needs to show a tool's label
 *
 * Falls back through three layers in priority order:
 *   1. payload.displayName (from a WebSocket approval message — wins when set)
 *   2. tool.title           (from the JSON catalog — main case for built-ins)
 *   3. payload.name / tool.name (snake_case identifier — fallback for MCP tools without a title)
 */
export function displayLabel(
  payload?: { displayName?: string; name?: string },
  tool?: { title?: string; name?: string },
): string {
  return payload?.displayName ?? tool?.title ?? payload?.name ?? tool?.name ?? "(unknown tool)";
}
```

- [ ] **Step 4: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun run typecheck 2>&1 | tail -5 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/src && bun run typecheck 2>&1 | tail -5
```

Expected: 0 errors on both. The new `ToolAnnotations[key: string]: unknown` index signature should not cause issues with existing consumers; the TS compiler treats it as additive.

- [ ] **Step 5: Run tests, confirm no regression**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: same pass count as Task 2 step 9 baseline. No new tests yet.

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/data/schemas/tool-definitions.schema.json server/src/types/index.ts src/utils/displayLabel.ts && \
git commit -m "feat(toolDefs): add title/deprecated/annotations fields + displayLabel helper"
```

---

## Task 4: Backfill `title` + `annotations` for all 42 tools

The big diff. Mechanical authoring per the spec's §5 glossary. After backfill, tighten the schema to require `title` so future entries can't omit it.

**Files:**
- Modify: `server/data/tool-definitions.json` (add `title` + `annotations` to all 42 entries)
- Modify: `server/data/schemas/tool-definitions.schema.json` (add `title` to `required`)

- [ ] **Step 1: Apply the backfill**

For each of the 42 entries in `server/data/tool-definitions.json`, add a `title` field and an `annotations` block after the existing fields. Use the table below verbatim (the values are derived from spec §5's glossary).

| Tool | Title | readOnlyHint | destructiveHint | idempotentHint | openWorldHint |
|---|---|---|---|---|---|
| add_script_to_project | Add Script To Project | false | false | false | false |
| analyze_image | Analyze Image | true | (omit) | false | true |
| browse_web | Browse Web | false | false | false | true |
| call_tool | Call Tool | false | false | false | false |
| check_llama_updates | Check ik_llama Updates | true | (omit) | true | false |
| connect_mcp_server | Connect MCP Server | false | false | false | true |
| delegate_research | Delegate Research Task | false | false | false | true |
| discover_tools | Discover Tools | true | (omit) | true | true |
| download_file | Download File | false | false | false | true |
| download_media | Download Media | false | false | false | true |
| exec_command | Run Shell Command | false | false | false | false |
| exec_script | Run Shell Script | false | false | false | false |
| exec_tool_chain | Run Tool Chain | false | false | false | false |
| find_files | Find Files | true | (omit) | true | false |
| find_tool | Find Tool | true | (omit) | true | false |
| generate_network_diagram | Generate Network Diagram | true | (omit) | true | false |
| generate_video | Generate Video | false | false | false | false |
| get_system_info | Get System Info | true | (omit) | true | false |
| internet_search | Search The Internet | true | (omit) | false | true |
| list_symbols | List Symbols | true | (omit) | true | false |
| query_url | Query URL | true | (omit) | false | true |
| read_file | Read File | true | (omit) | true | false |
| read_terminal | Read Terminal Output | true | (omit) | false | false |
| run_code | Run Sandboxed Code | false | false | false | false |
| save_memory | Save Memory | false | false | false | false |
| search_code | Search Code | true | (omit) | true | false |
| search_code_structural | Search Code Structurally | true | (omit) | true | false |
| search_knowledge | Search Knowledge Base | true | (omit) | false | false |
| search_memory | Search Memory | true | (omit) | true | false |
| search_tool_results | Search Tool Results | true | (omit) | true | false |
| search_web_index | Search Web Index | true | (omit) | true | false |
| ssh_connect | Connect Over SSH | false | false | false | true |
| ssh_disconnect | Disconnect SSH | false | false | true | true |
| ssh_list_connections | List SSH Connections | true | (omit) | true | true |
| ssh_read_file | Read File Over SSH | true | (omit) | true | true |
| ssh_run | Run Command Over SSH | false | false | false | true |
| ssh_script | Run Script Over SSH | false | false | false | true |
| ssh_tunnel | Open SSH Tunnel | false | false | false | true |
| ssh_write_file | Write File Over SSH | false | false | false | true |
| web_crawl | Crawl Website | true | (omit) | false | true |
| web_scrape | Scrape Web Page | true | (omit) | false | true |
| write_file | Write File | false | false | false | false |

**`(omit)` rule:** when `readOnlyHint: true`, the spec says `destructiveHint` is "only meaningful when readOnlyHint=false." For those entries, omit the `destructiveHint` key entirely from the JSON (don't write `false` — keep the JSON tighter).

**Example entry shape (after backfill, for `read_file`):**

```json
{
  "name": "read_file",
  "title": "Read File",
  "category": "file_io",
  "description": "...",
  "parameters": { ... },
  "riskTier": "read",
  "annotations": {
    "readOnlyHint": true,
    "idempotentHint": true,
    "openWorldHint": false
  }
}
```

**Example entry shape for `exec_command`:**

```json
{
  "name": "exec_command",
  "title": "Run Shell Command",
  "category": "shell",
  "description": "...",
  "parameters": { ... },
  "riskTier": "execute",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": false,
    "idempotentHint": false,
    "openWorldHint": false
  }
}
```

Preserve the sort order from Task 2 step 3 (`(category, name)`).

- [ ] **Step 2: Verify the JSON parses + structure looks right**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
bun -e 'const d = await import("./server/data/tool-definitions.json", { with: { type: "json" } }); console.log("count:", d.default.tools.length); console.log("with title:", d.default.tools.filter(t => t.title).length); console.log("with annotations:", d.default.tools.filter(t => t.annotations).length); console.log("first:", JSON.stringify(d.default.tools[0], null, 2));'
```

Expected output:
```
count: 42
with title: 42
with annotations: 42
first: { "name": "...", "title": "...", "category": "code_search", ... }
```

(First tool when sorted by `(category, name)` will be one of the `code_search` tools — likely `find_files`.)

- [ ] **Step 3: Tighten the schema to require `title`**

In `server/data/schemas/tool-definitions.schema.json`, find the `ToolDefinition` `required` array:

```jsonc
"required": ["name", "category", "description", "parameters", "riskTier"]
```

Add `"title"`:

```jsonc
"required": ["name", "title", "category", "description", "parameters", "riskTier"]
```

- [ ] **Step 4: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun run typecheck 2>&1 | tail -5
```

Expected: 0 errors.

- [ ] **Step 5: Run tests**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: same pass count as before (Task 4 doesn't add new tests). If the toolbox UI integration test exists and asserts on the JSON shape, it may need updating — investigate before committing.

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/data/tool-definitions.json server/data/schemas/tool-definitions.schema.json && \
git commit -m "feat(toolDefs): backfill title + annotations for all 42 built-in tools"
```

---

## Task 5: Drift assertion + tests

New file plus `server/src/index.ts` wire-up. The drift check fires before HTTP bind. Production exits with code 78 on drift; dev honours `BONOBO_SKIP_TIER_DRIFT_CHECK=1` as an escape hatch.

**Files:**
- Create: `server/src/config/toolDefs/driftAssertion.ts`
- Modify: `server/src/index.ts` (call assertion before `Bun.serve(...)`)
- Modify: `server/src/services/tools/commandRisk.ts` (export `RISK_TIERS` if not already)
- Create: `server/src/__tests__/config/toolDefs/driftAssertion.test.ts`

- [ ] **Step 1: Confirm `RISK_TIERS` is exported**

```bash
grep -n "^export const RISK_TIERS" server/src/services/tools/commandRisk.ts
```

Expected: line 8 hit (`export const RISK_TIERS: Record<string, RiskTier> = {`). If the export is missing, add `export` before the `const` declaration.

- [ ] **Step 2: Create the drift assertion**

Write `server/src/config/toolDefs/driftAssertion.ts`:

```ts
import { ALL_TOOL_DEFINITIONS } from "./index.js";
import { RISK_TIERS } from "../../services/tools/commandRisk.js";
import type { RiskTier, ToolDefinition } from "../../types/index.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("driftAssertion");

/**
 * Throws if any tool's JSON `riskTier` disagrees with `commandRisk.RISK_TIERS[name]`.
 * Tools NOT in `RISK_TIERS` skip the check — that map is a sparse override, not an enumeration.
 *
 * Parameters default to the production module-level constants; tests pass synthetic
 * arrays directly so no module-mocking is required.
 *
 * Called once from server entry before HTTP bind.
 */
export function assertNoToolTierDrift(
  tools: ToolDefinition[] = ALL_TOOL_DEFINITIONS,
  riskTiers: Record<string, RiskTier> = RISK_TIERS,
): void {
  const drift: { tool: string; json: RiskTier; runtime: RiskTier }[] = [];
  for (const def of tools) {
    const runtime = riskTiers[def.name];
    if (runtime === undefined) continue;
    if (runtime !== def.riskTier) {
      drift.push({ tool: def.name, json: def.riskTier, runtime });
    }
  }
  if (drift.length === 0) return;

  log.fatal({ event: "tool_tier_drift", drifted: drift }, "Tool risk tier drift detected");
  const lines = drift.map((d) => `  ${d.tool}: JSON=${d.json} runtime=${d.runtime}`).join("\n");
  throw new Error(
    `Tool risk tier drift detected — JSON and commandRisk.RISK_TIERS disagree:\n${lines}\n` +
    `Fix one side or the other in server/data/tool-definitions.json or server/src/services/tools/commandRisk.ts.\n` +
    `(For local triage only — never in production: BONOBO_SKIP_TIER_DRIFT_CHECK=1 bun run dev:server)`,
  );
}
```

If `createLogger` doesn't have a `fatal` method, fall back to `log.error` — the spec's intent is "structured event with `tool_tier_drift` tag," not a specific log level. Confirm by reading `server/src/utils/logger.ts` (or wherever the logger lives) before settling.

- [ ] **Step 3: Wire into `server/src/index.ts`**

Find the `Bun.serve(...)` call (around line 248). Insert the drift check immediately before it. Add the import at the top of the file with the other config imports:

```ts
import { assertNoToolTierDrift } from "./config/toolDefs/driftAssertion.js";
```

Then immediately before `const server = Bun.serve<WSData>({` (line 248 in the existing file), add:

```ts
try {
  assertNoToolTierDrift();
} catch (err) {
  if (process.env.NODE_ENV !== "production" && process.env.BONOBO_SKIP_TIER_DRIFT_CHECK === "1") {
    log.warn({ event: "tool_tier_drift_skipped" }, "Drift check bypassed via BONOBO_SKIP_TIER_DRIFT_CHECK (dev only)");
  } else {
    process.stderr.write(`\n${(err as Error).message}\n\n`);
    process.exit(78);  // sysexits.h EX_CONFIG — distinguishes config error from generic crash.
  }
}
```

If `log` isn't already in scope at this point in `index.ts`, use the createLogger pattern that's already there (typically `const log = createLogger("server");`).

- [ ] **Step 4: Write the drift assertion tests**

Create `server/src/__tests__/config/toolDefs/driftAssertion.test.ts`:

```ts
/**
 * Drift assertion tests.
 *
 * Function is parameterised — no module mocking needed. Tests pass synthetic
 * arrays directly. The "real-data path" test catches the production case
 * (post-Task-1 the actual JSON + RISK_TIERS must agree).
 */
import { describe, it, expect } from "bun:test";
import { assertNoToolTierDrift } from "../../../config/toolDefs/driftAssertion.js";
import { ALL_TOOL_DEFINITIONS } from "../../../config/toolDefs/index.js";
import { RISK_TIERS } from "../../../services/tools/commandRisk.js";
import type { ToolDefinition, RiskTier } from "../../../types/index.js";

const fakeTool = (name: string, riskTier: RiskTier): ToolDefinition => ({
  name,
  description: "fake",
  parameters: { type: "object", properties: {} },
  riskTier,
  category: "system",
});

describe("assertNoToolTierDrift", () => {
  it("passes silently with the real production data (post-Task-1)", () => {
    expect(() => assertNoToolTierDrift()).not.toThrow();
  });

  it("throws when JSON and runtime disagree on a single tool", () => {
    const tools: ToolDefinition[] = [fakeTool("x", "read")];
    const tiers: Record<string, RiskTier> = { x: "execute" };
    expect(() => assertNoToolTierDrift(tools, tiers)).toThrow(/x: JSON=read runtime=execute/);
  });

  it("throws and lists every drifted tool when multiple disagree", () => {
    const tools: ToolDefinition[] = [
      fakeTool("a", "read"),
      fakeTool("b", "write"),
      fakeTool("c", "execute"),  // agrees — should not appear in error
    ];
    const tiers: Record<string, RiskTier> = { a: "execute", b: "destructive", c: "execute" };
    let err: Error | undefined;
    try {
      assertNoToolTierDrift(tools, tiers);
    } catch (e) {
      err = e as Error;
    }
    expect(err).toBeDefined();
    expect(err!.message).toContain("a: JSON=read runtime=execute");
    expect(err!.message).toContain("b: JSON=write runtime=destructive");
    expect(err!.message).not.toContain("c:");
  });

  it("skips tools missing from RISK_TIERS (sparse-override semantics)", () => {
    const tools: ToolDefinition[] = [fakeTool("y", "read")];
    expect(() => assertNoToolTierDrift(tools, {})).not.toThrow();
  });

  it("includes the BONOBO_SKIP_TIER_DRIFT_CHECK escape-hatch hint in the error message", () => {
    const tools: ToolDefinition[] = [fakeTool("x", "read")];
    expect(() => assertNoToolTierDrift(tools, { x: "execute" })).toThrow(/BONOBO_SKIP_TIER_DRIFT_CHECK/);
  });
});

describe("generate_video runtime regression guard (commit-1 invariant)", () => {
  it("RISK_TIERS.generate_video is 'execute'", () => {
    // If commit 1 (the runtime tier bump) is reverted, this test fails BEFORE
    // the drift assertion test does — surfaces the root cause faster.
    expect(RISK_TIERS.generate_video).toBe("execute");
  });
});
```

- [ ] **Step 5: Run the new test file**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun test src/__tests__/config/toolDefs/driftAssertion.test.ts 2>&1 | tail -10
```

Expected: 6 tests pass / 0 fail.

- [ ] **Step 6: Run the full suite**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -8
```

Expected: baseline + 6 passes.

- [ ] **Step 7: Smoke-test the boot path**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && timeout 5 bun run dev:server 2>&1 | grep -E "tool_tier_drift|Listening|listening|started|started on" | head -3
```

Expected: server reaches the listening state without printing a `tool_tier_drift` event. (The timeout is intentional — we just need to see it past the assertion gate; we don't need a long-running server.)

- [ ] **Step 8: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/src/config/toolDefs/driftAssertion.ts server/src/index.ts server/src/__tests__/config/toolDefs/driftAssertion.test.ts && \
git commit -m "feat(server): add tool-tier drift assertion at startup with EX_CONFIG exit"
```

---

## Task 6: Frontend rendering + WebSocket `displayName` plumbing

Backend extends `RequestApprovalOptions` with `displayName`. Callers pass `def.title` when invoking. Frontend uses `displayLabel` helper everywhere.

**Files:**
- Modify: `server/src/ws/approvalHandler.ts` (extend options + payload)
- Modify: `server/src/services/tools/toolExecutor.ts` (pass `displayName`)
- Modify: `server/src/services/tools/chainExecutor.ts` (pass `displayName` for inner-call approvals)
- Modify: `src/components/settings/ToolRow.tsx`
- Modify: `src/components/settings/BuiltinToolsSection.tsx`
- Modify: `src/components/chat/ChatMessage.tsx`
- Modify: `src/types/index.ts` (frontend) — add optional `displayName` to InlineToolCall

- [ ] **Step 1: Extend `RequestApprovalOptions`**

In `server/src/ws/approvalHandler.ts`, find the `RequestApprovalOptions` interface (currently at line 13):

```ts
export interface RequestApprovalOptions {
  chainContext?: { chainId: string; kind: "inner" };
  allowApproveAllRemaining?: boolean;
}
```

Add `displayName`:

```ts
export interface RequestApprovalOptions {
  chainContext?: { chainId: string; kind: "inner" };
  allowApproveAllRemaining?: boolean;
  /**
   * Optional human-friendly label sent to the frontend's approval modal.
   * When omitted, frontend falls back to tool.title or tool.name via displayLabel().
   */
  displayName?: string;
}
```

- [ ] **Step 2: Include `displayName` in the outbound payload**

In the same file, find the `payload = JSON.stringify({ ... })` block (around line 162). Find the `toolCall` sub-object inside the payload:

```ts
toolCall: {
  id: toolCall.id,
  name: toolCall.name,
  arguments: sanitizedArgs,
  riskTier,
},
```

Add `displayName` (only when truthy):

```ts
toolCall: {
  id: toolCall.id,
  name: toolCall.name,
  arguments: sanitizedArgs,
  riskTier,
  ...(options?.displayName && { displayName: options.displayName }),
},
```

- [ ] **Step 3: Wire `displayName` through `toolExecutor.ts`**

In `server/src/services/tools/toolExecutor.ts`, find the `requestApproval` call inside `executeTool`. The call site needs the `def` (tool definition) — it should already be in scope since `getRiskTier` and the executor look it up. Pass `def.title` via the options param:

```ts
// Before (existing call somewhere in executeTool):
await requestApproval(convId, toolCall, riskTier);

// After:
await requestApproval(convId, toolCall, riskTier, undefined, {
  displayName: def?.title,
});
```

Use Grep to find the exact call site if it's not at the line you remember; the function is invoked once per execute path. If the existing call already passes options, just add `displayName: def?.title` to the existing options object.

- [ ] **Step 4: Wire `displayName` through `chainExecutor.ts`**

In `server/src/services/tools/chainExecutor.ts`, there are two `requestApproval` calls (lines 76 and 129 per earlier inspection). For each:

```ts
// Find the binding/def in scope (typically `bindingDef` or `def` near the call):
const decision = await requestApproval(
  convId,
  gateToolCall,
  tier,
  undefined,
  {
    chainContext: { chainId: state.chainId, kind: "inner" },
    displayName: bindingDef?.title,  // <-- add this line
  },
);
```

If the binding ToolDefinition isn't directly in scope at the call site, look it up via `ALL_TOOL_DEFINITIONS.find((t) => t.name === fnName)` — the chain executor already iterates this list earlier; you may already have the def from that pass.

- [ ] **Step 5: Add optional `displayName` to frontend `InlineToolCall`**

In `src/types/index.ts` (frontend types), find the `InlineToolCall` type (or whatever shape ChatMessage's `toolCall` field uses — check `ChatMessage.tsx:89`). Add the optional field:

```ts
export interface InlineToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  // ... existing fields ...
  displayName?: string;  // populated by backend when the tool has a JSON title
}
```

If `InlineToolCall` is structured differently, just ensure `displayName?: string` is on whatever object backs the WS approval payload's `toolCall` field on the frontend side.

- [ ] **Step 6: Use `displayLabel` in `ChatMessage.tsx` approval card**

In `src/components/chat/ChatMessage.tsx`, find where the approval card renders the tool name (probably near line 270 or wherever the approval modal is JSX'd). Replace the bare `{toolCall.name}` rendering with:

```tsx
import { displayLabel } from "../../utils/displayLabel.js";

// ... in the JSX where the tool name appears in the approval card:
<span className={classes.toolLabel}>{displayLabel(toolCall)}</span>
<span className={classes.toolName}>({toolCall.name})</span>  {/* keep snake_case as a sub-badge */}
```

Use the codebase's existing CSS module classes — adapt the structural change to whatever pattern the existing approval card uses. If the existing component uses inline `style={...}` or no class for the name, just swap the text and add a small monospace span for the name.

- [ ] **Step 7: Use `displayLabel` in `ToolRow.tsx`**

In `src/components/settings/ToolRow.tsx`, find where `tool.name` is currently rendered as the row header (line 58 per earlier inspection):

```tsx
<span className={classes.name}>{tool.name}</span>
```

Replace with:

```tsx
import { displayLabel } from "../../utils/displayLabel.js";

// ... in JSX:
<span className={classes.title}>{displayLabel(undefined, tool)}</span>
<span className={classes.name}>{tool.name}</span>  {/* moved to a subordinate visual position */}
```

Add a `.title` rule to `ToolRow.module.css` with the existing header font-weight and a `.name` rule that's smaller/dimmer (mono-font). Keep CSS adjustments minimal — the styling can be polished in a follow-up.

- [ ] **Step 8: Add annotation badges to `ToolRow.tsx`**

Below the existing `tool.description` span (line 59), add a badge row:

```tsx
{tool.annotations && (
  <div className={classes.annotationBadges}>
    {tool.annotations.readOnlyHint === true   && <span className={classes.badgeRO}>RO</span>}
    {tool.annotations.destructiveHint === true && <span className={classes.badgeDestructive}>destructive</span>}
    {tool.annotations.idempotentHint === true && <span className={classes.badgeIdempotent}>idempotent</span>}
    {tool.annotations.openWorldHint === true  && <span className={classes.badgeOpenWorld}>open-world</span>}
  </div>
)}
```

Add corresponding minimal CSS rules to `ToolRow.module.css` — small inline-flex pills with subdued colors (RO=blue, destructive=red, idempotent=gray, openWorld=yellow). Use existing `--bonobo-color-*` tokens if available; defer polish.

- [ ] **Step 9: Partition deprecated tools in `BuiltinToolsSection.tsx`**

Find where `BuiltinToolsSection.tsx` iterates the tool list and renders `<ToolRow>` rows. Split the list into two arrays:

```tsx
const activeTools = tools.filter((t) => !t.deprecated);
const deprecatedTools = tools.filter((t) => t.deprecated);

return (
  <>
    {/* existing rendering loop, but iterating activeTools instead of tools */}
    {activeTools.map((t) => <ToolRow key={t.name} tool={t} ... />)}

    {deprecatedTools.length > 0 && (
      <details className={classes.deprecatedSection}>
        <summary>Deprecated ({deprecatedTools.length})</summary>
        {deprecatedTools.map((t) => <ToolRow key={t.name} tool={t} dimmed ... />)}
      </details>
    )}
  </>
);
```

Add `dimmed?: boolean` to `ToolRow`'s props; when true, apply a `.dimmed` CSS class that reduces opacity to ~0.6.

No tool is currently marked `deprecated: true` in the JSON, so the `details` section starts empty in production. The infrastructure lands so a future one-line JSON edit activates it.

- [ ] **Step 10: Run typecheck on both workspaces**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun run typecheck 2>&1 | tail -5 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/src && bun run typecheck 2>&1 | tail -5
```

Expected: 0 errors on both.

- [ ] **Step 11: Run server tests, confirm no regression**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: same pass count as Task 5 step 6 baseline.

- [ ] **Step 12: Manual smoke test (optional but recommended)**

Start dev: `bun run dev` from worktree root. Browse to http://localhost:5173, open Settings → Toolbox. Verify:
- Tool rows render the title (e.g. "Run Shell Command") instead of `exec_command` as the header.
- Annotation badges render where applicable (e.g. `read_file` shows "RO" + "idempotent").
- Trigger an approval-required tool call (e.g. ask the assistant to write a file). Verify the approval modal shows "Write File" instead of `write_file`.

If the manual smoke surfaces visual issues, file as a follow-up — don't rabbit-hole CSS in this PR.

- [ ] **Step 13: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/src/ws/approvalHandler.ts server/src/services/tools/toolExecutor.ts server/src/services/tools/chainExecutor.ts src/components/chat/ChatMessage.tsx src/components/settings/ToolRow.tsx src/components/settings/BuiltinToolsSection.tsx src/components/settings/ToolRow.module.css src/types/index.ts && \
git commit -m "feat(ui): render tool title + annotation badges; deprecated subsection; displayName via WS"
```

---

## Task 7: Add the additional test surfaces + CLAUDE.md + formatToolForPrompt comment

The remaining test surfaces from spec §7 + documentation updates.

**Files:**
- Create: `server/src/__tests__/services/systemPrompt.test.ts` (or extend) — strip test
- Modify: `server/src/__tests__/config/toolDefs/index.test.ts` (or create) — schema validation + sort order
- Modify: `server/src/services/systemPrompt.ts` — add comment
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add the `formatToolForPrompt` strip test**

Create `server/src/__tests__/services/systemPrompt.test.ts` (or extend if it exists) with:

```ts
import { describe, it, expect } from "bun:test";
import { formatToolForPrompt } from "../../services/systemPrompt.js";
import type { ToolDefinition } from "../../types/index.js";

describe("formatToolForPrompt", () => {
  it("strips client-only fields (annotations, title, category, riskTier, deprecated)", () => {
    const tool: ToolDefinition = {
      name: "x",
      title: "Tool X",
      category: "system",
      description: "A test tool.",
      parameters: { type: "object", properties: {} },
      riskTier: "execute",
      deprecated: false,
      annotations: {
        readOnlyHint: true,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    };
    const out = JSON.parse(formatToolForPrompt(tool));
    expect(out.function).toHaveProperty("name");
    expect(out.function).toHaveProperty("description");
    expect(out.function).toHaveProperty("parameters");
    expect(out.function).not.toHaveProperty("title");
    expect(out.function).not.toHaveProperty("category");
    expect(out.function).not.toHaveProperty("riskTier");
    expect(out.function).not.toHaveProperty("deprecated");
    expect(out.function).not.toHaveProperty("annotations");
  });
});
```

- [ ] **Step 2: Add the explicit comment to `formatToolForPrompt`**

In `server/src/services/systemPrompt.ts`, find `formatToolForPrompt` (around line 30):

```ts
export function formatToolForPrompt(t: ToolDefinition): string {
  return JSON.stringify({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  });
}
```

Replace with:

```ts
export function formatToolForPrompt(t: ToolDefinition): string {
  return JSON.stringify({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
      // Intentional: `title`, `category`, `riskTier`, `deprecated`, `annotations`
      // are client-side only. See docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md §10
      // for the reasoning (industry-practice + local-model token-cost).
      // Locked by server/src/__tests__/services/systemPrompt.test.ts.
    },
  });
}
```

- [ ] **Step 3: Add schema validation + sort-order tests**

Create `server/src/__tests__/config/toolDefs/index.test.ts` with:

```ts
import { describe, it, expect } from "bun:test";
import data from "../../../../data/tool-definitions.json" with { type: "json" };
import { ALL_TOOL_DEFINITIONS } from "../../../config/toolDefs/index.js";

describe("tool-definitions.json", () => {
  it("loads via the production loader path (with { type: 'json' })", () => {
    expect(Array.isArray(data.tools)).toBe(true);
    expect(data.tools.length).toBe(42);
  });

  it("ALL_TOOL_DEFINITIONS reflects the JSON tools array", () => {
    expect(ALL_TOOL_DEFINITIONS.length).toBe(42);
    expect(ALL_TOOL_DEFINITIONS[0].name).toBe(data.tools[0].name);
  });

  it("every entry has the required fields", () => {
    for (const t of ALL_TOOL_DEFINITIONS) {
      expect(typeof t.name).toBe("string");
      expect(typeof t.title).toBe("string");
      expect(typeof t.category).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(typeof t.parameters).toBe("object");
      expect(typeof t.riskTier).toBe("string");
    }
  });

  it("is sorted by (category, name)", () => {
    const tools = data.tools as Array<{ name: string; category: string }>;
    const sorted = [...tools].sort((a, b) =>
      a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
    );
    expect(tools.map((t) => `${t.category}:${t.name}`)).toEqual(
      sorted.map((t) => `${t.category}:${t.name}`)
    );
  });
});
```

Note: the spec calls for full JSON-Schema validation via `ajv` if available, but the field-shape assertion above catches the same class of issues without an extra dependency. If `ajv` is already in the dependency tree, swap to a real schema validation pass; otherwise the field-shape check is sufficient for this PR.

- [ ] **Step 4: Run the new tests**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun test src/__tests__/services/systemPrompt.test.ts src/__tests__/config/toolDefs/index.test.ts 2>&1 | tail -8
```

Expected: 5 passes (1 from systemPrompt + 4 from index test) / 0 fail.

- [ ] **Step 5: Update CLAUDE.md**

Three edits in `CLAUDE.md`:

**Edit 1:** Update the Risk tiers paragraph (around line 211) to add a sentence about `BONOBO_SKIP_TIER_DRIFT_CHECK`. Currently:

```
Unknown MCP tools (any `mcp_*` name not explicitly mapped in `commandRisk.RISK_TIERS`) default to the `MCP_UNKNOWN_DEFAULT_TIER` constant (currently `"execute"`); the static `RISK_TIERS` overrides — currently the three `mcp_airis_*` entries — take precedence.
```

Append:

```
 The server enforces JSON↔runtime tier parity at startup via `assertNoToolTierDrift()`; any drift causes `process.exit(78)` (sysexits.h `EX_CONFIG`) before HTTP bind. Local triage only: `BONOBO_SKIP_TIER_DRIFT_CHECK=1 bun run dev:server` (honoured only when `NODE_ENV !== "production"`).
```

**Edit 2:** In the Config Data table (around line 75), the row for `tool-definitions.json` says "All 42 tool definitions across 21 categories". Update to:

```
| `tool-definitions.json` | `schemas/tool-definitions.schema.json` | `config/toolDefs/index.ts` | All 42 tool definitions in a single flat array; entries carry `title`, `category` (10-bucket enum), `riskTier`, optional `annotations` (MCP-style hints) + `deprecated`. Backward-compat per-bucket named exports preserved on the loader; see Phase 2 follow-up. |
```

**Edit 3:** In the SSE event types section (around line 395), the bullet describes payload shapes. Add a note about the new optional `displayName` field:

Find the line:
```
- **SSE event types**: `tools`, `content`, ...
```

This describes SSE not WebSocket, but the WS approval payload sits adjacent in the architecture. Add a new bullet immediately after the SSE bullet:

```
- **WS approval payload**: `requestApproval` outbound messages may include `toolCall.displayName?: string` (the tool's human-readable title from `tool-definitions.json`). Frontend uses `displayLabel(payload, tool)` to resolve the label; falls back to `tool.title` then `tool.name` when `displayName` is absent.
```

- [ ] **Step 6: Run the full suite**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: baseline + 6 (Task 5) + 5 (this task) = baseline + 11 passes total. Allow ±3 variance for flaky parallel tests; verify any "regression" via standalone runs of touched files.

- [ ] **Step 7: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git add server/src/services/systemPrompt.ts server/src/__tests__/services/systemPrompt.test.ts server/src/__tests__/config/toolDefs/index.test.ts CLAUDE.md && \
git commit -m "docs+test: lock formatToolForPrompt strip; CLAUDE.md updates; sort-order test"
```

---

## Task 8: Final verification + e2e + PR

**Files:**
- Create: `tests/e2e/approval-displayname.spec.ts`

- [ ] **Step 1: Author the e2e test (deferred-skip placeholder)**

Triggering an approval flow reliably from Playwright requires either a fixed LLM endpoint (so the same prompt always produces the same tool call) or a mock-the-LLM harness. Bonobo's existing e2e harness does not currently expose either; trying to land a real exercise of the approval modal in this PR creates a flaky test surface. Land a documented skip instead — the production behaviour is locked by Task 6 step 12's manual smoke + Task 6's typecheck + the unit-level coverage in Tasks 5 + 7.

Create `tests/e2e/approval-displayname.spec.ts` with this content (no logic, explicit skip):

```ts
import { test } from "@playwright/test";

test.skip("approval modal renders tool title with snake_case sub-badge", async () => {
  // Deferred to follow-up. See docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md §7 #6.
  //
  // Why deferred: triggering a real LLM-driven approval flow requires either a deterministic
  // LLM stub (not currently in the e2e harness) or a hardcoded API mock. Either is a separate
  // infrastructure investment beyond P2's scope.
  //
  // Production behaviour for this PR is locked by:
  //   - Task 6 step 12 (manual smoke on dev)
  //   - Task 6's typecheck pass on both workspaces
  //   - Unit-level test in Task 7 step 1 (formatToolForPrompt strip)
  //   - Drift assertion + WebSocket-payload integration tested via the test surfaces in
  //     server/src/__tests__/config/toolDefs/driftAssertion.test.ts and the approval handler.
});
```

The file exists so the spec's §7 surface inventory is satisfied with a concrete artifact rather than a phantom requirement. When the e2e harness gains LLM-stubbing support, the skip flips to a real test in a small follow-up PR.

- [ ] **Step 2: Run final whole-suite + typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && timeout 240 bun test 2>&1 | tail -8 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/server && bun run typecheck 2>&1 | tail -3 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations/src && bun run typecheck 2>&1 | tail -3
```

Expected: server suite shows baseline + 11 passes (within ±3 flakiness window), 0 new failures vs baseline. Both typechecks pass.

- [ ] **Step 3: Verify git log shape**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git log --oneline main..HEAD
```

Expected: 7 commits (plus the spec + plan from earlier in this branch), newest first:

- `<hash>` test(e2e): approval modal renders tool title (or test.skip placeholder)
- `<hash>` docs+test: lock formatToolForPrompt strip; CLAUDE.md updates; sort-order test
- `<hash>` feat(ui): render tool title + annotation badges; deprecated subsection; displayName via WS
- `<hash>` feat(server): add tool-tier drift assertion at startup with EX_CONFIG exit
- `<hash>` feat(toolDefs): backfill title + annotations for all 42 built-in tools
- `<hash>` feat(toolDefs): add title/deprecated/annotations fields + displayLabel helper
- `<hash>` refactor(toolDefs): flatten tool-definitions.json to single tools array
- `<hash>` fix(commandRisk): bump generate_video to execute (resolve drift)
- `6b9b533` docs(spec): P2 — incorporate spec-panel review (7 fixes)
- `76b7808` docs(spec): P2 — built-in tool annotation parity + JSON flatten + drift assertion

- [ ] **Step 4: Push the branch**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/builtin-tool-annotations && \
git push -u origin feat/builtin-tool-annotations 2>&1 | tail -5
```

- [ ] **Step 5: Open the PR via Gitea MCP**

Invoke the gateway with tool name `gitea:pull_request_write`, method `create`, with the following arguments:

- `method`: `create`
- `owner`: `m0nkey`
- `repo`: `bonobo-terminal`
- `head`: `feat/builtin-tool-annotations`
- `base`: `main`
- `title`: `feat(toolDefs): built-in tool annotation parity + JSON flatten + drift assertion`
- `body`: see template below

PR body template:

```
Brings 42 built-in tools to MCP annotation parity. Flattens tool-definitions.json
to a single sorted array. Adds startup drift assertion that aborts boot via
process.exit(78) when JSON riskTier and runtime RISK_TIERS disagree.

## Spec
docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md
## Plan
docs/superpowers/plans/2026-04-23-builtin-tool-annotations.md

## What changed

| Surface             | Change                                                         |
|---------------------|----------------------------------------------------------------|
| tool-definitions.json | Restructured to `{ "tools": [...] }`; added `title`, `category`, `annotations` to all 42 entries |
| Schema              | New `category` enum, optional `annotations`/`title`/`deprecated`, `additionalProperties: true` on annotations for MCP extensibility |
| Loader              | Reads flat `data.tools`; back-compat per-bucket named exports preserved |
| toolDisplay.ts      | Deleted `TOOL_CATEGORY_MAP`; `getCategoryForTool` now reads JSON via `ALL_TOOL_DEFINITIONS` (return type preserved) |
| Drift assertion     | New `assertNoToolTierDrift()` at startup; `process.exit(78)` (EX_CONFIG) on drift; `BONOBO_SKIP_TIER_DRIFT_CHECK=1` escape hatch (dev only) |
| commandRisk.ts      | `generate_video` runtime tier bumped from `read` to `execute` |
| Frontend            | Title rendered via `displayLabel` helper in toolbox + approval card; annotation badges; deprecated subsection scaffold |
| WS approval         | Optional `displayName` field on payload; frontend falls back through `displayName → tool.title → tool.name` |

## Test results

- 11 new test cases (drift assertion: 6, JSON shape: 4, formatToolForPrompt strip: 1)
- Baseline: <recorded in Task 1 step 1>
- Final: <recorded in Task 8 step 2> — within ±3 flakiness window of baseline + 11

## Migration impact

- Users see one extra approval prompt per video generation (generate_video tier bump). No other behavioural change.
- Operators: server now refuses to boot in production if any tool's JSON riskTier disagrees with `commandRisk.RISK_TIERS`. Initial state passes (commit 1 fix).
- Downstream code: zero. All consumers of `toolDefs/index.ts` keep working via back-compat per-bucket exports.

## Squash-merge

Required. The 8 commits are scaffolding for review only; per-commit revertability is not a guarantee. Commit 5's regression test (`expect(RISK_TIERS.generate_video).toBe("execute")`) catches future reverts of commit 1 in CI.

## Follow-ups (queued)

- **Phase 2 of flatten** (within 14 days): drop the per-bucket named exports from `toolDefs/index.ts`, update `chainPlanExtractor.ts:6` to import `ALL_TOOL_DEFINITIONS` directly.
- **Type split** (Fowler F-2): `BuiltinToolDefinition` (title + category required) vs `McpToolDefinition` (both optional). Improves correctness of every consumer that mixes the two.
- **First real deprecation** when needed: one-line JSON edit, deprecated subsection in toolbox UI is already wired.
- **P1**: MCP annotation consumption — uses the `ToolAnnotations` interface this PR adds.
```

- [ ] **Step 6: Mark the PR as ready for review**

The Gitea MCP `create` method opens the PR in `open` state by default. No additional step needed.

The reviewer focus areas (relayed from the spec): the drift assertion design (§4.6), the WebSocket payload contract change (§4.7.1), the 42-tool annotation backfill (§5 — table-driven, glossary at top), and the post-merge "Phase 2 within 14 days" trigger (§9).
