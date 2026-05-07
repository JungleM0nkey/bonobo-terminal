# MCP Annotation Consumption — Design Spec

**Date:** 2026-04-24
**Series:** P1 of three (P0 = MCP fail-open fix, shipped PR #15 · P2 = built-in tool annotation parity, shipped PR #21 · **P1 = this**)
**Branch:** `feat/mcp-annotations`
**Worktree:** `.worktrees/mcp-annotations/`
**Off main at:** `4fe59a1`

## 1. Purpose

Honor MCP-spec `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and `tool.title` from connected MCP servers. Trusted servers (default: stdio transport) can lower the platform-default `execute` tier to `read` via `readOnlyHint: true`; untrusted servers (default: HTTP/SSE) can only escalate via `destructiveHint: true`. Operator's hand-coded `RISK_TIERS` overrides remain absolute.

This is the third and final piece of the annotations series:
- **P0 (PR #15, merged 2026-04-23)** closed the fail-open MCP approval bypass and introduced `MCP_UNKNOWN_DEFAULT_TIER = "execute"`.
- **P2 (PR #21, merged 2026-04-24)** added the `ToolAnnotations` interface, `displayLabel(payload, tool)` helper, `EnrichedTool.annotations` slot, and the WebSocket `displayName` payload field for built-in tools.
- **P1 (this spec)** plumbs the same surfaces for MCP tools and adds the trust-aware tier resolution.

Today: `mcpClient.fetchTools()` (line 339) strips `t.annotations` and `t.title`. `McpToolInfo` doesn't carry them. `mcpToolAdapter.mcpToolToDefinition()` hardcodes `riskTier: "execute"` with a `TODO(P1)` marker (line 58). `McpServerConfig` has no trust toggle. `idempotentHint` and `openWorldHint` are display-only in this PR (no runtime behavior change).

## 2. Goals & non-goals

### Goals

- Extend `McpToolInfo` with `title?: string` and `annotations?: ToolAnnotations`.
- Update `fetchTools()` to copy both fields through from the SDK response.
- Extend `McpServerConfig` with `trustAnnotations?: boolean` (transport-derived default; per-server explicit override).
- Create a pure resolver `mcpAnnotationTier(annotations, trusted): RiskTier | undefined` with the documented trust semantics.
- Update `mcpToolAdapter.mcpToolToDefinition()` to populate `title`, `annotations`, and the annotation-derived `riskTier` on the produced `ToolDefinition`. Replace the `TODO(P1)` marker with a comment pointing at the resolver.
- Update `commandRisk.getRiskTier()` and `needsApproval()` to consult the resolver for `mcp_*` names absent from `RISK_TIERS`. Priority order: `RISK_TIERS[name] → annotation tier (if trusted) → MCP_UNKNOWN_DEFAULT_TIER`.
- Render a destructive-warning Alert in the `ChatMessage.tsx` approval card whenever `toolCall.riskTier === "destructive"` (works for both built-in destructive tools and MCP tools that escalated via annotation).
- Update CLAUDE.md to document the trust model + the new tier-resolution priority order.

### Non-goals

- **`idempotentHint` runtime behavior** (e.g. allow retry of failed idempotent calls). Display-only via toolbox badges only.
- **`openWorldHint` UI badges/warnings on the approval card.** Display-only via toolbox badges only.
- **Settings UI for the `trustAnnotations` toggle.** P1 adds the schema field + transport-derived defaults; operators can opt out per-server by editing config JSON. The settings panel checkbox is a small follow-up.
- **Annotation-driven duplicate-call detection bypass.** Separate feature.
- **Dropping the 3 `mcp_airis_*` overrides in `RISK_TIERS`.** Operator overrides are absolute (per Q5 = A); the entries stay as a safety net.
- **`title` validation** — we trust whatever the MCP server sends. Empty strings + unicode handled by React's normal text rendering.

## 3. Background

The relevant existing code paths post-P0/P2:

- **`server/src/services/mcp/mcpClient.ts:339-345`** — `fetchTools()` maps SDK response to `McpToolInfo` and strips `t.annotations` + `t.title`.
- **`server/src/services/mcp/mcpClient.ts` interfaces** — `McpToolInfo` has `qualifiedName/name/serverName/description/inputSchema`. `McpServerConfig` has `name/transport/url/command/args/env/cwd/...` but no trust toggle.
- **`server/src/services/mcp/mcpToolAdapter.ts:55-59`** — `mcpToolToDefinition()` produces `ToolDefinition` with hardcoded `riskTier: "execute"` and a `TODO(P1)` comment pointing at this work.
- **`server/src/services/tools/commandRisk.ts`** — `RISK_TIERS` has 3 hand-coded `mcp_airis_*` entries (`airis_find:read`, `airis_schema:read`, `airis_exec:execute`). `getRiskTier()` returns `RISK_TIERS[name] ?? MCP_UNKNOWN_DEFAULT_TIER` (= `"execute"`). `needsApproval()` returns `true` for any `mcp_*` name not in `RISK_TIERS` (per P0).
- **`server/src/types/index.ts:22`** — `ToolAnnotations` interface exists (added in P2): `{readOnlyHint?, destructiveHint?, idempotentHint?, openWorldHint?, [key: string]: unknown}`.
- **`server/src/types/index.ts:40`** — `ToolDefinition.annotations?: ToolAnnotations` exists (added in P2).
- **`src/utils/displayLabel.ts:20`** — `displayLabel(payload, tool)` 3-layer fallback helper (added in P2).
- **`src/components/chat/ChatMessage.tsx`** — uses `displayLabel(toolCall)` for the approval card header (added in P2). No annotation badges yet on this surface.
- **`src/components/settings/ToolRow.tsx`** — renders annotation badges from `tool.annotations` (added in P2). Iterates regardless of source — built-in or MCP. Currently MCP tools have no `annotations` populated, so badges don't render.

The MCP spec defines `tool.annotations` as an extensible vocabulary — the spec mandates clients **MUST** treat them as untrusted unless the server itself is trusted. P0's research bundle (the no-longer-existing `/tmp/mcp-annotations-research.md` from earlier in the series) summarized: VS Code Copilot uses `readOnlyHint` to skip its confirmation dialog when honored; ChatGPT requires all four for App Store submission; Claude Code uses `readOnlyHint` for parallel-execution scheduling. None of those clients emit annotations to the model — they're a client-side concern. Bonobo follows the same pattern (`formatToolForPrompt` strips annotations per P2 §10).

> **Research artifact note:** P1 reuses the same research artifacts produced for P0/P2 (MCP spec deep-dive, client-side audit, LLM-emission research). They lived at `/tmp/mcp-*.md` paths during the original brainstorming sessions; conclusions are captured in P0/P2 specs (still in the repo) and in this spec's §1, §3, §10. No new research bundle was needed for P1 — the trust model and tier semantics were settled in P0's research.

## 4. Design

### 4.1 `McpToolInfo` + `McpServerConfig` extensions

`server/src/services/mcp/mcpClient.ts` — extend the existing interfaces:

```ts
export interface McpToolInfo {
  qualifiedName: string;
  name: string;
  serverName: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  // === NEW (P1) ===
  title?: string;
  annotations?: ToolAnnotations;
  /**
   * The "mcp_<serverName>_<toolName>" prefixed identifier as exposed to the
   * LLM and to the runtime risk tier resolver. Stamped by mcpToolAdapter at
   * the moment it produces the ToolDefinition (see §4.7). Lets
   * lookupMcpAnnotationTier do exact lookups without reversing the
   * `qualifiedName.replace(/\./g, "_")` munging — see §4.5 caveat.
   */
  prefixedName?: string;
}

export interface McpServerConfig {
  name: string;
  transport: "sse" | "stdio" | "streamable-http";
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  // ... existing fields ...
  // === NEW (P1) ===
  /**
   * When true, the server's tool annotations may LOWER the runtime risk tier
   * (e.g. `readOnlyHint: true` → "read" instead of the platform default "execute").
   * When false or undefined (and no transport-derived default fires), annotations
   * can only ESCALATE the tier (`destructiveHint: true` is always honored).
   *
   * Default: derived from transport via defaultTrust() — `stdio` is trusted,
   * `sse` and `streamable-http` are not. Per-server explicit value overrides.
   */
  trustAnnotations?: boolean;
}
```

Import `ToolAnnotations` from `../../types/index.js`. The `[key: string]: unknown` index signature on `ToolAnnotations` (added in P2) makes the field forward-compatible with future MCP annotation vocabulary additions.

### 4.2 `defaultTrust(transport)` helper

In `mcpClient.ts` near the `McpServerConfig` interface:

```ts
/**
 * Per-transport default for trustAnnotations when McpServerConfig.trustAnnotations
 * is undefined. stdio = locally-installed binary the operator chose to install →
 * trusted by default. sse/streamable-http = network-reachable, often third-party →
 * untrusted by default. Operator can override with explicit trustAnnotations.
 */
function defaultTrust(transport: "sse" | "stdio" | "streamable-http"): boolean {
  return transport === "stdio";
}

/** Effective trust level for a server. Explicit config wins over transport default. */
function effectiveTrust(config: McpServerConfig): boolean {
  return config.trustAnnotations ?? defaultTrust(config.transport);
}
```

The `connect()` flow stores the resolved trust on the per-server `ServerEntry` (existing internal structure) so subsequent calls don't re-resolve.

### 4.3 `fetchTools()` mapping update

In `mcpClient.ts:339-345`, change the `.map()` body to include `title` and `annotations`:

```ts
return response.tools.map((t) => ({
  qualifiedName: `${serverName}.${t.name}`,
  name: t.name,
  serverName,
  description: t.description,
  inputSchema: t.inputSchema as Record<string, unknown>,
  title: t.title,                    // NEW
  annotations: t.annotations,        // NEW
}));
```

The MCP TypeScript SDK ships these fields on the `Tool` schema (verified in P0's audit at `node_modules/@modelcontextprotocol/sdk/.../types.js:1221-1248`). The mapping is a straight passthrough — no transformation, no defaulting.

### 4.4 `mcpAnnotationTier()` resolver (new file)

Create `server/src/services/mcp/mcpAnnotationTier.ts`:

```ts
import type { ToolAnnotations, RiskTier } from "../../types/index.js";

/**
 * Maps MCP ToolAnnotations + trust signal to a RiskTier override.
 *
 * Trust semantics:
 *   - destructiveHint: true → ALWAYS escalates to "destructive" (regardless of trust).
 *     Safety > UX. A server warning us about a destructive tool is honored even from
 *     untrusted sources; we'd rather over-prompt than miss a real risk signal.
 *   - readOnlyHint: true → only HONORED when trusted. An untrusted server claiming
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
  // (server contradiction), destructive wins. Readers who care about retry-safety
  // would inspect idempotentHint separately.
  if (annotations.destructiveHint === true) return "destructive";

  // Lowering only available to trusted servers.
  if (trusted && annotations.readOnlyHint === true) return "read";

  // No tier signal.
  return undefined;
}
```

Pure function. No I/O. No imports beyond types. Trivial to test.

### 4.5 `lookupMcpAnnotationTier()` integration helper

The resolver in §4.4 is pure but `commandRisk.getRiskTier` doesn't have direct access to `mcpClient.getCachedTools()` (would create a circular import — `mcpClient` already pulls things from `services/tools/`). Add a small helper, also in `mcpAnnotationTier.ts`:

```ts
import { mcpClient } from "./mcpClient.js";
import type { RiskTier } from "../../types/index.js";

/**
 * Look up an MCP tool by its prefixed name (e.g. "mcp_airis_airis_find") and
 * resolve its annotation-derived tier honoring the per-server trust signal.
 *
 * Returns undefined when:
 *   - the name doesn't have the mcp_ prefix
 *   - no cached MCP tool has been stamped with that prefixed name (not yet
 *     discovered, or the adapter hasn't run for it)
 *   - the resolver returns undefined (no tier-relevant annotation)
 *
 * Used by commandRisk.getRiskTier as priority level 2 in the resolution order.
 */
export function lookupMcpAnnotationTier(name: string): RiskTier | undefined {
  if (!name.startsWith("mcp_")) return undefined;
  const cached = mcpClient.getCachedTools();  // existing API, returns McpToolInfo[]
  // Exact match on the stamped prefixedName — set by mcpToolAdapter at the
  // moment of ToolDefinition production. No string surgery, no round-trip
  // ambiguity (see §4.5 caveat below).
  const tool = cached.find((t) => t.prefixedName === name);
  if (!tool) return undefined;
  const trusted = mcpClient.isServerTrusted(tool.serverName);
  return mcpAnnotationTier(tool.annotations, trusted);
}
```

**§4.5 caveat — name munging is one-way.** `mcpToolAdapter.ts:52` builds the prefixed name as `"mcp_" + tool.qualifiedName.replace(/\./g, "_")`. Reversing this (`name.slice(4).replace(/_/g, ".")`) is **not bijective** — if a tool's original `qualifiedName` already contained `_`, the round trip is ambiguous. Today no Airis-fronted tool exhibits the ambiguity, but the lookup function above sidesteps the problem entirely by doing an exact match on the `prefixedName` field that the adapter stamps onto `McpToolInfo` (see §4.1 + §4.7). The adapter is the only writer of `prefixedName`; consumers never reverse-engineer it.

**Discovery-order edge case:** between `mcpClient.fetchTools()` populating `McpToolInfo` and `mcpToolAdapter.getMcpTools()` running for the first time, `prefixedName` is `undefined` and `lookupMcpAnnotationTier` returns `undefined` (caller falls through to `MCP_UNKNOWN_DEFAULT_TIER`). This is the safe failure mode — newly-discovered tools that the LLM hasn't yet been offered through the adapter pipeline default to `execute`. In practice the adapter runs at every chat round, so the window is short.

### 4.6 `mcpClient.isServerTrusted()` API (new)

In `mcpClient.ts`, add a public method on the `mcpClient` singleton:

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

`effectiveTrust()` is the helper from §4.2. The `ServerEntry` already stores `config` per existing convention.

### 4.7 `mcpToolAdapter.mcpToolToDefinition()` change

In `mcpToolAdapter.ts:50-59`, replace the body and add the `trusted` parameter:

```ts
import { mcpAnnotationTier } from "./mcpAnnotationTier.js";
import { mcpClient } from "./mcpClient.js";
import { MCP_UNKNOWN_DEFAULT_TIER } from "../tools/commandRisk.js";  // already exists from P0

function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  const trusted = mcpClient.isServerTrusted(tool.serverName);
  const tier = mcpAnnotationTier(tool.annotations, trusted) ?? MCP_UNKNOWN_DEFAULT_TIER;
  const prefixedName = "mcp_" + tool.qualifiedName.replace(/\./g, "_");

  // Side-effect: stamp the prefixed name back onto the McpToolInfo so
  // lookupMcpAnnotationTier can do exact lookups without reversing the munging.
  tool.prefixedName = prefixedName;

  return {
    name: prefixedName,
    title: tool.title,                              // NEW — surfaced via displayLabel
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    riskTier: tier,                                 // CHANGED — was hardcoded "execute"
    annotations: tool.annotations,                  // NEW — flows to ToolRow badges
    // Display tier mirrors commandRisk.getRiskTier resolution. Annotations flow
    // through for UI badges; the runtime tier is computed by mcpAnnotationTier
    // (see services/mcp/mcpAnnotationTier.ts).
  };
}
```

The `TODO(P1)` comment from P2 is removed — the work it pointed at is now done.

### 4.8 `commandRisk.getRiskTier()` priority order

In `commandRisk.ts`, `getRiskTier()` becomes (showing only the changed prefix; existing arg-aware logic for `exec_command`/`ssh_run`/`exec_script` remains untouched after this prefix):

```ts
import { lookupMcpAnnotationTier } from "../mcp/mcpAnnotationTier.js";

