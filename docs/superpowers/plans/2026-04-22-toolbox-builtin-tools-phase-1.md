# Phase 1 — Backend API Enrichment

**Feature spec reference:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` §4.3, §4.6, §4.8, §6 Phase 1
**Exit criteria:** P1-T1..P1-T6 all `done`; every inlined AC below confirmed; `GET /api/toolbox/tools` returns a valid `ToolCatalogResponse`.
**Estimated effort:** 4–5 hours (feature spec §6).
**Commit strategy:** one conventional-commit per task on `feat/toolbox-redesign`.
**Parallelism note:** P1-T1 and P1-T2 are independent (both blocked only by P0-T3). P1-T6 is independent of all other P1 tasks. P1-T3 merges T1+T2. P1-T4 follows T1; P1-T5 follows T3.

---

## P1-T1 — Create `server/src/config/builtinToolState.ts`

**Deliverables:**

- CREATE `server/src/config/builtinToolState.ts`:

```typescript
// In-memory cache for the disabled-tools set. Read on the hot router path.
// Invalidated on every PUT /api/toolbox/builtin-tools.
//
// Semantic: builtin-tools.json's `builtinTools` array is the EXPLICIT DISABLED LIST.
// Empty = all tools enabled (current production state).

import { join } from "node:path";
import { loadJson } from "../utils/jsonFileStore.js";
import { SERVER_DATA_DIR } from "./paths.js";

const BUILTIN_TOOLS_PATH = join(SERVER_DATA_DIR, "builtin-tools.json");

let disabledCache: Set<string> | null = null;

export function getDisabledTools(): Set<string> {
  if (!disabledCache) reloadDisabledTools();
  return disabledCache!;
}

export function reloadDisabledTools(): void {
  const data = loadJson<{ builtinTools: string[] }>(BUILTIN_TOOLS_PATH, { builtinTools: [] });
  disabledCache = new Set(data.builtinTools);
}

/** TEST-ONLY. Reset the module-global cache between test cases. */
export function __resetDisabledCacheForTests(): void {
  disabledCache = null;
}
```

**Acceptance criteria (inlined from feature spec §7.1):**

- (No AC directly asserts this file in isolation; AC-B8 and AC-B9 in P1-T4 + P3-T2 cover behavior.)

**Verification commands:**
```bash
cd server && bun run typecheck
```

**blockedBy:** P0-T3.
**Blocks:** P1-T3, P1-T4, all of P3.

**Notes / gotchas:**
- `loadJson` already returns the default (`{ builtinTools: [] }`) on parse errors — verified at `server/src/utils/jsonFileStore.ts:15-23`. This is how corrupt-JSON recovery works (AC-B9).
- Do NOT import `BUILTIN_TOOLS_PATH` from `server/src/routes/toolbox.ts` — it's `const` there (not exported). Compute the path locally from `SERVER_DATA_DIR`.

---

## P1-T2 — Create `server/src/types/toolDisplay.ts`

**Deliverables:**

- CREATE `server/src/types/toolDisplay.ts`:

```typescript
import type { Availability } from "../config/toolDisplay.js";

export type { Availability };

export interface EnrichedTool {
  name: string;
  description: string;
  riskTier: "read" | "write" | "execute" | "destructive";
  category: string;
  categoryLabel: string;
  triggerKeywords: string[];       // empty for always-on / discoverable
  availability: Availability;
  inputSchema: Record<string, unknown>;   // JSON Schema (tool.parameters verbatim)
  estimatedTokens: number;
  enabled: boolean;
  toggleable: boolean;
}

export interface ToolCategoryMeta {
  id: string;
  label: string;
  order: number;
}

