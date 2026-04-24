# Built-in Tool Annotation Parity — Design Spec

**Date:** 2026-04-23
**Series:** P2 of three (P0 = MCP fail-open fix, shipped PR #15 · P1 = MCP annotation consumption, queued · **P2 = this**)
**Branch:** `feat/builtin-tool-annotations`
**Worktree:** `.worktrees/builtin-tool-annotations/`
**Off main at:** `55cbff3`

## 1. Purpose

Bring our 42 built-in tools to MCP annotation parity. Today the JSON schema (`server/data/schemas/tool-definitions.schema.json`) accepts only `name`, `description`, `parameters`, `riskTier` — none of the four MCP `ToolAnnotations` hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), no human display `title`, no first-class `category`, no `deprecated` marker. The audit (see §3 note) summarized the gap: **0/42 tools carry any of the 4 hint fields, 0/42 carry a title.**

This spec adds the fields, restructures the JSON catalog from category-keyed groups to a single flat array, and introduces a startup drift assertion that catches divergence between JSON `riskTier` and `commandRisk.RISK_TIERS`. It also fixes a single existing drift case (`generate_video` runtime tier).

P2 does **not** touch MCP tool handling — that's P1's scope. P2 also does **not** emit the new annotations to the LLM (decided after research; see §10).

## 2. Goals & non-goals

### Goals

- Add `annotations`, `title`, `category` (required), `deprecated` to the JSON schema. Backfill all 42 entries.
- Restructure the JSON catalog from `{ "core": [...], "ssh": [...], ... }` to `{ "tools": [ {...}, ... ] }`, sorted by `(category, name)`.
- Keep all per-category named exports in `toolDefs/index.ts` working (back-compat) by deriving them from the flat array — zero consumer-file changes in this PR.
- Delete `TOOL_CATEGORY_MAP` from `toolDisplay.ts`; rewrite `getCategoryForTool(name)` to look up the JSON entry.
- Fix the existing `generate_video` drift by bumping its `RISK_TIERS` runtime tier from `read` to `execute`.
- Add `assertNoToolTierDrift()` at server startup; throw before HTTP bind if any drift exists.
- Render `title || name` in toolbox UI (`ToolRow.tsx`) and the approval prompt card (`ChatMessage.tsx`).
- Render annotation badges (`RO`, `destructive`, `idempotent`, `open-world`) on each `ToolRow`.
- Add a deprecated subsection to the toolbox UI (no tool is actually marked deprecated yet).
- Annotations are **client-side only** — `formatToolForPrompt` continues to strip them; add an explicit code comment documenting the intentional strip.

### Non-goals

- **Phase 2 of the flatten** — dropping the per-category named exports from `toolDefs/index.ts`. Deferred to a follow-up PR after grep confirms no out-of-worktree consumers.
- **MCP tool annotations.** That's P1.
- **Emitting annotations to the LLM** via `formatToolForPrompt`. Research (see §3 note + §10) recommends client-side only based on industry practice (no major MCP client passes annotations to the model) plus token cost on the local 9B model.
- **Marking any tool deprecated.** The field lands as a registered schema concept; first real use case can land in a follow-up.
- **Approval prompt UI redesign** beyond the `title` swap.
- **Tool description rewrites.** Out of scope.

## 3. Background

The audit (see §3 note for full path while it lives) documented:
- JSON schema is `additionalProperties: false` with only 4 fields. Per-tool field coverage: 100% on the 4 existing fields, 0% on the 5 MCP-equivalent fields.
- The loader at `server/src/config/toolDefs/index.ts` already flattens to `ALL_TOOL_DEFINITIONS`; every consumer outside the loader uses the flat shape (`routes/toolbox.ts`, `chainPlanExtractor.ts`, `systemPrompt.ts`).
- One drift case exists today: `generate_video` is `execute` in JSON but `read` in `commandRisk.ts:158`'s `RISK_TIERS`. Runtime auto-approves a 2-15-minute GPU-eating tool that writes files to disk.
- `TOOL_CATEGORY_MAP` in `toolDisplay.ts` is a hand-coded override layer because the JSON's parent-key grouping doesn't match the UI's display buckets. This is a parity-test surface that has caught at least one drift.
- The LLM never sees `riskTier` — `formatToolForPrompt` strips it. No documented reason; behavior since the initial commit.