export function getRiskTier(
  toolName: string,
  args?: Record<string, unknown>,
): RiskTier {
  // Priority 1: operator's hand-coded entry. ALWAYS wins.
  if (toolName in RISK_TIERS) {
    // ... existing per-tier / per-args logic for the entry ...
    return RISK_TIERS[toolName];  // simplified — preserve existing arg-aware overlays
  }

  // Priority 2: MCP annotation-derived tier (only when server is trusted, or
  // when annotation is destructive — see mcpAnnotationTier semantics).
  if (toolName.startsWith("mcp_")) {
    const annotationTier = lookupMcpAnnotationTier(toolName);
    if (annotationTier !== undefined) return annotationTier;
  }

  // Priority 3: built-in argument-aware logic (exec_command, ssh_run, exec_script).
  // ... existing ARG_AWARE_TOOLS handling — unchanged ...

  // Priority 4: platform default.
  return MCP_UNKNOWN_DEFAULT_TIER;
}
```

`needsApproval()` in `commandRisk.ts` does the same priority-respecting lookup — it already calls `getRiskTier()` so the refactor is automatic. The existing P0 `mcp_*` short-circuit (lines 224-231) stays as-is — when the annotation tier resolves to `"read"` for a trusted server, `needsApproval` correctly returns `false` (no prompt) because `tier === "read"` is the existing exit condition.

### 4.9 Destructive warning on approval card

In `src/components/chat/ChatMessage.tsx`, in the JSX block that renders the approval modal (after the `displayLabel` header from P2, before the args display), add:

```tsx
import { Alert } from "@bonobo/ui";