export interface ToolCatalogResponse {
  tools: EnrichedTool[];
  categories: ToolCategoryMeta[];
  disabledTools: string[];
}
```

**Acceptance criteria:** (type file only — no direct AC; consumed by P1-T3).

**Verification commands:**
```bash
cd server && bun run typecheck
```

**blockedBy:** P0-T3.
**Blocks:** P1-T3.

**Notes / gotchas:**
- `Availability` is re-exported from `toolDisplay.ts` (not redefined) to keep a single source of truth.
- Do not use `JSONSchema7` type — `Record<string, unknown>` is intentional (feature spec §4.2 explicit).

---

## P1-T3 — Add `GET /api/toolbox/tools` handler

**Deliverables:**

- EDIT `server/src/routes/toolbox.ts` to ADD the new route. Imports at top:
  ```typescript
  import { TOOL_CATEGORIES, getCategoryForTool, computeAvailability, computeToggleable, getToolTokenCost } from "../config/toolDisplay.js";
  import { ALL_TOOL_DEFINITIONS } from "../config/toolDefinitions.js";
  import { getDisabledTools } from "../config/builtinToolState.js";
  import { TOOL_TRIGGERS } from "../services/tools/toolRouter.js";
  import type { EnrichedTool, ToolCatalogResponse } from "../types/toolDisplay.js";
  ```
  Add handler (append before the `mcp/sources` route):
  ```typescript
  toolboxRoutes.get("/toolbox/tools", (c) => {
    const disabled = getDisabledTools();
    // Build inverse map: tool name -> [trigger labels]
    const triggerInverse = new Map<string, string[]>();
    for (const trigger of TOOL_TRIGGERS) {
      for (const tool of trigger.tools) {
        const existing = triggerInverse.get(tool.name) ?? [];
        if (!existing.includes(trigger.label)) existing.push(trigger.label);
        triggerInverse.set(tool.name, existing);
      }
    }

    const tools: EnrichedTool[] = ALL_TOOL_DEFINITIONS.map((t) => {
      const category = getCategoryForTool(t.name);
      const availability = computeAvailability(t.name);
      return {
        name: t.name,
        description: t.description,
        riskTier: t.riskTier,
        category: category.id,
        categoryLabel: category.label,
        triggerKeywords: triggerInverse.get(t.name) ?? [],
        availability,
        inputSchema: t.parameters,
        estimatedTokens: getToolTokenCost(t.name),
        enabled: !disabled.has(t.name),
        toggleable: computeToggleable(availability),
      };
    });

    const response: ToolCatalogResponse = {
      tools,
      categories: TOOL_CATEGORIES,
      disabledTools: [...disabled],
    };
    return c.json(response);
  });
  ```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B2**: `GET /api/toolbox/tools` returns HTTP 200 with `tools.length === 42`.
- **AC-B3**: Every element of `tools[]` contains non-empty `name`, `description`, `riskTier`, `category`, `categoryLabel`, `inputSchema`; `estimatedTokens > 0`; booleans present.
- **AC-B4**: `exec_command` resolves to `category === "shell"`, `availability === "always"`, `toggleable === false`.
- **AC-B5**: `generate_video` resolves to `availability === "discoverable"`; `analyze_image` resolves to `availability === "conditional"`.
- **AC-B10**: `GET /api/toolbox/tools` response body uncompressed ≤ 100 KB.
- (Validation in P1-T5.)

**Verification commands:**
```bash
cd server && bun run typecheck
# Manual smoke — start dev server then:
#   curl -H "Authorization: Bearer $(cat server/.auth-token)" http://localhost:3000/api/toolbox/tools | jq '.tools | length'
# Should print 42.
```

**blockedBy:** P1-T1, P1-T2.
**Blocks:** P1-T5, all of P2.

**Notes / gotchas:**
- Triggers inverse map is rebuilt per request (microseconds). Don't memoize yet — premature.
- `inputSchema: t.parameters` — pass the JSON Schema through verbatim; don't clone.

---

## P1-T4 — Write `builtinToolState.test.ts`

**Deliverables:**

- CREATE `server/src/__tests__/config/builtinToolState.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { getDisabledTools, reloadDisabledTools, __resetDisabledCacheForTests } from "../../config/builtinToolState.js";

