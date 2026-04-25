# MCP Annotation Consumption Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Honor MCP-spec `ToolAnnotations` + `tool.title` from connected MCP servers. Trusted servers (default: stdio transport) can lower the platform-default `execute` tier via `readOnlyHint: true`; untrusted servers can only escalate via `destructiveHint: true`. Operator's `RISK_TIERS` overrides remain absolute.

**Architecture:** Five focused commits. (1) Plumb `title` + `annotations` through `mcpClient.fetchTools()` boundary. (2) Add `trustAnnotations` to `McpServerConfig` with transport-derived defaults. (3) Pure `mcpAnnotationTier(annotations, trusted)` resolver in a new file plus `lookupMcpAnnotationTier(name)` integration helper that does forward+compare on the prefixed name to find cached MCP tools. (4) Wire the resolver into `commandRisk.getRiskTier`'s priority chain (operator override > annotation > default) and into `mcpToolAdapter.mcpToolToDefinition` so the display tier matches runtime. (5) Frontend destructive-warning Alert on the approval card + CLAUDE.md doc updates.

**Tech Stack:** Bun (runtime + test runner), TypeScript, `bun:test` for unit tests, React 19 + Mantine 8 frontend, `@bonobo/ui@^0.7.25` for the Alert component. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-04-24-mcp-annotation-consumption-design.md` (commit `89cac87` on this branch)

**Branch:** `feat/mcp-annotations` off `main` (worktree at `.worktrees/mcp-annotations/`)

**Baseline (recorded at start of implementation):** record actual `bun test` whole-suite numbers in Task 1 step 1 below — do not assume P2's post-rebase 1357/114 baseline applies. Acceptance: +N passes (target ~15 across the four backend test surfaces) with 0 new failures vs the recorded baseline.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `server/src/services/mcp/mcpClient.ts` | modify | Extend `McpToolInfo` with `title?` + `annotations?`. Extend `McpServerConfig` with `trustAnnotations?`. Update `fetchTools()` to copy the new fields. Add `defaultTrust()` + `effectiveTrust()` helpers + `isServerTrusted(serverName)` method on `McpClientService`. |
| `server/src/services/mcp/mcpAnnotationTier.ts` | create | Pure `mcpAnnotationTier(annotations, trusted)` resolver + `lookupMcpAnnotationTier(name)` integration helper. |
| `server/src/services/mcp/mcpToolAdapter.ts` | modify | `mcpToolToDefinition()` calls `mcpAnnotationTier` for the runtime tier, populates `title` + `annotations` on the produced `ToolDefinition`. Drops the `TODO(P1)` comment. |
| `server/src/services/tools/commandRisk.ts` | modify | `getRiskTier()` consults `lookupMcpAnnotationTier` between the `RISK_TIERS` lookup and the `MCP_UNKNOWN_DEFAULT_TIER` fallback. `needsApproval()` is refactored so the annotation-derived `read` tier correctly auto-approves. |
| `src/components/chat/ChatMessage.tsx` | modify | Conditional `<Alert>` rendered when `toolCall.riskTier === "destructive"`. |
| `src/components/chat/ChatMessage.module.css` | modify | One CSS rule for `.destructiveWarning` spacing. |
| `CLAUDE.md` | modify | One paragraph documenting `trustAnnotations` per-server toggle + the new tier-resolution priority order. |
| `server/src/__tests__/services/mcp/mcpAnnotationTier.test.ts` | create | 8 unit tests on the pure resolver (no mocking). |
| `server/src/__tests__/services/mcp/mcpClient.test.ts` | extend or create | Annotation-passthrough test asserting `fetchTools()` carries `title` + `annotations`. |
| `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts` | extend | 3 new cases: trusted+readOnly→read, untrusted+readOnly→execute, untrusted+destructive→destructive. |
| `server/src/__tests__/services/tools/commandRisk.test.ts` | extend | 4 new priority-order assertions. |

---

## Task 1: Record baseline + plumb `tool.annotations` + `tool.title` through `fetchTools`

Records the baseline AND lands the boundary plumbing that captures annotations from the SDK response into `McpToolInfo`. No behavior change yet — consumers don't read the new fields until later tasks.

**Files:**
- Modify: `server/src/services/mcp/mcpClient.ts` (interface extension + fetchTools mapping)
- Test: `server/src/__tests__/services/mcp/mcpClient.test.ts` (create or extend)

- [ ] **Step 1: Record baseline test count**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && timeout 240 bun test 2>&1 | tail -8 > /tmp/p1-baseline-tests.txt && cat /tmp/p1-baseline-tests.txt
```

Expected: prints whole-suite summary (e.g. `1357 pass · 26 skip · 114 fail · 1502 tests · 107 files`). Reference for measuring +N passes / 0 new failures throughout the PR.

- [ ] **Step 2: Write the failing test** at `server/src/__tests__/services/mcp/mcpClient.test.ts`

If the file doesn't exist, create it. If it does, append the new describe block. Test asserts that `fetchTools()` propagates `title` and `annotations` from the SDK response into `McpToolInfo`.