The structure decision (flat array vs parent-key grouping vs override-only) was researched separately. Summary: industry convention (VS Code, LangChain, MCP Registry, OpenAPI) is overwhelmingly flat-array + per-entry category. Bonobo's parent keys don't drive runtime behavior. **Recommendation: flat, in two phases.** Phase 1 (this PR) reshapes JSON + schema + loader, keeps named exports as `.filter()` views — zero consumer changes. Phase 2 (follow-up) drops the back-compat exports.

The LLM-emission decision was researched separately. Summary: MCP spec is silent on emission, no major client emits annotations to the model, native function-calling APIs have no annotation slot. **Recommendation: client-side only.**

> **Note on research artifacts:** four working briefs were produced during brainstorming and live at session-local paths: `/tmp/builtin-tool-metadata-audit.md` (the original audit), `/tmp/mcp-annotations-research.md` (MCP spec deep-dive), `/tmp/p2-category-structure-research.md` (flat vs grouped JSON), `/tmp/p2-llm-annotation-emission-research.md` (whether to send hints to the model). These will be cleaned up by the OS; the conclusions are captured in this spec's §3, §5, §10. If the underlying research is needed for a future audit it can be regenerated from the same sources.

## 4. Design

### 4.1 New JSON schema shape

`server/data/tool-definitions.json` becomes:

```json
{
  "$schema": "./schemas/tool-definitions.schema.json",
  "tools": [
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
    // ... 41 more entries, sorted by (category, name)
  ]
}
```

`server/data/schemas/tool-definitions.schema.json` rewrites the top-level shape:

```jsonc
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Tool Definitions",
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
        "name":        { "type": "string" },
        "title":       { "type": "string" },
        "category":    { "enum": ["shell", "fileIO", "codeSearch", "web", "memory", "download", "ssh", "system", "mcp", "agent"] },
        "description": { "type": "string" },
        "parameters":  { "type": "object" },
        "riskTier":    { "enum": ["read", "write", "execute", "destructive"] },
        "deprecated":  { "type": "boolean" },
        "annotations": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "readOnlyHint":    { "type": "boolean" },
            "destructiveHint": { "type": "boolean" },
            "idempotentHint":  { "type": "boolean" },
            "openWorldHint":   { "type": "boolean" }
          }
        }
      },
      "required": ["name", "title", "category", "description", "parameters", "riskTier"]
    }
  }
}
```

`category` is required because a tool with no category breaks UI bucketing. `title` is required because every tool gets one mechanical title backfilled. `deprecated` and `annotations` stay optional (omitted = field-default for downstream consumers).

The 10 enum values for `category` mirror the existing `TOOL_CATEGORIES` in `server/src/config/toolDisplay.ts`. The 17 current JSON parent keys fold into these 10 — `TOOL_CATEGORY_MAP`'s manual remappings become explicit per-entry values.

### 4.2 TypeScript types

`server/src/types/index.ts` extends `ToolDefinition`:

```ts
export type ToolCategory =
  | "shell" | "fileIO" | "codeSearch" | "web" | "memory"
  | "download" | "ssh" | "system" | "mcp" | "agent";

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition {
  name: string;
  title?: string;          // optional in TS for back-compat with MCP-derived tools (no JSON title)
  category?: ToolCategory; // optional in TS for same reason
  description: string;
  parameters: Record<string, unknown>;
  riskTier: RiskTier;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
}
```

The TS interface keeps `title` and `category` optional even though the JSON schema requires them — because `mcpToolAdapter.ts` produces `ToolDefinition` for MCP tools too, and those don't have a JSON entry. The schema enforces required-ness at JSON load time; the TS type is a superset.

### 4.3 Loader changes

`server/src/config/toolDefs/index.ts`:

```ts
import data from "../../../data/tool-definitions.json" with { type: "json" };
import type { ToolDefinition, ToolCategory } from "../../types/index.js";

const ALL: ToolDefinition[] = data.tools as ToolDefinition[];

export const ALL_TOOL_DEFINITIONS = ALL;

// Back-compat per-category named exports — derived from the flat array.
// PHASE 2: drop these once a grep confirms no consumers outside this file.
const byCategory = (cat: ToolCategory) => ALL.filter((t) => t.category === cat);
export const coreTools         = byCategory("shell");
export const fileIOTools       = byCategory("fileIO");
export const codeSearchTools   = byCategory("codeSearch");
export const webTools          = byCategory("web");
export const memoryTools       = byCategory("memory");
export const downloadTools     = byCategory("download");
export const sshTools          = byCategory("ssh");
export const systemTools       = byCategory("system");
export const mcpTools          = byCategory("mcp");
export const agentTools        = byCategory("agent");
```