// ... in approval card JSX:
{toolCall.riskTier === "destructive" && (
  <Alert color="red" variant="light" className={classes.destructiveWarning}>
    This tool reports itself as <strong>destructive</strong> — it may permanently delete or overwrite data. Review the arguments carefully before approving.
  </Alert>
)}
```

Add to `ChatMessage.module.css`:

```css
.destructiveWarning {
  margin-bottom: var(--bonobo-space-3, 12px);
}
```

Conditional fires for:
- Built-in tools tagged `destructive` in `RISK_TIERS` (already happens at runtime; warning is new)
- MCP tools where annotation-derived tier is `destructive` (new behavior post-P1)
- Built-in tools where arg-aware logic escalated to destructive (e.g. `exec_command "rm -rf /"`)

### 4.10 Toolbox MCP-tool badges — already works

P2's `ToolRow.tsx` renders `tool.annotations` badges with strict `=== true` guards. P2's `routes/toolbox.ts` builds `EnrichedTool` from the `ToolDefinition` and includes the `annotations` field. After P1's `mcpToolAdapter` change in §4.7 populates `annotations` on MCP `ToolDefinition`s, those badges render automatically — no React/CSS code changes for the toolbox surface.

Same applies to `tool.title` — P2's `displayLabel(undefined, tool)` already calls in `ToolRow`. Once `mcpToolAdapter` populates `title`, the friendly label renders.

## 5. PR / commit shape

**Worktree:** `/home/ishevchenko/bonobo-terminal/.worktrees/mcp-annotations/`
**Branch:** `feat/mcp-annotations` (off `main` at `4fe59a1`)

**Commits (estimated 5):**

1. `feat(mcp): plumb tool.annotations + tool.title through fetchTools` — `McpToolInfo` extension (`title?`, `annotations?`, `prefixedName?` per §4.5 caveat). `fetchTools()` mapping update. Test asserting fields flow through. No behavior change yet (consumers don't read the new fields).
2. `feat(mcp): add trustAnnotations to McpServerConfig with transport-derived default` — schema field + `defaultTrust()` + `effectiveTrust()` helpers + `mcpClient.isServerTrusted()` API. Per-server trust resolution at connect time. No behavior change yet.
3. `feat(mcp): add mcpAnnotationTier resolver` — new `services/mcp/mcpAnnotationTier.ts` with both pure resolver + `lookupMcpAnnotationTier` integration helper. 8 unit tests on the pure resolver. Not yet wired into commandRisk.
4. `feat(mcp): wire annotation-derived tier through commandRisk + mcpToolAdapter` — `getRiskTier` priority order update + `mcpToolAdapter.mcpToolToDefinition` consumes the resolver, populates `title`/`annotations`/`prefixedName`. Drops the `TODO(P1)` comment. 4 priority-order tests in commandRisk.test.ts.
5. `feat(ui): destructive-warning Alert on approval card; CLAUDE.md updates` — `<Alert>` conditional in `ChatMessage.tsx` + CSS module rule + CLAUDE.md sentence about `trustAnnotations` + the new tier-resolution priority order documented.

5 commits. Smaller than P2 (8) — tighter scope, more reuse from P2's foundation.

## 6. Testing

Five surfaces:

1. **`mcpAnnotationTier` resolver unit tests** in `server/src/__tests__/services/mcp/mcpAnnotationTier.test.ts` (new). Pure function, no mocking. 8 cases:
   - `(undefined, true)` → `undefined`
   - `({readOnlyHint: true}, false)` → `undefined` (untrusted lowering ignored)
   - `({readOnlyHint: true}, true)` → `"read"` (trusted lowering honored)
   - `({destructiveHint: true}, false)` → `"destructive"` (untrusted escalation honored)
   - `({destructiveHint: true}, true)` → `"destructive"` (trusted escalation honored)
   - `({readOnlyHint: true, destructiveHint: true}, true)` → `"destructive"` (escalation precedence over lowering)
   - `({idempotentHint: true}, true)` → `undefined` (no tier signal)
   - `({openWorldHint: true}, true)` → `undefined` (no tier signal)

2. **`fetchTools()` annotation passthrough test** — extend or create `server/src/__tests__/services/mcp/mcpClient.test.ts`. Mock the SDK response with `annotations: {readOnlyHint: true}` and `title: "Foo"`, assert the resulting `McpToolInfo` carries both fields. Catches the regression where annotations get stripped at the boundary.

3. **`mcpToolAdapter` tier-derivation test** — extend `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts` (created in P0). Three new cases:
   - Trusted server + `readOnlyHint: true` → `ToolDefinition.riskTier === "read"`
   - Untrusted server + `readOnlyHint: true` → `ToolDefinition.riskTier === "execute"` (default)
   - Untrusted server + `destructiveHint: true` → `ToolDefinition.riskTier === "destructive"`

4. **`commandRisk` priority-order test** — extend `server/src/__tests__/services/tools/commandRisk.test.ts`. Four cases verifying the priority resolver:
   - `mcp_airis_airis_find` (in `RISK_TIERS`) → `"read"` regardless of annotation (operator override wins)
   - `mcp_unknown_with_readonly_trusted` → `"read"` (annotation honored when trusted)
   - `mcp_unknown_with_readonly_untrusted` → `"execute"` (lowering ignored — falls to default)
   - `mcp_unknown_no_annotation` → `"execute"` (platform default unchanged)
   
   The trust signal for these tests comes from the `lookupMcpAnnotationTier` integration helper. **Test design:** parameterise the helper to accept an injectable `getCachedTools` and `isServerTrusted` (default to the real `mcpClient` instance) — same pattern that P2's drift assertion proved out. Tests pass synthetic arrays + a fake trust function. No module mocking required.

5. **Frontend Alert visibility** — manual smoke (no e2e — that's still a deferred-skip placeholder from P2 §7 #6). Trigger an approval for `exec_command "rm -rf /tmp/test"` (escalates to destructive via existing `DESTRUCTIVE_PATTERNS`), verify the red Alert renders above the args. Optional follow-up: add a Playwright e2e once the LLM-stub harness exists.

**Acceptance:** record the baseline (`bun test` whole-suite count) at the START of implementation in this worktree off post-P2 main (`4fe59a1`); end state is `+N passes` where N = count of new `it()` blocks (target: ~15 new assertions across the four backend surfaces above), with `0 new failures` vs that recorded baseline. Same flakiness window as P0/P2 — full suite has ~3-test variance from pre-existing parallel-runner pollution; verify any apparent regression via stash-comparison before treating it as real.

**No drift assertion changes needed.** P2's `assertNoToolTierDrift` only compares JSON `riskTier` against `RISK_TIERS[name]` for entries in BOTH. MCP tools are in neither, so they skip cleanly. Annotations don't change drift surface.

## 7. Migration impact

- **Trusted stdio servers** (the operator's own installed binaries) — start honoring `readOnlyHint: true`. UX win: previously-prompted read-only calls now auto-approve (no prompt). **Risk:** if a stdio server lies about read-only, the operator gets a silent runtime where they previously had a prompt. Mitigation: per-server `trustAnnotations: false` escape hatch in config.
- **HTTP/SSE servers** (default untrusted) — no behavior change for `readOnlyHint`. **NEW:** `destructiveHint: true` from these servers now escalates the tier to `destructive`, which means hard-block in `exec_tool_chain` (existing behavior of the destructive tier). Pre-P1, those servers' destructive tools were treated as `execute` — would prompt but not block in chains. Worth highlighting in the PR migration impact section.
- **Operators with `mcp_airis_*` in `RISK_TIERS`** — no change. Operator overrides always win (Q5 = A).
- **Drift assertion** — unchanged. Continues to pass for the existing 42 built-in tools + the 3 Airis overrides.

## 8. Out-of-scope follow-ups

- **Settings UI for `trustAnnotations` toggle** — checkbox in MCP server settings panel. Today operators edit config JSON. Small follow-up; doesn't block the trust model from working.
- **`idempotentHint` runtime behavior** — allow retry of failed idempotent calls (currently the orchestrator short-circuits all duplicates). Separate safety call.
- **`openWorldHint` runtime behavior** — could surface a "reaches external systems" warning on approval cards (analogous to destructive). Decided display-only in P1 (Q4).
- **Drop the 3 `mcp_airis_*` overrides** — operator overrides are absolute (Q5). The entries stay as a safety net even though Airis annotates correctly.
- **MCP `outputSchema` honoring** — unrelated to annotations. Future work.
- **Annotation-derived parallel dispatch** (Claude Code's `readOnlyHint` → 2× tool-call parallelism) — interesting future feature; out of scope here.
- **Per-server settings persistence to `mcp-servers.json`** — `McpServerConfig.trustAnnotations` will need to round-trip through JSON config. Likely already handled by existing serialization; verify in commit 2.