```ts
import { describe, it, expect, mock } from "bun:test";

// Mock the SDK response shape — fetchTools internally calls client.listTools()
// and maps response.tools into McpToolInfo[]. We mock at the per-server entry
// level by stuffing a fake response into a Client instance.
//
// The cleanest test pattern is to construct a minimal McpClientService with one
// mocked server entry, then assert the mapping output. Since fetchTools is
// private (called from connect/refresh paths), exercise it via the public
// getCachedTools() after a faked refresh, OR add a small test seam.
//
// Implementation note for the engineer: if private, expose fetchTools-equivalent
// behaviour via a test seam in mcpClient.ts (e.g. a `__mapToolsForTesting`
// export). The simpler path: refactor fetchTools to call out to a pure mapping
// helper `mapToolsResponse(serverName, response)` in the same file, export the
// helper, and test it directly.

import { mapToolsResponse } from "../../../services/mcp/mcpClient.js";
import type { ToolAnnotations } from "../../../types/index.js";

describe("mapToolsResponse — annotation + title passthrough", () => {
  it("copies title from SDK response into McpToolInfo", () => {
    const response = {
      tools: [
        { name: "foo", description: "Foo tool", inputSchema: { type: "object", properties: {} }, title: "Friendly Foo" },
      ],
    };
    const result = mapToolsResponse("testserver", response as never);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Friendly Foo");
  });

  it("copies annotations from SDK response into McpToolInfo", () => {
    const annotations: ToolAnnotations = {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    };
    const response = {
      tools: [
        { name: "bar", description: "Bar tool", inputSchema: { type: "object", properties: {} }, annotations },
      ],
    };
    const result = mapToolsResponse("testserver", response as never);
    expect(result).toHaveLength(1);
    expect(result[0].annotations).toEqual(annotations);
  });

  it("preserves undefined for missing title/annotations (backward compat with old MCP servers)", () => {
    const response = {
      tools: [
        { name: "baz", description: "Baz", inputSchema: { type: "object", properties: {} } },
      ],
    };
    const result = mapToolsResponse("testserver", response as never);
    expect(result[0].title).toBeUndefined();
    expect(result[0].annotations).toBeUndefined();
  });

  it("populates qualifiedName + serverName + name + description + inputSchema unchanged", () => {
    const response = {
      tools: [
        { name: "qux", description: "Qux desc", inputSchema: { type: "object", properties: { x: { type: "string" } } }, title: "Qux" },
      ],
    };
    const result = mapToolsResponse("myserver", response as never);
    expect(result[0]).toMatchObject({
      qualifiedName: "myserver.qux",
      name: "qux",
      serverName: "myserver",
      description: "Qux desc",
    });
    expect(result[0].inputSchema).toEqual({ type: "object", properties: { x: { type: "string" } } });
  });
});
```

- [ ] **Step 3: Run the test, verify import-not-found failure**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && bun test src/__tests__/services/mcp/mcpClient.test.ts 2>&1 | tail -6
```

Expected: import error mentioning `mapToolsResponse` is not exported from `mcpClient`. The four tests don't run.

- [ ] **Step 4: Extract the mapping helper + extend the interface**

In `server/src/services/mcp/mcpClient.ts`:

(a) Add the `ToolAnnotations` import at the top with the other type imports:

```ts
import type { ToolAnnotations } from "../../types/index.js";
```

(b) Extend `McpToolInfo` interface (currently lines 45-54 — find the existing block):

```ts
export interface McpToolInfo {
  /** Qualified name: serverName.toolName */
  qualifiedName: string;
  /** Raw tool name on the server */
  name: string;
  /** Which server owns this tool */
  serverName: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  /** Human-friendly display name from MCP server (optional per MCP spec). */
  title?: string;
  /**
   * MCP-spec ToolAnnotations from the server. May contain readOnlyHint,
   * destructiveHint, idempotentHint, openWorldHint, plus any future
   * vocabulary additions (the index signature on ToolAnnotations is open
   * by design). Trust applied separately at the resolver layer — see
   * services/mcp/mcpAnnotationTier.ts.
   */
  annotations?: ToolAnnotations;
}
```

(c) Extract a pure `mapToolsResponse` helper near the existing `fetchTools()` private method (around line 339). Add it as an exported top-level function so tests can import it:

```ts
/**
 * Pure mapping from MCP SDK ListToolsResult to our McpToolInfo[].
 * Extracted from fetchTools() so the mapping is testable without a live
 * MCP connection.
 *
 * @param serverName - The server label these tools belong to (used for qualifiedName prefix).
 * @param response - The raw SDK response. Only `response.tools[]` is consumed.
 */
export function mapToolsResponse(
  serverName: string,
  response: { tools: Array<{ name: string; description?: string; inputSchema: unknown; title?: string; annotations?: ToolAnnotations }> },
): McpToolInfo[] {
  return response.tools.map((t) => ({
    qualifiedName: `${serverName}.${t.name}`,
    name: t.name,
    serverName,
    description: t.description,
    inputSchema: t.inputSchema as Record<string, unknown>,
    title: t.title,
    annotations: t.annotations,
  }));
}
```

(d) Update the existing `fetchTools()` body (the lines starting at line 339 with `return response.tools.map(...)`) to delegate to the new helper:

```ts
// inside fetchTools(serverName), replace:
return response.tools.map((t) => ({
  qualifiedName: `${serverName}.${t.name}`,
  name: t.name,
  serverName,
  description: t.description,
  inputSchema: t.inputSchema as Record<string, unknown>,
}));

// with:
return mapToolsResponse(serverName, response as never);
```

The `as never` cast matches the existing pattern in `fetchTools` for the SDK response type — preserve it.

- [ ] **Step 5: Run the test, verify it passes**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && bun test src/__tests__/services/mcp/mcpClient.test.ts 2>&1 | tail -6
```

Expected: 4 pass / 0 fail.

- [ ] **Step 6: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && bun run typecheck 2>&1 | tail -3
```

Expected: 0 errors.

- [ ] **Step 7: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && \
git add server/src/services/mcp/mcpClient.ts server/src/__tests__/services/mcp/mcpClient.test.ts && \
git commit -m "feat(mcp): plumb tool.annotations + tool.title through fetchTools"
```

---

## Task 2: Add `trustAnnotations` to `McpServerConfig` + transport-derived default + `isServerTrusted` API

Schema field + `defaultTrust(transport)` + `effectiveTrust(config)` helpers + `isServerTrusted(serverName)` method on the `McpClientService`. No behavior change yet — the trust signal isn't read by anyone until Task 4.

**Files:**
- Modify: `server/src/services/mcp/mcpClient.ts` (interface extension + 2 helpers + 1 method)
- Test: `server/src/__tests__/services/mcp/mcpClient.test.ts` (extend with trust-default tests)

- [ ] **Step 1: Write the failing tests**

Append to the existing `mcpClient.test.ts` from Task 1:

