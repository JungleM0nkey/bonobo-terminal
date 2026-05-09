# Phase 0 — Categorization (data only, no user-visible change)

**Feature spec reference:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` §4.1, §4.3, §4.7, §6 Phase 0
**Exit criteria:** P0-T1, P0-T2, P0-T3 all `done`; every inlined AC below confirmed.
**Estimated effort:** 2–3 hours (feature spec §6).
**Commit strategy:** one conventional-commit per task on branch `feat/toolbox-redesign`.
**Parallelism note:** P0-T1 and P0-T2 are independent. Two sessions can work them simultaneously. P0-T3 then depends on both.

---

## P0-T1 — Create `server/src/config/toolDisplay.ts`

**Deliverables (file-level, concrete):**

- CREATE `server/src/config/toolDisplay.ts` per feature spec §4.3 containing:
  - `ToolCategoryDef` interface (`id: string; label: string; order: number`).
  - `TOOL_CATEGORIES: ToolCategoryDef[]` — 10 categories (feature spec §4.1 table):
    1. `shell` — "Shell & Code Execution"
    2. `file_io` — "File I/O"
    3. `code_search` — "Code Search"
    4. `web` — "Web & Research"
    5. `memory` — "Memory & Knowledge"
    6. `media` — "Media & Video"
    7. `ssh` — "SSH & Remote"
    8. `system` — "System & Diagnostics"
    9. `mcp_agents` — "MCP & Agents"
    10. `meta` — "Meta Tools"
  - `TOOL_CATEGORY_MAP: Record<string, string>` — 42 entries per feature spec §9 appendix (the full tool→category mapping).
  - `getCategoryForTool(name: string): ToolCategoryDef` — fallback to `"system"` category for unknown names.
  - `Availability` type (`"always" | "triggered" | "conditional" | "discoverable"`).
  - `computeAvailability(name: string): Availability`:
    - returns `"always"` if `ALWAYS_ON_TOOL_NAMES.has(name)` (import from `../services/tools/toolRouter.js`)
    - returns `"discoverable"` if `DISCOVERABLE_TOOL_NAMES.has(name)` (same import)
    - returns `"conditional"` if name is in `CONDITIONAL_TOOL_NAMES` (local Set, currently just `"analyze_image"`)
    - returns `"triggered"` otherwise
  - `computeToggleable(availability: Availability): boolean` — returns `availability !== "always"`.
  - `getToolTokenCost(name: string): number` — module-level lazy-cached `Map<string, number>` computed from `JSON.stringify({name, description, parameters})`.length / 4, rounded up.

**Acceptance criteria (inlined from feature spec §7.1):**

- (No AC directly asserts this file's existence; AC-B1 and AC-B14 in P0-T3 cover the behavior.)
- Informal check: file compiles cleanly (`cd server && bun run typecheck` passes).

**Verification commands:**
```bash
cd server && bun run typecheck
```

**blockedBy:** —
**Blocks:** P0-T3, all of P1.

**Notes / gotchas (from Rev-3 spec review):**
- `ALL_TOOL_DEFINITIONS` does not exist yet; it's added in P0-T2. This file IMPORTS from it (for `getToolTokenCost`), so P0-T2 must be merged first OR the two tasks must be coordinated. Safer: start P0-T2 first, or implement `getToolTokenCost` inside P0-T1 using a forward-declared import that doesn't resolve until both land.
- `computeAvailability` imports `ALWAYS_ON_TOOL_NAMES` (exported at `toolRouter.ts:31`) and `DISCOVERABLE_TOOL_NAMES` (exported at `toolRouter.ts:35`). Verified both are exported.
- `TOOL_CATEGORY_MAP` is a flat keyed-by-name map — do not nest by category. One entry per tool name.

---

## P0-T2 — Add `ALL_TOOL_DEFINITIONS` aggregate

**Deliverables:**

- EDIT `server/src/config/toolDefs/index.ts` to ADD the aggregate export at the end of the file:

```typescript
const _ALL_GROUPS: (ToolDefinition[] | undefined)[] = [
  CORE_TOOL_DEFINITIONS, MEMORY_TOOLS, RUN_CODE_TOOLS, META_TOOLS,
  CODE_SEARCH_TOOLS, WEB_TOOLS, TOOL_RESULT_TOOLS, DOWNLOAD_TOOLS,
  DEVIANTART_TOOLS, YOUTUBE_TOOLS, SSH_TOOLS, SYSTEM_INFO_TOOLS,
  LLAMA_UPDATE_TOOLS, BROWSER_TOOLS, VIDEO_TOOLS, DIAGRAM_TOOLS,
  MCP_TOOLS, KNOWLEDGE_TOOLS, SUB_AGENT_TOOLS, RESEARCH_AGENT_TOOLS,
];
export const ALL_TOOL_DEFINITIONS: ToolDefinition[] =
  _ALL_GROUPS.filter((g): g is ToolDefinition[] => Array.isArray(g))
             .flat()
             // Dedupe by name — if the JSON ever double-lists a tool, the first wins.
             .filter((t, i, arr) => arr.findIndex((x) => x.name === t.name) === i);
