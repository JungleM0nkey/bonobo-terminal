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
        "category":    { "enum": ["shell", "file_io", "code_search", "web", "memory", "media", "ssh", "system", "mcp_agents", "meta"] },
        "description": { "type": "string" },
        "parameters":  { "type": "object" },
        "riskTier":    { "enum": ["read", "write", "execute", "destructive"] },
        "deprecated":  { "type": "boolean" },
        "annotations": {
          "type": "object",
          "additionalProperties": true,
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

**`additionalProperties: true` on the `annotations` block is intentional** — MCP `ToolAnnotations` is an explicitly-extensible vocabulary in the spec. A future MCP rev (e.g. `costHint`, `experimentalHint`) must not break our schema validation. Annotation badges in the UI iterate the four known fields; unknown future hints pass through silently.

The 10 enum values are **the actual `TOOL_CATEGORIES.id` values from `server/src/config/toolDisplay.ts`**, snake_case verbatim. (An earlier draft of this spec used a different camelCase set — that was wrong; the corrected set matches existing UI labels.) The current JSON parent keys (different from these — `core`, `codeSearch`, `web`, `subAgent`, etc.) fold into these 10 via the existing `TOOL_CATEGORY_MAP`'s mapping. Per-entry `category` values come straight from `TOOL_CATEGORY_MAP`'s right-hand side.

### 4.2 TypeScript types

`server/src/types/index.ts` extends `ToolDefinition`:

```ts
export type ToolCategory =
  | "shell" | "file_io" | "code_search" | "web" | "memory"
  | "media" | "ssh" | "system" | "mcp_agents" | "meta";

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  // Open by design — MCP annotation vocabulary is extensible. Unknown future
  // hints flow through unchanged.
  [key: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  title?: string;          // optional in TS so mcpToolAdapter can omit when MCP server provides no `tool.title`.
  category?: ToolCategory; // optional in TS so mcpToolAdapter can produce "mcp_agents"-categorised tools without redefining the type.
  description: string;
  parameters: Record<string, unknown>;
  riskTier: RiskTier;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
}
```

The TS interface keeps `title` and `category` optional even though the JSON schema requires them — because `mcpToolAdapter.ts` produces `ToolDefinition` for MCP tools too, and the MCP `tool.title` is itself optional per the MCP spec. The schema enforces required-ness at JSON load time; the TS type is a superset. **Frontend code that needs to render a label MUST go through a centralised helper** `displayLabel(tool: ToolDefinition): string` in `src/utils/toolDisplay.ts` (new file, ~3 lines: `tool.title || tool.name`). This prevents fallback-chain divergence across `ToolRow.tsx`, the approval card, and any future surface.

### 4.3 Loader changes

`server/src/config/toolDefs/index.ts`:

```ts
import data from "../../../data/tool-definitions.json" with { type: "json" };
import type { ToolDefinition, ToolCategory } from "../../types/index.js";

const ALL: ToolDefinition[] = data.tools as ToolDefinition[];

export const ALL_TOOL_DEFINITIONS = ALL;

// Back-compat per-bucket named exports — derived from the flat array.
// These mirror the EXISTING export names (CORE_TOOL_DEFINITIONS, WEB_TOOLS, etc.)
// so that the only out-of-loader consumer (chainPlanExtractor.ts) keeps working
// via its `Object.values(toolDefs)` pattern. Names intentionally map to the
// existing JSON parent keys, which are coarser than the new `category` enum;
// the filter predicates handle the fan-in.
//
// PHASE 2: drop these and update chainPlanExtractor.ts to import ALL_TOOL_DEFINITIONS
// directly. See §9 follow-ups.
const byCategory = (cat: ToolCategory) => ALL.filter((t) => t.category === cat);

export const CORE_TOOL_DEFINITIONS = ALL.filter((t) =>
  t.category === "shell" || t.category === "file_io" || t.category === "memory" || t.category === "web"
).filter((t) => ["exec_command", "exec_script", "read_terminal", "read_file", "write_file", "web_scrape", "query_url", "save_memory", "search_memory", "run_code"].includes(t.name));
export const MEMORY_TOOLS         = byCategory("memory");
export const RUN_CODE_TOOLS       = ALL.filter((t) => t.name === "run_code");
export const META_TOOLS           = byCategory("meta");
export const CODE_SEARCH_TOOLS    = byCategory("code_search");
export const WEB_TOOLS            = ALL.filter((t) => t.category === "web" && t.name !== "search_knowledge");
export const TOOL_RESULT_TOOLS    = ALL.filter((t) => t.name === "search_tool_results");
export const DOWNLOAD_TOOLS       = ALL.filter((t) => t.name === "download_file" || t.name === "download_media");
export const SSH_TOOLS            = byCategory("ssh");
export const SYSTEM_INFO_TOOLS    = ALL.filter((t) => t.name === "get_system_info");
export const LLAMA_UPDATE_TOOLS   = ALL.filter((t) => t.name === "check_llama_updates");
export const BROWSER_TOOLS        = ALL.filter((t) => t.name === "browse_web");
export const VIDEO_TOOLS          = ALL.filter((t) => t.name === "generate_video");
export const DIAGRAM_TOOLS        = ALL.filter((t) => t.name === "generate_network_diagram");
export const MCP_TOOLS            = ALL.filter((t) => t.name === "discover_tools" || t.name === "connect_mcp_server");
export const KNOWLEDGE_TOOLS      = ALL.filter((t) => t.name === "search_knowledge");
export const SUB_AGENT_TOOLS      = ALL.filter((t) => t.name === "analyze_image");
export const RESEARCH_AGENT_TOOLS = ALL.filter((t) => t.name === "delegate_research");
export const DEVIANTART_TOOLS: ToolDefinition[] = [];  // empty placeholder retained for back-compat
export const YOUTUBE_TOOLS:    ToolDefinition[] = [];  // empty placeholder retained for back-compat
```

Names match the **existing** loader exports verbatim (`CORE_TOOL_DEFINITIONS`, `WEB_TOOLS`, …) — these mirror the JSON parent-key buckets, which differ from the new `category` enum. The filter predicates use a mix of `category ===` and explicit `name in [...]` to faithfully reproduce today's grouping. The cost is some duplication of tool names in the loader; the benefit is `chainPlanExtractor.ts:6` keeps working unchanged via `Object.values(toolDefs)`.

A grep at PR-author time confirms whether any other file imports these names; unused exports get pruned in this PR even within Phase 1. `chainPlanExtractor.ts` remains the only known consumer.

### 4.4 `TOOL_CATEGORY_MAP` removal

`server/src/config/toolDisplay.ts` — delete `TOOL_CATEGORY_MAP`. Rewrite `getCategoryForTool(name)`:

```ts
export function getCategoryForTool(name: string): ToolCategoryDef {
  const def = ALL_TOOL_DEFINITIONS.find((t) => t.name === name);
  const categoryId = def?.category ?? "system";
  return CATEGORY_MAP[categoryId] ?? CATEGORY_MAP["system"]!;
}
```

**Critical: return type stays `ToolCategoryDef` (object with `id`/`label`/`order`), not `string` enum.** `routes/toolbox.ts:55-65` calls `getCategoryForTool(t.name)` then accesses both `.id` and `.label`. Changing to `ToolCategory` enum would silently break that caller. The internal lookup is what changes (no longer reads `TOOL_CATEGORY_MAP`); the contract is preserved.

The existing parity test (`__tests__/config/toolDisplay.test.ts`) is reframed: instead of asserting bidirectional parity between `TOOL_CATEGORY_MAP` and the JSON, it now asserts every tool has a non-null `category` in the JSON. The drift surface is gone.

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
import type { RiskTier, ToolDefinition } from "../../types/index.js";
import { log } from "../../utils/logger.js";  // existing structured logger

/**
 * Throws if any tool's JSON `riskTier` disagrees with `commandRisk.RISK_TIERS[name]`.
 * Tools NOT in `RISK_TIERS` skip the check — that map is a sparse override, not an enumeration.
 * Called once from server entry before HTTP bind.
 *
 * Parameters default to the production module-level constants; tests pass synthetic
 * arrays directly so no module-mocking is required.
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

  log.fatal({ event: "tool_tier_drift", drifted: drift });
  const lines = drift.map((d) => `  ${d.tool}: JSON=${d.json} runtime=${d.runtime}`).join("\n");
  throw new Error(
    `Tool risk tier drift detected — JSON and commandRisk.RISK_TIERS disagree:\n${lines}\n` +
    `Fix one side or the other in server/data/tool-definitions.json or server/src/services/tools/commandRisk.ts.\n` +
    `(For local triage only — never in production: BONOBO_SKIP_TIER_DRIFT_CHECK=1 bun run dev:server)`,
  );
}
```

**Caller in `server/src/index.ts` (before `app.listen()`):**

```ts
try {
  assertNoToolTierDrift();
} catch (err) {
  if (process.env.NODE_ENV !== "production" && process.env.BONOBO_SKIP_TIER_DRIFT_CHECK === "1") {
    log.warn({ event: "tool_tier_drift_skipped" }, "Drift check bypassed via env var (dev only)");
  } else {
    process.stderr.write(`\n${(err as Error).message}\n\n`);
    process.exit(78);  // EX_CONFIG (sysexits.h) — distinguishes config error from generic crash.
  }
}
```

**Operational properties:**

- **Exit code 78** — sysexits.h `EX_CONFIG`. Lets supervisors (`systemd`, `bun --watch`, Docker `restart=always`) distinguish "tool config is wrong" from "process crashed." Worth pattern-matching in `GET /api/llama/status`-style health surfaces if relevant in a follow-up.
- **Structured `log.fatal` event** — uses the existing logger; the `event: "tool_tier_drift"` tag is grep-able.
- **Escape hatch only in non-production** — `BONOBO_SKIP_TIER_DRIFT_CHECK=1` is honoured ONLY when `NODE_ENV !== "production"`. The error message itself documents this so a stuck developer sees the workaround inline. Production CI must never set the var.
- **Server refuses to boot on drift in production.** This is the right posture: a 1-second fail-fast at boot beats 1000 silent missed-prompt incidents in steady-state.

### 4.7 `title` rendering

**Toolbox UI** — `src/components/settings/ToolRow.tsx`: row header becomes `displayLabel(tool)` (the helper from §4.2). The `name` (snake_case identifier) renders as a small monospace badge below the title for developer readability. CSS adjustments minimal.

**Approval prompt** — `src/components/chat/ChatMessage.tsx`: approval card label uses `displayLabel`. Backend wires this through (see §4.7.1 below).

### 4.7.1 WebSocket approval wire-format change

**New optional field on the approval payload sent over `ws/approval/:convId`:**

```ts
// Existing payload (preserved):
{ id: string, name: string, arguments: Record<string, unknown>, riskTier: RiskTier, ... }

// Added (this PR):
displayName?: string  // Optional. The frontend's preferred render label.
```

**Backward compatibility:** The field is optional. Existing serializers/parsers that ignore unknown keys (the default Zod posture, the default `JSON.parse`) keep working. Bonobo's `shared-schemas` workspace currently does not Zod-validate this payload (verified at PR-author time); if that changes in a future PR, `displayName` joins the schema as `.optional()`.

**Fallback chain (frontend, single source of truth in `src/utils/displayLabel.ts`):**

```ts
export function displayLabel(payload: { displayName?: string; name: string }, tool?: { title?: string; name: string }): string {
  return payload.displayName ?? tool?.title ?? payload.name;
}
```

Used in BOTH `ChatMessage.tsx` (regular approval) AND the chain inner-call modal at `chainPlanExtractor.ts`-driven approvals. No copy-paste of the fallback expression.

**Backend wire-up:**
- `services/tools/toolExecutor.ts` `requestApproval()` gains a 5th optional argument: `displayName?: string`.
- Callers populate it from `def.title` when the `ToolDefinition` is in hand. The regular path at `toolExecutor.ts:75-90` already has `def`. The chain inner-call path at `chainExecutor.ts:127` looks up the binding by name; pass `bindingDef.title`.
- WebSocket send-side serialiser (whatever currently formats the `requestApproval` outbound message) appends `displayName` only when truthy.

**Forward / backward compat scenarios:**
- **Old frontend + new backend:** payload has `displayName`; old frontend's parser ignores unknown key; renders `name` as before. Safe.
- **New frontend + old backend:** payload omits `displayName`; new frontend's helper falls through to `tool?.title ?? name`. Safe.
- **Stale browser tab during deploy:** same as old-frontend case. Safe.

**CLAUDE.md update:** the SSE event types section currently lists `tool_calls` / `tool_executing` / `tool_result` payload shapes. Add a one-line note that `requestApproval` outbound messages may include `displayName?: string` for human-readable labels.

**E2E test:** add one Playwright case to `tests/e2e/` that triggers an approval prompt for a tool with a known title (e.g. `exec_command` → "Run Shell Command"), asserts the approval modal renders the human label and the snake_case name appears as a sub-badge.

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

### Glossary (strict MCP definitions — apply these literally)

- **`readOnlyHint`** — tool produces NO observable side effect on any system. (Tightest definition: even appending a log line on the server side technically violates this; in practice we tolerate observability side effects, but anything that mutates persistent state is `false`.)
- **`destructiveHint`** — tool may IRREVERSIBLY remove or corrupt data. Only meaningful when `readOnlyHint: false`.
- **`idempotentHint`** — executing twice with identical args produces identical outputs AND identical side effects. Mtime changes, log-noise increments, retry counters all DISQUALIFY a tool from idempotent. Be conservative — default to `false` if unsure.
- **`openWorldHint`** — tool reaches an unbounded external system (web, third-party API, remote host). **If a tool has a remote-fallback path that may activate, the hint is `true`** — the worst-case path is what matters.

### Title rule (mechanical)

snake_case → "Title Case With Verb". Examples: `read_file` → "Read File", `exec_command` → "Run Shell Command", `ssh_run` → "Run Command Over SSH", `generate_video` → "Generate Video", `delegate_research` → "Delegate Research Task".

### Annotation values (per glossary, ~42 tools)

**`readOnlyHint: true`** — strict read/list/search with no side effects. ~22 tools: `read_file`, `read_terminal`, `search_code`, `find_files`, `search_code_structural`, `list_symbols`, `web_scrape`, `query_url`, `web_crawl`, `internet_search`, `search_web_index`, `search_memory`, `search_knowledge`, `search_tool_results`, `find_tool`, `discover_tools`, `ssh_list_connections`, `ssh_read_file`, `get_system_info`, `check_llama_updates`, `generate_network_diagram`, `analyze_image`.

**`readOnlyHint: false`** — everything else, including arg-aware tools (`exec_command`, `ssh_run`, `exec_script`) where the JSON tier is a *floor* not a ceiling.

**`destructiveHint`** — only meaningful when `readOnlyHint: false`. Default `false` for additive writes including `write_file` (overwrite is the user's intent in this codebase, not surprise data loss). **True for none of the current 42 tools.** (`exec_command` and `ssh_run` *can* run `rm -rf` per arg, but the JSON-level hint is the static class — the runtime risk-tier escalation in `commandRisk.ts` already catches the dynamic case.)

**`idempotentHint: true`** — repeat with identical args yields identical effects, no log noise, no mtime tick. Per glossary: `get_system_info`, `ssh_list_connections`, `discover_tools`, `check_llama_updates`, `generate_network_diagram`, `find_tool`, `search_memory`, `search_code`, `search_code_structural`, `find_files`, `list_symbols`, `search_web_index`, `search_tool_results`. (Note: web `search_*` tools are NOT idempotent — index moves under us.)

**`idempotentHint: false`** — anything that accumulates, randomises, or touches mtime/log: `exec_command`, `exec_script`, `ssh_run`, `ssh_script`, `download_file`, `download_media`, `generate_video`, `web_scrape` (results vary by remote state), `internet_search`, `delegate_research`, `analyze_image` (model temperature), **`write_file`** (mtime changes even with identical content — caught by build watchers), **`save_memory`** (topic dedup is LLM-derived, not content-addressed; topics may collide and the second call appends a new memory next to the first).

**`openWorldHint: true`** — touches unbounded external system, OR has a fallback that does. ~19 tools (one more than earlier draft): `web_scrape`, `query_url`, `web_crawl`, `internet_search`, `browse_web`, `download_file`, `download_media`, `delegate_research`, `connect_mcp_server`, `discover_tools` (returns external MCP server data), all 8 `ssh_*`, **`analyze_image`** (per-glossary fallback rule — the service falls back to a remote vision API per `services/agents/visionAgent.ts`).

**`openWorldHint: false`** — strictly local: `read_file`, `read_terminal`, `write_file`, `exec_command` (local shell — privileged, but local), `exec_script` (same), `run_code` (sandboxed), **`generate_video`** (verdict: false — the workflow runs on melmbox over private LAN, the GPU is local infrastructure, and outputs are deterministic given the same prompt+seed; "remote on melmbox" doesn't make this open-world in the MCP-spec sense of "internet/third-party"), `save_memory`, `search_memory`, `search_knowledge`, `search_code`, `search_code_structural`, `find_files`, `list_symbols`, `find_tool`, `call_tool`, `exec_tool_chain` (the chain itself is local; inner tool calls determine actual blast radius), `add_script_to_project`, `search_web_index` (queries a local Meilisearch index over private LAN — same reasoning as generate_video), `search_tool_results`, `get_system_info`, `check_llama_updates` (probes a private Gitea/repo for new builds — local network), `generate_network_diagram`.

**Procedure:** the backfill commit produces a single `tool-definitions.json` rewrite. Reviewers push back on individual annotation choices in PR comments. The schema enum + drift assertion catch structural mistakes; the glossary above pins the semantic rules so review focuses on edge cases, not semantic debate.

**Effort:** ~1.5–2 hours for 42 careful entries. The audit table + this glossary cut this materially.

## 6. PR / commit shape

**Worktree:** `.worktrees/builtin-tool-annotations/`
**Branch:** `feat/builtin-tool-annotations`

**Commits (estimated 7):**

1. `fix(commandRisk): bump generate_video to execute (resolve drift)` — single-line runtime tier fix. Lands FIRST so the drift assertion can pass when it lands.
2. `refactor(toolDefs): flatten tool-definitions.json to single tools array` — JSON shape change + schema rewrite + loader change + delete `TOOL_CATEGORY_MAP`. Largest mechanical churn.
3. `feat(toolDefs): add title/category/deprecated/annotations to schema` — schema delta + TypeScript types + `displayLabel` helper. JSON file unchanged in this commit (still validates against the existing required fields; new fields are additive optional except `title`/`category`/`riskTier` which were already required or are about to be backfilled in commit 4).
4. `feat(toolDefs): backfill annotations + titles + categories for all 42 tools` — the big diff; the careful authoring.
5. `feat(server): add tool-tier drift assertion at startup` — `driftAssertion.ts` + wire into `index.ts` + tests. **This commit also includes a regression test that asserts `RISK_TIERS.generate_video === "execute"`** so any future revert of commit 1 fails CI before it can land.
6. `feat(ui): render tool title + annotation badges in toolbox; deprecated subsection; title in approval prompt` — frontend changes (`ToolRow.tsx`, `BuiltinToolsSection.tsx`, `ChatMessage.tsx`, `displayLabel.ts`, CSS, WebSocket payload `displayName` extension per §4.7.1).
7. `docs: CLAUDE.md + formatToolForPrompt strip comment` — CLAUDE.md updates for new fields and the `requestApproval` `displayName` field, `services/systemPrompt.ts` comment per §4.10.

Commits 2 and 3 may end up swapped or merged depending on what's needed to keep tests green at each step (the schema rewrite in 2 might require the new field definitions from 3 to be present first). The reviewer can expect either order.

**Merge style: squash-merge required.** The 7 commits are scaffolding for review. Per-commit revertability is NOT a guarantee of this PR — the regression test in commit 5 is the safety net for the `generate_video` tier coupling. If the team's convention is merge-with-history instead, the regression test still suffices.

## 7. Testing

Six test surfaces:

1. **Schema validation smoke test** in `server/src/__tests__/config/toolDefs/index.test.ts` (extend or create): load `tool-definitions.json` through the **same loader path as production** (`with { type: "json" }`, not `readFileSync + JSON.parse`), validate against `tool-definitions.schema.json`. Expect 0 errors. Catches malformed entries AND loader-specific edge cases (e.g. JSON-with-comments, BOM handling). Uses `ajv` if not already a dep, else a Bun-native validator.

2. **Drift assertion test** in `server/src/__tests__/config/toolDefs/driftAssertion.test.ts` (new). Function is parameterised per §4.6 — no module mocking needed:
   - **Real-data path:** `assertNoToolTierDrift()` (defaults) — passes silently after `generate_video` fix.
   - **Synthetic drift:** `assertNoToolTierDrift([{ name: "x", riskTier: "read", ... }], { x: "execute" })` — assert throw + error message contains the tool name + format `"x: JSON=read runtime=execute"`.
   - **Edge case:** `assertNoToolTierDrift([{ name: "y", riskTier: "read", ... }], {})` — assertion does NOT fire (tool missing from RISK_TIERS skips).
   - **`generate_video` regression guard:** `expect(RISK_TIERS.generate_video).toBe("execute")` — fails CI if commit 1's runtime fix is reverted.

3. **Display test reframing** in `server/src/__tests__/config/toolDisplay.test.ts`: `getCategoryForTool` returns `ToolCategoryDef`; assert every tool in `ALL_TOOL_DEFINITIONS` returns a non-default category (i.e. its category isn't silently falling through to `"system"`).

4. **JSON sort-order test** (new, in same file as #1): assert the JSON's `tools` array is in `(category, name)` order. Regenerate-and-compare avoids ordering drift on the first careless commit.

   ```ts
   it("tool-definitions.json is sorted by (category, name)", () => {
     const tools = (data.tools as Array<{name: string; category: string}>);
     const sorted = [...tools].sort((a, b) =>
       a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
     );
     expect(tools.map((t) => `${t.category}:${t.name}`)).toEqual(
       sorted.map((t) => `${t.category}:${t.name}`)
     );
   });
   ```

5. **`formatToolForPrompt` client-only strip test** (new, in `server/src/__tests__/services/systemPrompt.test.ts` or similar): promotes the §4.10 comment to enforced behaviour.

   ```ts
   it("formatToolForPrompt strips client-only fields", () => {
     const out = formatToolForPrompt({
       name: "x", title: "X", category: "shell", description: "...",
       parameters: {}, riskTier: "execute", deprecated: false,
       annotations: { readOnlyHint: true, destructiveHint: true,
                       idempotentHint: false, openWorldHint: true },
     });
     expect(out.function).not.toHaveProperty("annotations");
     expect(out.function).not.toHaveProperty("title");
     expect(out.function).not.toHaveProperty("category");
     expect(out.function).not.toHaveProperty("riskTier");
     expect(out.function).not.toHaveProperty("deprecated");
   });
   ```

6. **Approval `displayName` e2e test** (new, in `tests/e2e/`): trigger an approval prompt for a tool with a known title (e.g. `exec_command` → "Run Shell Command"), assert the modal renders the human label, assert the snake_case name appears as a sub-badge.

Frontend unit tests: snapshot tests on `ToolRow.tsx` (if any) need updating to expect title-rendered output.

**Acceptance:** record the baseline (`bun test` whole-suite pass/fail count) at the START of implementation in this worktree off post-P0 main (`55cbff3`); end state is `+N passes` where N is the count of new `it()` blocks added across tasks (target: ~10 new assertions across the six surfaces above), with `0 new failures` vs that recorded baseline. Same flakiness window as P0 — the full suite has ~3-test variance from pre-existing parallel-runner pollution; verify any "regression" via stash-comparison before treating it as real.

## 8. Migration impact

- **Users:** one extra approval prompt the next time they generate a video. No other user-visible behavior change.
- **Operators / CI:** server now refuses to boot if JSON `riskTier` and `RISK_TIERS` disagree. Initial state passes (after commit 1 fix). Future drift requires explicit fix-or-revert.
- **Downstream code:** zero. All consumers of `toolDefs/index.ts` keep working via the back-compat per-category exports. `getCategoryForTool` swaps internals only.

## 9. Out-of-scope follow-ups

- **Phase 2 of the flatten** — drop the per-category named exports from `toolDefs/index.ts` and update `chainPlanExtractor.ts:6` to import `ALL_TOOL_DEFINITIONS` directly. **Trigger: PR filed within 14 days of this PR's merge.** Cross-worktree grep happens before opening Phase 2; if a new consumer turns up the deferral extends.
- **Type split for builtin vs MCP `ToolDefinition`** (Fowler F-2 from the spec panel review): `BuiltinToolDefinition` (title + category required) vs `McpToolDefinition` (both optional). Improves correctness of every consumer that mixes the two but needs careful migration. Defer to a follow-up if it would balloon scope; the `displayLabel` helper from §4.2 absorbs most of the practical pain in the meantime.
- **Real deprecations** — once a tool needs to go away, the JSON edit is one line; no code change required.
- **MCP tool annotations (P1)** — separate spec, separate PR. P1's display-tier work in `mcpToolAdapter.ts` will use the `ToolAnnotations` interface this spec adds.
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