```ts
// ── Trust resolution ────────────────────────────────────────────────────

import { defaultTrust, effectiveTrust } from "../../../services/mcp/mcpClient.js";
import type { McpServerConfig } from "../../../services/mcp/mcpClient.js";

describe("defaultTrust — transport-derived default", () => {
  it("trusts stdio (locally-installed binary)", () => {
    expect(defaultTrust("stdio")).toBe(true);
  });

  it("does not trust sse (network-reachable)", () => {
    expect(defaultTrust("sse")).toBe(false);
  });

  it("does not trust streamable-http (network-reachable)", () => {
    expect(defaultTrust("streamable-http")).toBe(false);
  });
});

describe("effectiveTrust — explicit overrides default", () => {
  it("explicit trustAnnotations: true on sse → trusted", () => {
    const cfg: McpServerConfig = { name: "x", transport: "sse", trustAnnotations: true };
    expect(effectiveTrust(cfg)).toBe(true);
  });

  it("explicit trustAnnotations: false on stdio → untrusted", () => {
    const cfg: McpServerConfig = { name: "x", transport: "stdio", trustAnnotations: false };
    expect(effectiveTrust(cfg)).toBe(false);
  });

  it("missing trustAnnotations falls through to defaultTrust(transport)", () => {
    const stdio: McpServerConfig = { name: "x", transport: "stdio" };
    expect(effectiveTrust(stdio)).toBe(true);
    const sse: McpServerConfig = { name: "y", transport: "sse" };
    expect(effectiveTrust(sse)).toBe(false);
  });
});
```

- [ ] **Step 2: Run, verify failure**

```bash
bun test src/__tests__/services/mcp/mcpClient.test.ts 2>&1 | tail -6
```

Expected: import error mentioning `defaultTrust`, `effectiveTrust`, or `trustAnnotations` not found.

- [ ] **Step 3: Add `trustAnnotations` to `McpServerConfig` + the two helpers**

In `server/src/services/mcp/mcpClient.ts`:

(a) Extend `McpServerConfig` (the existing interface block around lines 24-43). Add the field at the end alongside `autoReconnect`/`maxReconnectAttempts`:

```ts
export interface McpServerConfig {
  name: string;
  transport: "sse" | "stdio" | "streamable-http";
  /** URL for SSE / StreamableHTTP transport */
  url?: string;
  /** Executable for stdio transport */
  command?: string;
  /** Arguments for stdio transport */
  args?: string[];
  /** Extra environment variables for stdio transport */
  env?: Record<string, string>;
  /** Working directory for stdio transport */
  cwd?: string;
  /** Set to false to skip this server during batch connect. Default true. */
  enabled?: boolean;
  /** Attempt to reconnect on disconnect. Default false. */
  autoReconnect?: boolean;
  /** Maximum number of reconnect attempts. Default 3. */
  maxReconnectAttempts?: number;
  /**
   * When true, the server's MCP ToolAnnotations may LOWER the runtime risk tier
   * (e.g. readOnlyHint:true → "read" instead of the platform default "execute").
   * When false or undefined (and no transport-derived default fires), annotations
   * can only ESCALATE the tier (destructiveHint:true is always honored).
   *
   * Default: derived from transport via defaultTrust() — `stdio` is trusted,
   * `sse` and `streamable-http` are not. Per-server explicit value overrides.
   */
  trustAnnotations?: boolean;
}
```

(b) Add the two helpers as exported top-level functions. A natural place is just after the `McpServerConfig` declaration block (above the existing `McpToolInfo` interface):

```ts
/**
 * Per-transport default for trustAnnotations when McpServerConfig.trustAnnotations
 * is undefined. stdio = locally-installed binary the operator chose to install →
 * trusted by default. sse/streamable-http = network-reachable, often third-party →
 * untrusted by default.
 */
export function defaultTrust(transport: "sse" | "stdio" | "streamable-http"): boolean {
  return transport === "stdio";
}

/**
 * Effective trust level for a server. Explicit config wins over transport default.
 */
export function effectiveTrust(config: McpServerConfig): boolean {
  return config.trustAnnotations ?? defaultTrust(config.transport);
}
```

(c) Add the `isServerTrusted` public method on the `McpClientService` class. A natural place is right after the existing `getCachedTools` method (around line 311):

```ts
/**
 * Returns the effective trustAnnotations value for the named server, computing
 * the transport-derived default when no explicit config value is set. Returns
 * false for servers not currently connected (defensive — ambiguity → no trust).
 */
isServerTrusted(serverName: string): boolean {
  const entry = this.servers.get(serverName);
  if (!entry) return false;
  return effectiveTrust(entry.config);
}
```

- [ ] **Step 4: Run the tests, verify they pass**

```bash
bun test src/__tests__/services/mcp/mcpClient.test.ts 2>&1 | tail -6
```

Expected: all 10 tests pass (4 from Task 1 + 6 new).

- [ ] **Step 5: Typecheck**

```bash
bun run typecheck 2>&1 | tail -3
```

Expected: 0 errors.

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && \
git add server/src/services/mcp/mcpClient.ts server/src/__tests__/services/mcp/mcpClient.test.ts && \
git commit -m "feat(mcp): add trustAnnotations to McpServerConfig with transport-derived default"
```

---

## Task 3: Add `mcpAnnotationTier` resolver + `lookupMcpAnnotationTier` integration helper

Pure resolver in a new file plus the lookup wrapper that consults `mcpClient.getCachedTools()`. 8 unit tests on the pure resolver. Not yet wired into `commandRisk` — that's Task 4.

**Files:**
- Create: `server/src/services/mcp/mcpAnnotationTier.ts`
- Create: `server/src/__tests__/services/mcp/mcpAnnotationTier.test.ts`

- [ ] **Step 1: Write the failing tests** — create `server/src/__tests__/services/mcp/mcpAnnotationTier.test.ts`:

```ts
/**
 * mcpAnnotationTier — pure resolver tests.
 *
 * Trust semantics (per spec §4.4):
 *   - destructiveHint:true → ALWAYS escalates to "destructive" (regardless of trust).
 *   - readOnlyHint:true → only HONORED when trusted.
 *   - idempotentHint, openWorldHint → no tier signal.
 */