The names of the back-compat exports map to the new category enum values. A grep at landing time confirms which names are actually imported elsewhere; any unused exports get pruned even within Phase 1.

### 4.4 `TOOL_CATEGORY_MAP` removal

`server/src/config/toolDisplay.ts` — delete `TOOL_CATEGORY_MAP`. Rewrite `getCategoryForTool(name)`:

```ts
export function getCategoryForTool(name: string): ToolCategory | undefined {
  return ALL_TOOL_DEFINITIONS.find((t) => t.name === name)?.category;
}
```

The existing parity test (`__tests__/config/toolDisplay.test.ts`) is reframed: instead of asserting bidirectional parity between `TOOL_CATEGORY_MAP` and the JSON, it now asserts every tool has a non-null category. The drift surface is gone.

### 4.5 `generate_video` drift fix

In `server/src/services/tools/commandRisk.ts:43`, change:

```ts
generate_video: "read",
```

to:

```ts
generate_video: "execute",
```

This is committed FIRST in the PR sequence so the drift assertion (added later) lands green. Migration impact: users see one approval prompt before video generation. Acceptable trade-off vs silent ~10-minute background work.

### 4.6 Drift assertion

New file `server/src/config/toolDefs/driftAssertion.ts`:

```ts
import { ALL_TOOL_DEFINITIONS } from "./index.js";
import { RISK_TIERS } from "../../services/tools/commandRisk.js";

/**
 * Throws if any tool's JSON `riskTier` disagrees with `commandRisk.RISK_TIERS[name]`.
 * Tools NOT in `RISK_TIERS` skip the check — that map is a sparse override, not an enumeration.
 * Called once from server entry before HTTP bind.
 */
export function assertNoToolTierDrift(): void {
  const drift: string[] = [];
  for (const def of ALL_TOOL_DEFINITIONS) {
    const runtime = RISK_TIERS[def.name];
    if (runtime === undefined) continue;
    if (runtime !== def.riskTier) {
      drift.push(`  ${def.name}: JSON=${def.riskTier} runtime=${runtime}`);
    }
  }
  if (drift.length > 0) {
    throw new Error(
      `Tool risk tier drift detected — JSON and commandRisk.RISK_TIERS disagree:\n${drift.join("\n")}\n` +
      `Fix one side or the other in server/data/tool-definitions.json or server/src/services/tools/commandRisk.ts.`
    );
  }
}
```

`server/src/index.ts` calls it before `app.listen()`. Server refuses to boot on drift. Error message names every drifted tool and points at both files.

### 4.7 `title` rendering

**Toolbox UI** — `src/components/settings/ToolRow.tsx`: row header becomes `tool.title || tool.name`. The `name` (snake_case identifier) renders as a small monospace badge below the title for developer readability. CSS adjustments minimal.

**Approval prompt** — `src/components/chat/ChatMessage.tsx`: approval card label uses `tool.title || tool.name`. Backend wires this through:
- `services/tools/toolExecutor.ts` `requestApproval()` accepts a new optional `displayName: string` argument.
- Callers (the regular path and the chain inner-call path at `chainExecutor.ts:127`) pass `def.title || def.name` when invoking.
- The WebSocket approval payload (`ws/approval/:convId` send) gets a `displayName` field; the frontend uses it when present, falling back to `name`.

### 4.8 Annotation badges (toolbox UI only)

`ToolRow.tsx` renders compact badges per annotation that's set true:
- `readOnlyHint: true` → "RO" badge (subtle/blue)
- `destructiveHint: true` → "destructive" badge (red)
- `idempotentHint: true` → "idempotent" badge (gray)
- `openWorldHint: true` → "open-world" badge (yellow)

Badge styles live in `ToolRow.module.css`. No new modal, no new panel.

### 4.9 `deprecated` rendering

`ToolRow.tsx` — `BuiltinToolsSection.tsx` partitions tools into "active" and "deprecated" groups. Deprecated tools render in a separate collapsible section at the bottom of the toolbox, dimmed.