```

- EDIT `server/src/config/toolDefinitions.ts` to re-export:
  ```typescript
  export { ..., ALL_TOOL_DEFINITIONS } from "./toolDefs/index.js";
  ```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B14**: `ALL_TOOL_DEFINITIONS` length equals `jq '[.[] | if type == "array" then .[] else empty end] | length' server/data/tool-definitions.json` (today: 42). Assertion uses that JSON-derived number, not a hardcoded literal, so adding/removing tools in the JSON automatically updates the expected value. — validated by `toolDisplay.test.ts` in P0-T3.

**Verification commands:**
```bash
cd server && bun run typecheck
# Quick smoke — should print "42"
cd server && bun -e 'import("./src/config/toolDefinitions.js").then(m => console.log(m.ALL_TOOL_DEFINITIONS.length))'
```

**blockedBy:** —
**Blocks:** P0-T3, all of P1.

**Notes / gotchas:**
- `DEVIANTART_TOOLS` and `YOUTUBE_TOOLS` are `undefined` at runtime because `tool-definitions.json` has no `deviantart` / `youtube` keys. The `.filter((g): g is ToolDefinition[] => Array.isArray(g))` guard handles this; do NOT remove.
- Dedupe filter is defense-in-depth; currently no tool appears in two arrays, but this protects against future drift.
- Verify by running the smoke command above BEFORE committing.

---

## P0-T3 — Write `toolDisplay.test.ts`

**Deliverables:**

- CREATE `server/src/__tests__/config/toolDisplay.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TOOL_CATEGORIES,
  TOOL_CATEGORY_MAP,
  getCategoryForTool,
  computeAvailability,
  computeToggleable,
  getToolTokenCost,
} from "../../config/toolDisplay.js";
import { ALL_TOOL_DEFINITIONS } from "../../config/toolDefinitions.js";

const JSON_PATH = join(__dirname, "../../../data/tool-definitions.json");

describe("toolDisplay — AC-B1 coverage", () => {
  it("every tool name in tool-definitions.json appears in TOOL_CATEGORY_MAP", () => {
    const raw = JSON.parse(readFileSync(JSON_PATH, "utf-8"));
    delete raw.$schema;
    const allNames = Object.values(raw as Record<string, Array<{ name: string }>>)
      .flat()
      .map((t) => t.name);
    const mapped = Object.keys(TOOL_CATEGORY_MAP);
    const missing = allNames.filter((n) => !mapped.includes(n));
    expect(missing).toEqual([]);
  });

  it("every TOOL_CATEGORY_MAP entry has a corresponding TOOL_CATEGORIES id", () => {
    const categoryIds = new Set(TOOL_CATEGORIES.map((c) => c.id));
    const unknownIds = Object.values(TOOL_CATEGORY_MAP).filter((id) => !categoryIds.has(id));
    expect(unknownIds).toEqual([]);
  });
});

describe("toolDisplay — AC-B14 count coherence", () => {
  it("ALL_TOOL_DEFINITIONS length equals JSON-derived count", () => {
    const raw = JSON.parse(readFileSync(JSON_PATH, "utf-8"));
    delete raw.$schema;
    const jsonCount = (Object.values(raw) as Array<Array<unknown>>)
      .filter(Array.isArray)
      .reduce((a, b) => a + b.length, 0);
    expect(ALL_TOOL_DEFINITIONS.length).toBe(jsonCount);
  });
});

describe("toolDisplay — availability derivation", () => {
  it("exec_command → always", () => {
    expect(computeAvailability("exec_command")).toBe("always");
  });
  it("generate_video → discoverable", () => {
    expect(computeAvailability("generate_video")).toBe("discoverable");
  });
  it("analyze_image → conditional", () => {
    expect(computeAvailability("analyze_image")).toBe("conditional");
  });
  it("web_crawl → triggered", () => {
    expect(computeAvailability("web_crawl")).toBe("triggered");
  });
  it("computeToggleable('always') === false", () => {
    expect(computeToggleable("always")).toBe(false);
  });
  it("computeToggleable('triggered') === true", () => {
    expect(computeToggleable("triggered")).toBe(true);
  });
});

describe("toolDisplay — token cost cache", () => {
  it("returns > 0 for every known tool", () => {
    for (const tool of ALL_TOOL_DEFINITIONS) {
      expect(getToolTokenCost(tool.name)).toBeGreaterThan(0);
    }
  });
  it("returns 0 for unknown tool name", () => {
    expect(getToolTokenCost("nonexistent_tool_xyz")).toBe(0);
  });
});

describe("toolDisplay — category fallback", () => {
  it("getCategoryForTool returns 'system' category for unknown name", () => {
    expect(getCategoryForTool("nonexistent_tool").id).toBe("system");
  });
});
```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B1**: Every tool name in the union of arrays in `server/data/tool-definitions.json` appears in exactly one `TOOL_CATEGORY_MAP` entry. — first `describe` block.
- **AC-B14**: `ALL_TOOL_DEFINITIONS` length equals `jq '[.[] | if type == "array" then .[] else empty end] | length' server/data/tool-definitions.json` (today: 42). Assertion uses that JSON-derived number, not a hardcoded literal. — second `describe` block.
- Availability derivation spot-checks cover AC-B4 precursor (`exec_command → always`) and AC-B5 (`generate_video → discoverable`, `analyze_image → conditional`).

**Verification commands:**
```bash
cd server && bun test src/__tests__/config/toolDisplay.test.ts
cd server && bun run typecheck
```

Expected output: all tests pass.

**blockedBy:** P0-T1, P0-T2.
**Blocks:** all of P1.

**Notes / gotchas:**
- If the test fails with "missing" tools, you likely have a gap in `TOOL_CATEGORY_MAP` — add the missing entries to P0-T1's file. Do NOT relax the AC-B1 assertion.
- `bun:test` is the test runner (not `vitest`). Use `describe` / `it` / `expect` from `bun:test`.