const PATH = join(SERVER_DATA_DIR, "builtin-tools.json");
let backup: string | null = null;

describe("builtinToolState — AC-B9 corrupt JSON recovery", () => {
  beforeEach(() => {
    // Snapshot + reset
    if (existsSync(PATH)) {
      backup = Bun.file(PATH).text ? require("node:fs").readFileSync(PATH, "utf-8") : null;
    }
    __resetDisabledCacheForTests();
  });

  afterAll(() => {
    // Restore
    if (backup !== null) writeFileSync(PATH, backup);
    __resetDisabledCacheForTests();
  });

  it("valid JSON with empty list → empty Set", () => {
    writeFileSync(PATH, JSON.stringify({ builtinTools: [] }));
    reloadDisabledTools();
    expect(getDisabledTools().size).toBe(0);
  });

  it("valid JSON with entries → populated Set", () => {
    writeFileSync(PATH, JSON.stringify({ builtinTools: ["web_crawl", "generate_video"] }));
    reloadDisabledTools();
    const s = getDisabledTools();
    expect(s.has("web_crawl")).toBe(true);
    expect(s.has("generate_video")).toBe(true);
    expect(s.size).toBe(2);
  });

  it("corrupt JSON on disk → empty Set (fallback) + no throw", () => {
    writeFileSync(PATH, "{ this is not valid JSON");
    __resetDisabledCacheForTests();
    expect(() => getDisabledTools()).not.toThrow();
    expect(getDisabledTools().size).toBe(0);
  });
});
```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B9**: Corrupt `builtin-tools.json` (invalid JSON on disk) — `getDisabledTools()` returns an empty Set and a `log.warn` is emitted. (The `log.warn` assertion requires `loadJson` to emit it; verify by watching stderr or by checking `log.warn` call if the codebase provides a mockable logger.)

**Verification commands:**
```bash
cd server && bun test src/__tests__/config/builtinToolState.test.ts
```

**blockedBy:** P1-T1.
**Blocks:** —

**Notes / gotchas:**
- This test WRITES to `server/data/builtin-tools.json`. The `beforeEach` snapshots the existing file; `afterAll` restores it. Double-check backup restoration logic — a broken afterAll could leave the repo dirty.
- `log.warn` emission from `loadJson` is existing behavior, not added here; check `server/src/utils/jsonFileStore.ts` for the exact log call.

---

## P1-T5 — Write `toolboxTools.test.ts`

**Deliverables:**

- CREATE `server/src/__tests__/routes/toolboxTools.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import { Hono } from "hono";
import { toolboxRoutes } from "../../routes/toolbox.js";
import type { ToolCatalogResponse } from "../../types/toolDisplay.js";

const app = new Hono().route("/api", toolboxRoutes);

async function getCatalog(): Promise<{ status: number; body: ToolCatalogResponse; raw: string }> {
  const res = await app.request("/api/toolbox/tools");
  const raw = await res.text();
  return { status: res.status, body: JSON.parse(raw) as ToolCatalogResponse, raw };
}