`toolRouter.ts` — `selectToolsForMessage()` filters `deprecated: true` out of the LLM-visible list. Existing `<tool_call>` execution still works (`toolExecutor.ts` doesn't gate on deprecated).

No tool is actually marked deprecated in this PR. The infrastructure lands so the first real deprecation can be a one-line JSON edit.

### 4.10 `formatToolForPrompt` strip — explicit comment

`server/src/services/systemPrompt.ts` `formatToolForPrompt()`:

```ts
function formatToolForPrompt(t: ToolDefinition): { type: string; function: {...} } {
  return {
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
      // Intentional: `riskTier`, `annotations`, `title`, `category`, `deprecated` are
      // client-side only. See docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md §10
      // for the reasoning (industry-practice + local-model token-cost summary).
    },
  };
}
```

The comment exists to prevent re-litigation. The research brief is the durable reference if the comment alone is insufficient for a future reviewer.

## 5. Backfill values

Source: the audit's §4 inventory table (see §3 note for full path while it lives) is the starting point. Rules:

**Title rule (mechanical):** snake_case → "Title Case With Verb". Examples: `read_file` → "Read File", `exec_command` → "Run Shell Command", `ssh_run` → "Run Command Over SSH", `generate_video` → "Generate Video", `delegate_research` → "Delegate Research Task".

**Annotation rules (judgment):**

- `readOnlyHint: true` for tools that strictly read/list/search with no side effects: `read_file`, `read_terminal`, `search_code`, `find_files`, `search_code_structural`, `list_symbols`, `web_scrape`, `query_url`, `web_crawl`, `internet_search`, `search_web_index`, `search_memory`, `search_knowledge`, `search_tool_results`, `find_tool`, `discover_tools`, `ssh_list_connections`, `ssh_read_file`, `get_system_info`, `check_llama_updates`, `generate_network_diagram`, `analyze_image`. (~22 tools.)
- `readOnlyHint: false` everywhere else, including arg-aware tools (`exec_command`, `ssh_run`, `exec_script`) where the JSON tier is a *floor* not a ceiling.
- `destructiveHint` only meaningful when `readOnlyHint: false`. Default `false` for additive writes including `write_file` (overwrite is the user's intent in this codebase, not surprise data loss). True only for tools that genuinely irreversibly destroy: **none in the current 42**.
- `idempotentHint: true` for: `save_memory` (replaces by topic), `write_file` (PUT-style identical content), `get_system_info`, `ssh_list_connections`, `discover_tools`, `check_llama_updates`, `generate_network_diagram`, `find_tool`, all `search_*` tools (deterministic against the index at a given moment).
- `idempotentHint: false` for: `exec_command`, `exec_script`, `download_file`, `download_media`, `generate_video`, `web_scrape` (results vary), `internet_search`, `delegate_research`, `analyze_image` (model temperature).
- `openWorldHint: true` for tools that touch unbounded external systems: `web_scrape`, `query_url`, `web_crawl`, `internet_search`, `browse_web`, `download_file`, `download_media`, `delegate_research`, `connect_mcp_server`, `discover_tools` (returns external server data), and all 8 `ssh_*` tools. **~18 tools.**
- `openWorldHint: false` for local-only: `read_file`, `read_terminal`, `write_file`, `exec_command`, `exec_script`, `run_code` (sandboxed), `generate_video` (local GPU on melmbox — debatable, but not "open world" in the spec's web-search sense), `analyze_image` (uses local Ollama by default), all memory/code-search/file tools.

**Procedure:** the backfill commit produces a single `tool-definitions.json` rewrite. Reviewers push back on individual annotation choices in PR comments. The schema enum + drift assertion catch structural mistakes; semantic mistakes are caught by review.

**Effort:** ~1.5–2 hours for 42 careful entries. The audit table cuts this in half.

## 6. PR / commit shape

**Worktree:** `.worktrees/builtin-tool-annotations/`
**Branch:** `feat/builtin-tool-annotations`

**Commits (estimated 6–7):**

1. `fix(commandRisk): bump generate_video to execute (resolve drift)` — single-line runtime tier fix. Lands FIRST so the drift assertion can pass when it lands.
2. `refactor(toolDefs): flatten tool-definitions.json to single tools array` — JSON shape change + schema rewrite + loader change + delete `TOOL_CATEGORY_MAP`. Largest mechanical churn.
3. `feat(toolDefs): add title/category/deprecated/annotations to schema` — schema delta + TypeScript types. JSON file unchanged in this commit (still validates against the existing required fields; new fields are additive optional except `title`/`category`/`riskTier` which were already required or are about to be backfilled in commit 4).
4. `feat(toolDefs): backfill annotations + titles + categories for all 42 tools` — the big diff; the careful authoring.
5. `feat(server): add tool-tier drift assertion at startup` — `driftAssertion.ts` + wire into `index.ts` + tests.
6. `feat(ui): render tool title + annotation badges in toolbox; deprecated subsection; title in approval prompt` — frontend changes (`ToolRow.tsx`, `BuiltinToolsSection.tsx`, `ChatMessage.tsx`, CSS, optional WebSocket payload extension).
7. `docs: CLAUDE.md + formatToolForPrompt strip comment` — CLAUDE.md updates for new fields, `services/systemPrompt.ts` comment per §4.10.

Commits 2 and 3 may end up swapped or merged depending on what's needed to keep tests green at each step (the schema rewrite in 2 might require the new field definitions from 3 to be present first). The reviewer can expect either order.

## 7. Testing

Three test surfaces:

1. **Schema validation smoke test** in `server/src/__tests__/config/toolDefs/index.test.ts` (extend or create): load `tool-definitions.json`, validate against `tool-definitions.schema.json`, expect 0 errors. Catches malformed entries on every PR. Uses `ajv` if not already a dep, else a Bun-native validator.

2. **Drift assertion test** in `server/src/__tests__/config/toolDefs/driftAssertion.test.ts` (new):
   - **Real-data path:** call `assertNoToolTierDrift()` against the actual ALL_TOOL_DEFINITIONS + RISK_TIERS — passes silently after `generate_video` fix.
   - **Synthetic drift:** with a mocked `ALL_TOOL_DEFINITIONS` and `RISK_TIERS`, inject a fake tool in both with mismatched tiers, assert `throw` with expected error message format.
   - **Edge case:** tools missing from `RISK_TIERS` skip the check (assertion does not fire).

3. **Display test reframing** in `server/src/__tests__/config/toolDisplay.test.ts`: `getCategoryForTool` reads from `ALL_TOOL_DEFINITIONS`. Existing parity assertions become trivially true; reframe to "every tool in `ALL_TOOL_DEFINITIONS` has a non-null `category`."

Frontend tests: snapshot tests on `ToolRow.tsx` (if any) need updating. No new frontend test infrastructure.

**Acceptance:** record the baseline (`bun test` whole-suite pass/fail count) at the START of implementation in this worktree off post-P0 main (`55cbff3`); end state is `+N passes` matching the count of new `it()` blocks added across tasks, with `0 new failures` vs that recorded baseline. Same flakiness window as P0 — the full suite has ~3-test variance from pre-existing parallel-runner pollution; verify any "regression" via stash-comparison before treating it as real.

## 8. Migration impact

- **Users:** one extra approval prompt the next time they generate a video. No other user-visible behavior change.
- **Operators / CI:** server now refuses to boot if JSON `riskTier` and `RISK_TIERS` disagree. Initial state passes (after commit 1 fix). Future drift requires explicit fix-or-revert.
- **Downstream code:** zero. All consumers of `toolDefs/index.ts` keep working via the back-compat per-category exports. `getCategoryForTool` swaps internals only.

## 9. Out-of-scope follow-ups

- **Phase 2 of the flatten** — drop the per-category named exports from `toolDefs/index.ts`. Lands in a tiny follow-up after a cross-worktree grep.
- **Real deprecations** — once a tool needs to go away, the JSON edit is one line; no code change required.
- **MCP tool annotations (P1)** — separate spec, separate PR. P1's display-tier work in `mcpToolAdapter.ts` will likely use the `ToolAnnotations` interface this spec adds.
- **Emitting annotations to the LLM** — punted to "if a future eval shows a selection-quality lift." Reasoning summarized in §10.
- **Approval prompt UI redesign** — beyond the title swap, no changes here. A follow-up could surface annotation badges in the prompt too.

## 10. Why client-side only (annotations)

Synthesized from the LLM-emission research artifact (see §3 note):

- **MCP spec is silent** on whether annotations should be emitted to the model. The fields are defined as untrusted hints for *clients*.
- **No major MCP client emits them.** VS Code Copilot, Claude Code, ChatGPT Apps SDK all use annotations for client-side concerns only (UI badges, parallel-execution scheduling, confirmation skipping). Cursor, Cline, Continue have no documented passthrough.
- **Native function-calling APIs have no annotation slot.** OpenAI/Anthropic `function: {name, description, parameters}` is closed. Emitting would only work in our XML mode — would split behavior between bonobo's two execution paths.
- **Token cost matters.** Local 9B model + the existing context-compaction stack exists *because* prompt bloat hurts. ~50–150 tokens per round × every conversation isn't free.
- **Precedent.** `riskTier` already gets stripped from the LLM-visible payload since the initial commit. Same logic applies to annotations.

The cost of the wrong choice here is low — if a future eval shows the model selects tools better with annotation hints in the prompt, flipping the strip in `formatToolForPrompt` is a one-line change. Starting client-side keeps the smaller surface and matches the wider ecosystem.