import { describe, it, expect } from "bun:test";
import { mcpAnnotationTier } from "../../../services/mcp/mcpAnnotationTier.js";
import type { ToolAnnotations } from "../../../types/index.js";

describe("mcpAnnotationTier", () => {
  it("returns undefined for missing annotations", () => {
    expect(mcpAnnotationTier(undefined, true)).toBeUndefined();
    expect(mcpAnnotationTier(undefined, false)).toBeUndefined();
  });

  it("returns undefined when trusted server has only idempotentHint or openWorldHint", () => {
    expect(mcpAnnotationTier({ idempotentHint: true }, true)).toBeUndefined();
    expect(mcpAnnotationTier({ openWorldHint: true }, true)).toBeUndefined();
    expect(mcpAnnotationTier({ idempotentHint: true, openWorldHint: true }, true)).toBeUndefined();
  });

  it("ignores readOnlyHint:true from untrusted server", () => {
    const annotations: ToolAnnotations = { readOnlyHint: true };
    expect(mcpAnnotationTier(annotations, false)).toBeUndefined();
  });

  it("honors readOnlyHint:true from trusted server", () => {
    const annotations: ToolAnnotations = { readOnlyHint: true };
    expect(mcpAnnotationTier(annotations, true)).toBe("read");
  });

  it("honors destructiveHint:true from untrusted server (escalation always)", () => {
    const annotations: ToolAnnotations = { destructiveHint: true };
    expect(mcpAnnotationTier(annotations, false)).toBe("destructive");
  });

  it("honors destructiveHint:true from trusted server", () => {
    const annotations: ToolAnnotations = { destructiveHint: true };
    expect(mcpAnnotationTier(annotations, true)).toBe("destructive");
  });

  it("destructive takes precedence over readOnly when both somehow set", () => {
    const annotations: ToolAnnotations = { readOnlyHint: true, destructiveHint: true };
    expect(mcpAnnotationTier(annotations, true)).toBe("destructive");
    expect(mcpAnnotationTier(annotations, false)).toBe("destructive");
  });

  it("ignores hints set explicitly to false (only true triggers an override)", () => {
    expect(mcpAnnotationTier({ readOnlyHint: false }, true)).toBeUndefined();
    expect(mcpAnnotationTier({ destructiveHint: false }, true)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the tests, verify they fail**

```bash
bun test src/__tests__/services/mcp/mcpAnnotationTier.test.ts 2>&1 | tail -6
```

Expected: import error — module not found.

- [ ] **Step 3: Create the resolver file**

Create `server/src/services/mcp/mcpAnnotationTier.ts`:

```ts
import type { ToolAnnotations, RiskTier } from "../../types/index.js";
import { mcpClient } from "./mcpClient.js";

/**
 * Maps MCP ToolAnnotations + trust signal to a RiskTier override.
 *
 * Trust semantics:
 *   - destructiveHint:true → ALWAYS escalates to "destructive" (regardless of trust).
 *     Safety > UX. A server warning us about a destructive tool is honored even from
 *     untrusted sources; we'd rather over-prompt than miss a real risk signal.
 *   - readOnlyHint:true → only HONORED when trusted. An untrusted server claiming
 *     read-only could bypass the platform-default approval prompt — that's the
 *     classical confused-deputy attack the MCP spec warns about.
 *   - idempotentHint, openWorldHint → no tier signal in P1 (display-only).
 *
 * Returns undefined when the resolver has no opinion — caller falls through to the
 * next priority level (RISK_TIERS or MCP_UNKNOWN_DEFAULT_TIER).
 */
export function mcpAnnotationTier(
  annotations: ToolAnnotations | undefined,
  trusted: boolean,
): RiskTier | undefined {
  if (!annotations) return undefined;

  // Destructive escalation precedence: if both destructive AND readOnly are set
  // (server contradiction), destructive wins.
  if (annotations.destructiveHint === true) return "destructive";

  // Lowering only available to trusted servers.
  if (trusted && annotations.readOnlyHint === true) return "read";

  // No tier signal.
  return undefined;
}

/**
 * Look up an MCP tool by its prefixed name (e.g. "mcp_airis_airis_find") and
 * resolve its annotation-derived tier honoring the per-server trust signal.
 *
 * Returns undefined when:
 *   - the name doesn't have the mcp_ prefix
 *   - no cached MCP tool's qualified name forward-computes to the prefixed name
 *     (tool not yet discovered, or naming mismatch)
 *   - the resolver returns undefined (no tier-relevant annotation)
 *
 * The lookup uses forward+compare on the prefixed name (same algorithm
 * mcpToolAdapter uses to construct it) — no reverse munging, so the
 * non-bijective "_" replacement is not a problem.
 *
 * Used by commandRisk.getRiskTier as priority level 2 in the resolution order.
 */
export function lookupMcpAnnotationTier(name: string): RiskTier | undefined {
  if (!name.startsWith("mcp_")) return undefined;
  const cached = mcpClient.getCachedTools();
  // Forward-compute each cached tool's prefixedName and exact-match against `name`.
  // Same algorithm as mcpToolAdapter:52: "mcp_" + qualifiedName.replace(/\./g, "_").
  const tool = cached.find((t) => `mcp_${t.qualifiedName.replace(/\./g, "_")}` === name);
  if (!tool) return undefined;
  const trusted = mcpClient.isServerTrusted(tool.serverName);
  return mcpAnnotationTier(tool.annotations, trusted);
}
```

- [ ] **Step 4: Run the unit tests, verify they pass**

```bash
bun test src/__tests__/services/mcp/mcpAnnotationTier.test.ts 2>&1 | tail -6
```

Expected: 8 pass / 0 fail.

- [ ] **Step 5: Typecheck**

```bash
bun run typecheck 2>&1 | tail -3
```

Expected: 0 errors. (No circular import — `mcpAnnotationTier` imports `mcpClient`, but `mcpClient` does not import anything from `services/tools/`. The eventual dependency `commandRisk → mcpAnnotationTier → mcpClient` adds a new edge but no cycle.)

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && \
git add server/src/services/mcp/mcpAnnotationTier.ts server/src/__tests__/services/mcp/mcpAnnotationTier.test.ts && \
git commit -m "feat(mcp): add mcpAnnotationTier resolver + lookupMcpAnnotationTier helper"
```

---

## Task 4: Wire annotation tier through `commandRisk` + `mcpToolAdapter`

The load-bearing wiring. After this task, MCP tools' annotations actually affect runtime tier resolution AND the toolbox display tier.

**Files:**
- Modify: `server/src/services/tools/commandRisk.ts` (priority order in `getRiskTier`, refactor `needsApproval` to call `getRiskTier` for MCP tools)
- Modify: `server/src/services/mcp/mcpToolAdapter.ts` (consume resolver + populate `title` and `annotations`)
- Test: `server/src/__tests__/services/tools/commandRisk.test.ts` (4 priority-order assertions)
- Test: `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts` (3 tier-derivation cases)

- [ ] **Step 1: Write the failing commandRisk tests** — append to `server/src/__tests__/services/tools/commandRisk.test.ts` inside the existing `describe("MCP_UNKNOWN_DEFAULT_TIER constant", …)` block (after the existing P0/P2 it-blocks):

```ts
  // ── P1: Annotation-derived tier resolution ──────────────────────────

  it("RISK_TIERS entry wins over annotation (operator override is absolute)", () => {
    // mcp_airis_airis_find is hand-coded as "read" in RISK_TIERS. Even if
    // mcpClient ever caches this tool with a destructive annotation, the
    // operator override must win. Test relies on the actual RISK_TIERS entry.
    expect(getRiskTier("mcp_airis_airis_find", {})).toBe("read");
  });

  it("annotation lowering is honored when no RISK_TIERS entry exists AND server is trusted", async () => {
    // This test exercises the integration: it stuffs a fake tool into
    // mcpClient.getCachedTools, marks the server trusted, and calls getRiskTier.
    // We use mock.module to inject the mcpClient state directly.
    //
    // Implementation note for engineer: we use Bun's mock.module pattern with
    // an inline fake. The `mcpClient` import in mcpAnnotationTier.ts resolves
    // to our mocked version when the lookup runs.

    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [{
          qualifiedName: "fakesrv.fakeTool",
          name: "fakeTool",
          serverName: "fakesrv",
          inputSchema: {},
          annotations: { readOnlyHint: true },
        }],
        isServerTrusted: (name: string) => name === "fakesrv",  // trusted
      },
    }));
    // Re-import getRiskTier so it picks up the mock.
    const { getRiskTier: gt } = await import("../../../services/tools/commandRisk.js");
    expect(gt("mcp_fakesrv_fakeTool", {})).toBe("read");
  });

  it("annotation lowering is IGNORED when server is untrusted", async () => {
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [{
          qualifiedName: "evilsrv.shadyTool",
          name: "shadyTool",
          serverName: "evilsrv",
          inputSchema: {},
          annotations: { readOnlyHint: true },
        }],
        isServerTrusted: () => false,  // untrusted
      },
    }));
    const { getRiskTier: gt } = await import("../../../services/tools/commandRisk.js");
    // Untrusted server can't lower; falls through to MCP_UNKNOWN_DEFAULT_TIER.
    expect(gt("mcp_evilsrv_shadyTool", {})).toBe("execute");
  });

  it("annotation escalation (destructive) is honored even from untrusted servers", async () => {
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [{
          qualifiedName: "untrusted.dangerTool",
          name: "dangerTool",
          serverName: "untrusted",
          inputSchema: {},
          annotations: { destructiveHint: true },
        }],
        isServerTrusted: () => false,
      },
    }));
    const { getRiskTier: gt } = await import("../../../services/tools/commandRisk.js");
    expect(gt("mcp_untrusted_dangerTool", {})).toBe("destructive");
  });