describe("GET /api/toolbox/tools — AC-B2 / AC-B3 / AC-B4 / AC-B5 / AC-B10", () => {
  it("AC-B2: returns HTTP 200 with tools.length === 42", async () => {
    const { status, body } = await getCatalog();
    expect(status).toBe(200);
    expect(body.tools.length).toBe(42);
  });

  it("AC-B3: every tool has required fields non-empty", async () => {
    const { body } = await getCatalog();
    for (const t of body.tools) {
      expect(t.name).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(["read", "write", "execute", "destructive"]).toContain(t.riskTier);
      expect(t.category).toBeTruthy();
      expect(t.categoryLabel).toBeTruthy();
      expect(t.inputSchema).toBeDefined();
      expect(t.estimatedTokens).toBeGreaterThan(0);
      expect(typeof t.enabled).toBe("boolean");
      expect(typeof t.toggleable).toBe("boolean");
    }
  });

  it("AC-B4: exec_command has category=shell, availability=always, toggleable=false", async () => {
    const { body } = await getCatalog();
    const t = body.tools.find((x) => x.name === "exec_command");
    expect(t).toBeDefined();
    expect(t!.category).toBe("shell");
    expect(t!.availability).toBe("always");
    expect(t!.toggleable).toBe(false);
  });

  it("AC-B5: generate_video is discoverable, analyze_image is conditional", async () => {
    const { body } = await getCatalog();
    const v = body.tools.find((x) => x.name === "generate_video")!;
    const a = body.tools.find((x) => x.name === "analyze_image")!;
    expect(v.availability).toBe("discoverable");
    expect(a.availability).toBe("conditional");
  });

  it("AC-B10: response body uncompressed ≤ 100 KB", async () => {
    const { raw } = await getCatalog();
    expect(Buffer.byteLength(raw, "utf-8")).toBeLessThanOrEqual(100_000);
  });
});

describe("toolbox round-trip — AC-B13", () => {
  it("AC-B13: PUT then GET /api/toolbox/builtin-tools preserves the array", async () => {
    const putRes = await app.request("/api/toolbox/builtin-tools", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ builtinTools: ["web_crawl"] }),
    });
    expect(putRes.status).toBe(200);

    const getRes = await app.request("/api/toolbox/builtin-tools");
    const body = (await getRes.json()) as { builtinTools: string[] };
    expect(body.builtinTools).toEqual(["web_crawl"]);

    // Restore
    await app.request("/api/toolbox/builtin-tools", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ builtinTools: [] }),
    });
  });
});
```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B2** + **AC-B3** + **AC-B4** + **AC-B5** + **AC-B10** + **AC-B13** — see inline `it()` blocks above for exact assertion text.

**Verification commands:**
```bash
cd server && bun test src/__tests__/routes/toolboxTools.test.ts
```

**blockedBy:** P1-T3.
**Blocks:** —

**Notes / gotchas:**
- Uses Hono's `app.request()` to exercise the route in-memory — no real HTTP server. Matches patterns in other Hono test suites.
- `AC-B13` mutates `server/data/builtin-tools.json` transiently. The restore step at the end of the test is important. If the test fails mid-run, re-run may require manually resetting that file.

---

## P1-T6 — Deprecation comment + CLAUDE.md API table update

**Deliverables:**

- EDIT `server/src/routes/system.ts` — at the `/system/tool-groups` handler (line ~192), add a comment above it:
  ```typescript
  /** @deprecated Superseded by GET /api/toolbox/tools (2026-04-22). Remove in the release after Phase 2 ships. */
  systemRoutes.get("/system/tool-groups", (c) => {
    // ... unchanged ...
  });
  ```
- EDIT `CLAUDE.md` § "API Routes" table to:
  - Add a new row for `toolbox.ts` — `/api/toolbox` — "Built-in tools catalog (GET /tools), disabled-list (GET/PUT /builtin-tools), MCP/CLI/infrastructure profile data".
  - Correct the stale "44 tool definitions" count to **42** (verified via jq).
  - Add a one-line note to the Tool System section: "Effective tool count per LLM request is min(cap, eligible − disabledList)."

**Acceptance criteria:** (no AC — purely documentation; maintained per CLAUDE.md's stated rule).

**Verification commands:**
```bash
# Visual diff
git diff server/src/routes/system.ts CLAUDE.md
```

**blockedBy:** P0-T3 (only so this doesn't race ahead before taxonomy is settled).
**Blocks:** —

**Notes / gotchas:**
- Do not remove the `/system/tool-groups` handler in this task. It stays for one release cycle as compat.