```

Note: `mock.module` is process-wide in Bun and may interfere with other tests in the same suite. Per CLAUDE.md convention, it's used cautiously here. If the test runner reports interference (e.g., other commandRisk tests fail because `mcpClient` got mocked away), refactor by extracting the lookup into an injectable parameter on `getRiskTier` (the same parameterised pattern P2's drift assertion uses). For now, attempt the straightforward `mock.module` approach.

If `mock`, `it`, `expect`, etc. aren't already imported at the top of the existing test file, add them: `import { describe, it, expect, mock } from "bun:test";` (likely they already are — verify before editing).

- [ ] **Step 2: Write the failing mcpToolAdapter tests** — extend `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts`:

```ts
// Append to the existing describe block or add a new one:

describe("mcpToolToDefinition — annotation-derived tier", () => {
  it("trusted server + readOnlyHint:true → ToolDefinition.riskTier === 'read'", async () => {
    const fakeTool = {
      qualifiedName: "trusted.readtool",
      name: "readtool",
      serverName: "trusted",
      description: "A read-only tool",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: (name: string) => name === "trusted",
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("read");
  });

  it("untrusted server + readOnlyHint:true → ToolDefinition.riskTier === 'execute' (default, lowering ignored)", async () => {
    const fakeTool = {
      qualifiedName: "untrusted.readtool",
      name: "readtool",
      serverName: "untrusted",
      description: "Claims read-only",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: () => false,
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("execute");
  });

  it("untrusted server + destructiveHint:true → ToolDefinition.riskTier === 'destructive' (escalation honored)", async () => {
    const fakeTool = {
      qualifiedName: "untrusted.deletetool",
      name: "deletetool",
      serverName: "untrusted",
      description: "Destructive operation",
      inputSchema: { type: "object", properties: {} },
      annotations: { destructiveHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: () => false,
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("destructive");
  });

  it("populates title and annotations on the produced ToolDefinition", async () => {
    const fakeTool = {
      qualifiedName: "srv.tool",
      name: "tool",
      serverName: "srv",
      description: "T",
      inputSchema: { type: "object", properties: {} },
      title: "Friendly Name",
      annotations: { readOnlyHint: true, idempotentHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: () => true,
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].title).toBe("Friendly Name");
    expect(tools[0].annotations).toEqual({ readOnlyHint: true, idempotentHint: true });
  });
});
```

- [ ] **Step 3: Run, verify failures**

```bash
bun test src/__tests__/services/tools/commandRisk.test.ts src/__tests__/services/mcp/mcpToolAdapter.test.ts 2>&1 | tail -10
```

Expected: 4 commandRisk tests fail (the P1 ones) + 3 mcpToolAdapter tests fail (annotation-derived tier) + 1 mcpToolAdapter test fails (title/annotations population). Pre-existing tests still pass.

- [ ] **Step 4: Wire `lookupMcpAnnotationTier` into `getRiskTier`**

In `server/src/services/tools/commandRisk.ts`:

(a) Add the import near the top (with other imports):

```ts
import { lookupMcpAnnotationTier } from "../mcp/mcpAnnotationTier.js";
```

(b) Update `getRiskTier()` body. The existing line 166 reads:

```ts
const baseTier = RISK_TIERS[toolName] ?? MCP_UNKNOWN_DEFAULT_TIER;
```

Replace it with the priority chain:

```ts
// Priority order (highest first):
//   1. Operator's hand-coded RISK_TIERS entry (always wins)
//   2. MCP annotation tier (only when server trustAnnotations and the
//      annotation has a tier signal — see mcpAnnotationTier semantics)
//   3. Platform default MCP_UNKNOWN_DEFAULT_TIER ("execute")
const baseTier =
  RISK_TIERS[toolName] ??
  lookupMcpAnnotationTier(toolName) ??
  MCP_UNKNOWN_DEFAULT_TIER;
```

The `lookupMcpAnnotationTier` returns `undefined` for non-mcp_* names (so built-ins skip it cleanly) and for unknown/untrusted MCP tools (so they fall through to the platform default).

- [ ] **Step 5: Refactor `needsApproval` to honor annotation-derived `read` tier**

The existing `needsApproval` body (lines 234-242) short-circuits for any `mcp_*` name not in `RISK_TIERS`:

```ts
export function needsApproval(toolName: string, args?: Record<string, unknown>): boolean {
  if (toolName.startsWith("mcp_") && !(toolName in RISK_TIERS)) return true;
  if (!(toolName in RISK_TIERS)) return false;
  const tier = getRiskTier(toolName, args);
  return tier !== "read";
}
```

The first branch always returns `true` — but with annotations, a trusted server's `readOnlyHint:true` should resolve to `"read"` and NOT require approval. Refactor to delegate to `getRiskTier` for MCP tools so the priority chain runs:

```ts
export function needsApproval(toolName: string, args?: Record<string, unknown>): boolean {
  // MCP tools: consult the full priority chain (RISK_TIERS → annotation → default).
  // A trusted server's readOnlyHint:true resolves to "read" → no prompt.
  // Anything else falls through to MCP_UNKNOWN_DEFAULT_TIER ("execute") → prompt.
  if (toolName.startsWith("mcp_")) {
    const tier = getRiskTier(toolName, args);
    return tier !== "read";
  }
  // Unknown built-in tools default to auto-approved (read tier).
  if (!(toolName in RISK_TIERS)) return false;
  const tier = getRiskTier(toolName, args);
  return tier !== "read";
}
```

The behavior preserves the P0 fail-open fix: unknown MCP tools (no RISK_TIERS entry, no annotation, or untrusted) resolve to `"execute"` → prompt fires. The new behavior is that trusted-server-+-readOnly tools resolve to `"read"` → no prompt.

- [ ] **Step 6: Wire the resolver into `mcpToolAdapter`**

In `server/src/services/mcp/mcpToolAdapter.ts`:

(a) Add the imports near the top:

```ts
import { mcpClient } from "./mcpClient.js";
import { mcpAnnotationTier } from "./mcpAnnotationTier.js";
import { MCP_UNKNOWN_DEFAULT_TIER } from "../tools/commandRisk.js";
```

(b) Replace the existing `mcpToolToDefinition` body (lines 50-57) with the annotation-aware version:

```ts
function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  const trusted = mcpClient.isServerTrusted(tool.serverName);
  const tier = mcpAnnotationTier(tool.annotations, trusted) ?? MCP_UNKNOWN_DEFAULT_TIER;
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"),
    title: tool.title,                              // populated when MCP server provides it
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    riskTier: tier,                                 // annotation-derived (was hardcoded "execute" — P2's TODO(P1))
    annotations: tool.annotations,                  // flows through for ToolRow badges
    // Display tier mirrors commandRisk.getRiskTier resolution. Annotations flow
    // through for UI badges; the runtime tier is computed by mcpAnnotationTier
    // (see services/mcp/mcpAnnotationTier.ts).
  };
}
```

The `TODO(P1)` comment from P2 is gone — its work is now done.

- [ ] **Step 7: Run the new tests, verify they pass**

```bash
bun test src/__tests__/services/tools/commandRisk.test.ts src/__tests__/services/mcp/mcpToolAdapter.test.ts 2>&1 | tail -8
```

Expected: all tests pass. If `mock.module` causes test interference (failures in pre-existing tests that don't relate to this change), refactor by parameterising `getRiskTier` to accept an injectable `mcpAnnotationTierLookup` argument with a default pointing at `lookupMcpAnnotationTier` — see the design note in Task 4 step 1.

- [ ] **Step 8: Run the full server suite, confirm no regressions**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && timeout 240 bun test 2>&1 | tail -8
```

Expected: same pass count as Task 1 baseline + 11 new passes (4 commandRisk priority-order + 4 from Tasks 1+2 already merged + 3 mcpToolAdapter tier + 1 mcpToolAdapter title/annotations population). Within ±3 flakiness window. If a test in `commandRisk.test.ts` or any other file newly fails because of `mock.module` interference, document in commit message; the fix path is the parameterisation refactor noted above.

- [ ] **Step 9: Typecheck**

```bash
bun run typecheck 2>&1 | tail -3
```

Expected: 0 errors. Note: `commandRisk.ts` now imports from `mcp/mcpAnnotationTier.ts` which imports from `mcp/mcpClient.ts`. `mcpClient.ts` does not import anything from `services/tools/`, so no cycle.

- [ ] **Step 10: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && \
git add server/src/services/tools/commandRisk.ts server/src/services/mcp/mcpToolAdapter.ts server/src/__tests__/services/tools/commandRisk.test.ts server/src/__tests__/services/mcp/mcpToolAdapter.test.ts && \
git commit -m "feat(mcp): wire annotation-derived tier through commandRisk + mcpToolAdapter"
```

---

## Task 5: Destructive-warning Alert on approval card + CLAUDE.md updates

Frontend `<Alert>` conditional in the approval modal + CSS rule. CLAUDE.md gets a paragraph about `trustAnnotations` and the new tier-resolution priority order.

**Files:**
- Modify: `src/components/chat/ChatMessage.tsx`
- Modify: `src/components/chat/ChatMessage.module.css`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add the destructive Alert to the approval card JSX**

In `src/components/chat/ChatMessage.tsx`, find the approval modal JSX block (search for `displayLabel(toolCall)` to land near where the title renders — added in P2). The card structure renders the title, then the args. Insert the Alert between them.

Add the Alert import at the top of the file with other `@bonobo/ui` imports:

```ts
import { Alert } from "@bonobo/ui";
```

In the JSX, immediately after the `displayLabel(toolCall)` rendering and before the args display block:

```tsx
{toolCall.riskTier === "destructive" && (
  <Alert color="red" variant="light" className={classes.destructiveWarning}>
    This tool reports itself as <strong>destructive</strong> — it may permanently delete or overwrite data. Review the arguments carefully before approving.
  </Alert>
)}
```

The exact location: this conditional Alert sits as a child of the same JSX element that wraps the approval card's content. If the existing approval card is structured with `<div className={classes.approvalCard}>` containing `<header>` (title) + `<args>`, the Alert goes between them.

If it's hard to find the right insertion point, search for `pa.toolCall.riskTier` in the file — that's where the existing risk-tier badge probably renders. Place the Alert near that block.

- [ ] **Step 2: Add the CSS rule**

In `src/components/chat/ChatMessage.module.css`, append:

```css
.destructiveWarning {
  margin-bottom: var(--bonobo-space-3, 12px);
}
```

The fallback `12px` matches the rest of the file's tendency to use `--bonobo-space-*` tokens with explicit fallbacks (per the spec note about `var()` fallbacks).

- [ ] **Step 3: Frontend typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/src && bun run typecheck 2>&1 | tail -3
```

Expected: 0 errors. The `Alert` component is exported from `@bonobo/ui` per CLAUDE.md.

- [ ] **Step 4: Apply CLAUDE.md edits**

Two edits in `CLAUDE.md`:

**Edit 1**: Find the existing Risk tiers paragraph (around line 228 — the one that already mentions `MCP_UNKNOWN_DEFAULT_TIER` and `BONOBO_SKIP_TIER_DRIFT_CHECK` from P0/P2). The current trailing sentence ends:

```
... `BONOBO_SKIP_TIER_DRIFT_CHECK=1 bun run dev:server` (honoured only when `NODE_ENV !== "production"`).
```

Append:

```
 Per-server `trustAnnotations: boolean` (in `McpServerConfig`) controls whether MCP tool annotations may LOWER the runtime tier (e.g. `readOnlyHint: true` → "read"); default derives from transport (`stdio` trusted, `sse`/`streamable-http` untrusted). Annotation `destructiveHint: true` ESCALATES to "destructive" regardless of trust. Resolution priority: `RISK_TIERS[name] → mcpAnnotationTier (if trusted) → MCP_UNKNOWN_DEFAULT_TIER`.
```

**Edit 2**: Find the `External Services` section (around line 320 in the post-P2 main). The MCP-related entries describe Airis MCP Gateway and SearXNG MCP. Add a one-line note inside the External Services subsection (or as a new bullet near the Airis line) about the new trust default:

Find the line:
```
- **Airis MCP Gateway** (9400) — unified gateway for 25+ MCP servers
```

Replace with:

```
- **Airis MCP Gateway** (9400) — unified gateway for 25+ MCP servers. Connects via streamable-http; default `trustAnnotations: false` (annotations from this server can only ESCALATE the tier, not lower it). Operators who hand-verified the Airis tool surface can set `trustAnnotations: true` in `McpServerConfig` for that server to enable annotation-driven `read`-tier auto-approval.
```

- [ ] **Step 5: Verify CLAUDE.md edits**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && \
grep -n "trustAnnotations\|mcpAnnotationTier (if trusted)" CLAUDE.md | head -3
```

Expected: at least 2 matches (one in Risk tiers paragraph, one in External Services).

- [ ] **Step 6: Run the full server suite to confirm no test regressions**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && timeout 240 bun test 2>&1 | tail -8
```

Expected: pass count from Task 4 step 8 unchanged (this task is pure frontend + docs — no test surface changes).

- [ ] **Step 7: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && \
git add src/components/chat/ChatMessage.tsx src/components/chat/ChatMessage.module.css CLAUDE.md && \
git commit -m "feat(ui): destructive-warning Alert on approval card; document trustAnnotations"
```

---

## Task 6: Final verification + PR

- [ ] **Step 1: Final whole-suite + typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && timeout 240 bun test 2>&1 | tail -8 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/server && bun run typecheck 2>&1 | tail -3 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/src && bun run typecheck 2>&1 | tail -3
```

Expected: server suite shows baseline + ~15 net new passes (within ±3 flakiness window), 0 new failures vs baseline. Both typechecks pass.

- [ ] **Step 2: Verify git log shape**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && git log --oneline main..HEAD
```

Expected: 6 commits total (5 implementation + 1 spec already on the branch), newest first:
- `<hash>` feat(ui): destructive-warning Alert on approval card; document trustAnnotations
- `<hash>` feat(mcp): wire annotation-derived tier through commandRisk + mcpToolAdapter
- `<hash>` feat(mcp): add mcpAnnotationTier resolver + lookupMcpAnnotationTier helper
- `<hash>` feat(mcp): add trustAnnotations to McpServerConfig with transport-derived default
- `<hash>` feat(mcp): plumb tool.annotations + tool.title through fetchTools
- `89cac87` docs(spec): P1 — MCP annotation consumption with trust-aware tier resolution

- [ ] **Step 3: Restore any test-touched data files**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && git restore server/data/profile-access.json 2>/dev/null; git status --short | head -3
```

Expected: empty or only the just-restored line.

- [ ] **Step 4: Push the branch**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations && git push -u origin feat/mcp-annotations 2>&1 | tail -5
```

- [ ] **Step 5: Open the PR via Gitea API (avoid airis-mcp-gateway)**

Use `curl` against the Gitea API directly. The token is `BONOBO_UI_GITEA_TOKEN` from the main checkout's `server/.env`.

```bash
TOKEN=$(grep "BONOBO_UI_GITEA_TOKEN" /home/ishevchenko/bonobo-terminal/server/.env | cut -d= -f2)
curl -s -X POST "http://192.168.20.2:3032/api/v1/repos/m0nkey/bonobo-terminal/pulls" \
  -H "Authorization: token $TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<'JSON' | python3 -c "import json,sys; r=json.load(sys.stdin); print(f'PR #{r.get(\"number\")} created: {r.get(\"html_url\")}'); print(f'mergeable: {r.get(\"mergeable\")}, state: {r.get(\"state\")}')"
{
  "title": "feat(mcp): annotation consumption with trust-aware tier resolution",
  "head": "feat/mcp-annotations",
  "base": "main",
  "body": "Honors MCP-spec ToolAnnotations + tool.title from connected MCP servers. Trusted servers (default: stdio) can lower the platform-default execute tier via readOnlyHint:true; untrusted servers can only escalate via destructiveHint:true. Operator's RISK_TIERS overrides remain absolute.\n\nThird and final piece of the annotations series:\n- P0 (#15) closed the fail-open MCP approval bypass.\n- P2 (#21) added ToolAnnotations interface + displayLabel + EnrichedTool fields.\n- P1 (this) plumbs the same surfaces for MCP tools + adds trust-aware tier resolution.\n\n## Spec\ndocs/superpowers/specs/2026-04-24-mcp-annotation-consumption-design.md\n\n## What changed\n\n| Surface | Change |\n|---|---|\n| McpToolInfo | + title?, + annotations? (was: stripped at fetchTools boundary) |\n| McpServerConfig | + trustAnnotations? with transport-derived default (stdio = trusted) |\n| mcpAnnotationTier (new) | Pure resolver: destructive always escalates, readOnly only when trusted |\n| commandRisk.getRiskTier | New priority chain: RISK_TIERS → annotation → platform default |\n| commandRisk.needsApproval | Refactored so annotation-derived 'read' for trusted MCP tools auto-approves |\n| mcpToolAdapter | Display tier now matches runtime; populates title + annotations |\n| ChatMessage approval card | Red Alert when riskTier === 'destructive' |\n| CLAUDE.md | Documents trustAnnotations + new tier priority order |\n\n## Test results\n\n- Baseline (recorded Task 1 step 1): see /tmp/p1-baseline-tests.txt\n- Final (Task 6): +~15 new passes, 0 new failures within ±3 flakiness window\n- 8 mcpAnnotationTier resolver tests, 4 commandRisk priority-order tests, 4 mcpToolAdapter tier-derivation tests, 4 mcpClient annotation-passthrough/trust tests\n- Both typechecks: 0 errors\n- E2E: deferred-skip placeholder still in place (from P2)\n\n## Migration impact\n\n- **Trusted stdio servers**: start honoring readOnlyHint:true → previously-prompted read-only tools auto-approve. Mitigation: per-server trustAnnotations:false in McpServerConfig.\n- **HTTP/SSE servers** (default untrusted): no change for readOnlyHint. NEW: destructiveHint:true escalates to destructive tier → hard-blocks in exec_tool_chain. Pre-P1, those would prompt-but-not-block.\n- **mcp_airis_* RISK_TIERS overrides**: unchanged (operator overrides win, per Q5 = A).\n\n## Squash-merge\n\nRequired. The 5 implementation commits are scaffolding for review only.\n\n## Follow-ups (queued)\n\n- Settings UI for trustAnnotations toggle (currently config-JSON only)\n- idempotentHint runtime behavior (allow retry of failed idempotent calls)\n- openWorldHint warnings on approval card (analogous to destructive)\n- Per-server settings persistence to mcp-servers.json (verify existing serialization handles trustAnnotations round-trip)"
}
JSON
```

The PR body uses `\n` escapes for newlines because the heredoc pipes through python3's JSON parser. The output prints the PR URL and `mergeable` status.

- [ ] **Step 6: Confirm PR is mergeable**

```bash
TOKEN=$(grep "BONOBO_UI_GITEA_TOKEN" /home/ishevchenko/bonobo-terminal/server/.env | cut -d= -f2)
PR_NUMBER=<from previous step output>
curl -s "http://192.168.20.2:3032/api/v1/repos/m0nkey/bonobo-terminal/pulls/$PR_NUMBER" \
  -H "Authorization: token $TOKEN" | \
  python3 -c "import json,sys; r=json.load(sys.stdin); print(f'PR #{r[\"number\"]}: state={r[\"state\"]} mergeable={r[\"mergeable\"]}')"
```

Expected: `mergeable=True`. If `mergeable=False`, main has likely moved during the PR window — `git fetch origin main && git rebase origin/main`, resolve any conflicts, then `git push --force-with-lease`.

The reviewer focus areas (per spec): the trust-model decision (escalate-only for untrusted, lowering allowed for trusted), the `mock.module` test pattern (and the parameterisation fallback if interference appears), the `lookupMcpAnnotationTier` forward+compare lookup design, and the migration impact for HTTP/SSE servers with destructive annotations (new chain blocking behavior).
