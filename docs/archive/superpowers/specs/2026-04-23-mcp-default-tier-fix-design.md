# MCP Default Risk Tier Fix — Design Spec

**Date:** 2026-04-23
**Series:** P0 of three (P0 = this · P1 = MCP annotation consumption · P2 = built-in tool annotation parity)
**Branch:** `feat/mcp-default-tier-fix`
**Worktree:** `.worktrees/mcp-default-tier-fix/`

## 1. Purpose

Close the fail-open MCP approval bypass in `server/src/services/tools/commandRisk.ts`. Today, any tool name not present in the static `RISK_TIERS` map auto-approves on the normal execution path, while inside `exec_tool_chain` the same unknown tool requires a per-call prompt at `execute` tier. Any newly connected MCP server can register an arbitrary tool name (e.g. `mcp_evil_rm_rf`) and have its server-side handler execute without prompting the user.

This spec converges both paths on a single source of truth: unknown `mcp_*` tools default to `execute` tier and require user approval. Built-in tool behavior is unchanged. The hand-coded `mcp_airis_*` overrides in `RISK_TIERS` continue to take precedence.

## 2. Goals & non-goals

### Goals

- Eliminate auto-approval for any `mcp_*` tool name not explicitly mapped in `RISK_TIERS`.
- Both call paths (`mcpToolDispatch.tryMcpTool` and `chainExecutor` inner-call gating) resolve the same default tier from the same constant.
- Reflect the new default tier in the LLM-visible `ToolDefinition.riskTier` produced by `mcpToolAdapter` so the toolbox UI does not display stale `read` badges that runtime would prompt-for-approval anyway.
- Maintain regression safety for the three explicit Airis overrides and for all built-in tool behavior.
- Update `CLAUDE.md` so the documented behavior matches the new code.

### Non-goals

- Reading or honoring MCP `tool.annotations` from upstream servers — deferred to **P1**.
- Per-server trust toggles or annotation-derived tier escalation — deferred to **P1**.
- Adding annotation fields to `server/data/tool-definitions.json` for built-in tools — deferred to **P2**.
- Drift assertion between JSON `riskTier` and `commandRisk.RISK_TIERS` — deferred to **P2**.
- Re-tiering any existing built-in tool. The `if (!(name in RISK_TIERS)) return false;` short-circuit remains for the built-in case (hardening built-in resolution is a separate concern from the MCP fail-open).

## 3. Background

The relevant lines in `server/src/services/tools/commandRisk.ts` today (citations are pre-fix):

- L25-27 — three `mcp_airis_airis_*` entries hardcoded in `RISK_TIERS`.
- L154-217 — `getRiskTier(name, args)` looks up `RISK_TIERS[name]`; falls back to `?? "execute"` at L158.
- L222-229 — `needsApproval(name, args)` short-circuits with `if (!(name in RISK_TIERS)) return false;` and the inline comment *"Unknown tools default to read tier (auto-approved, e.g. MCP tools)."*

In `server/src/services/mcp/mcpToolAdapter.ts` at L50-57 the `mcpToolToDefinition()` helper hardcodes `riskTier: "read"` on the `ToolDefinition` it produces for the LLM-visible `<tools>` block and the toolbox UI payload.

In `server/src/services/tools/chainExecutor.ts` at L106-158 the chain-path inner-call binding calls `getRiskTier(fnName, argObj)` and gates `if (tier !== "read" && !state.approveAllRemaining)` for a per-call prompt.

The asymmetry — auto-approve on the normal path vs. per-call prompt inside chains — is documented in `CLAUDE.md` as *"MCP tools with unknown risk tier are gated as `execute` inside chains (stricter than the normal auto-approve path)"*. After this fix the parenthetical is wrong: the chain path is no longer stricter; it now matches.

## 4. Design

### 4.1 New constant

Add a single named constant in `server/src/services/tools/commandRisk.ts`, exported, near the top of the module alongside the other `RiskTier` definitions:

```ts
/**
 * Default risk tier applied to MCP tools whose names are not explicitly mapped in RISK_TIERS.
 * Matches the chain-executor's existing inner-call default. Set to "execute" so the standard
 * approval prompt fires once per call. Annotation-derived tiers (P1) may override.
 */
export const MCP_UNKNOWN_DEFAULT_TIER: RiskTier = "execute";
```

### 4.2 `getRiskTier()` change

`getRiskTier()` already returns `"execute"` for any name absent from `RISK_TIERS` via the `?? "execute"` fallback at L158. The only edit is renaming that literal to the new constant — no behavior change, just one source of truth:

```ts
function getRiskTier(name: string, args: unknown): RiskTier {
  // ... existing built-in argument-pattern logic for exec_command / ssh_run / exec_script ...
  return RISK_TIERS[name] ?? MCP_UNKNOWN_DEFAULT_TIER;
}
```

The behavioral fix lives entirely in `needsApproval()` — see §4.3. Splitting the change keeps the diff minimal and makes the bug fix visible in one place.

### 4.3 `needsApproval()` change

Special-case `mcp_*` ahead of the short-circuit:

```ts
function needsApproval(name: string, args: unknown): boolean {
  if (name.startsWith("mcp_") && !(name in RISK_TIERS)) {
    return true;  // unknown MCP tool → require approval at MCP_UNKNOWN_DEFAULT_TIER
  }
  if (!(name in RISK_TIERS)) return false;  // built-in fallback unchanged
  // ... existing per-tier / per-args logic ...
}
```

### 4.4 `mcpToolAdapter` display tier

In `server/src/services/mcp/mcpToolAdapter.ts` `mcpToolToDefinition()`:

```ts
return {
  name: qualifiedName,
  description: tool.description ?? "",
  parameters: tool.inputSchema ?? { type: "object", properties: {} },
  // TODO(P1): replace with annotation-derived tier (mcpAnnotationTier)
  riskTier: "execute",
};
```

The runtime authority remains `commandRisk.getRiskTier()`; this stamp is for display only. Bumping it to `execute` keeps the toolbox UI badge consistent with the prompt the user will actually see.

### 4.5 Behavior matrix after the fix

| Tool | Path | Pre-fix tier | Post-fix tier | Pre-fix prompt? | Post-fix prompt? |
|---|---|---|---|---|---|
| `mcp_airis_airis_find` (in `RISK_TIERS`) | normal | `read` | `read` | no | no |
| `mcp_airis_airis_find` | chain | `read` | `read` | no | no |
| `mcp_airis_airis_exec` (in `RISK_TIERS`) | normal | `execute` | `execute` | yes | yes |
| `mcp_unknown_anything` | normal | `read` (auto) | `execute` | **no (BUG)** | **yes (FIX)** |
| `mcp_unknown_anything` | chain | `execute` | `execute` | yes | yes |
| `read_file` (built-in, in `RISK_TIERS`) | normal | `read` | `read` | no | no |
| `unknown_builtin_no_in_map` | normal | auto-approved | auto-approved | no | no (out of scope) |

The only changed cells are the two `mcp_unknown_anything` rows (the bug) and indirectly the `mcpToolAdapter` display tier (cosmetic).

## 5. Tests

All assertions added to the existing `server/src/__tests__/services/tools/commandRisk.test.ts`. No new test files.

1. **`needsApproval("mcp_unknown_tool", {})` returns `true`** — primary fix assertion.
2. **`getRiskTier("mcp_unknown_tool", {})` returns `"execute"`** — primary fix assertion.
3. **`needsApproval("mcp_airis_airis_find", {})` returns `false`** — regression guard for the explicit `read` Airis override.
4. **`needsApproval("mcp_airis_airis_exec", {})` returns `true`** — regression guard for the explicit `execute` Airis override.
5. **`needsApproval("read_file", {})` returns `false`** — regression guard for built-in tool path (the short-circuit still fires for non-`mcp_` names).
6. **`MCP_UNKNOWN_DEFAULT_TIER === "execute"`** — direct equality assertion against the imported constant. Pins the value so a future repurpose (e.g. someone changing it to `"write"` for friction reasons) trips the test and forces a reviewer conversation.

The whole-suite delta against the current baseline (1190 pass / 120 fail / 26 skip / 1 error in this worktree) must be: **+6 passes (the new assertions), 0 new failures, 0 newly-skipped tests.** Existing chronic failures (Qdrant / Ollama / live-network dependencies) are out of scope for this fix.

## 6. Documentation

Two updates in `CLAUDE.md`:

1. **`exec_tool_chain` paragraph** — replace the parenthetical *"(stricter than the normal auto-approve path)"* with *"(matches the normal-path default for unknown MCP tools — see Tool safety guardrails)"*.
2. **Tool safety guardrails section** — add one bullet near the existing approval-tier discussion: *"Unknown MCP tools (any `mcp_*` name not explicitly mapped in `commandRisk.RISK_TIERS`) default to `execute` tier on both the normal path and inside `exec_tool_chain`. The static `RISK_TIERS` overrides — currently the three `mcp_airis_*` entries — take precedence."*

No README, frontend documentation, or other doc files need changes.

## 7. Migration / rollout impact

Existing users who routinely invoke MCP tools that are not in the `RISK_TIERS` map will start seeing per-call approval prompts where they did not before. This is the intended security improvement — the previous behavior was a CVE-class fail-open. Notable cases:

- **Airis-fronted MCP tools beyond the three explicit overrides** — every tool the Airis gateway exposes that does **not** match `mcp_airis_airis_find` / `mcp_airis_airis_schema` / `mcp_airis_airis_exec` (e.g. `mcp_airis_supabase:query`, `mcp_airis_context7:query-docs`, `mcp_airis_stripe:*`, `mcp_airis_cloudflare:*`). All currently auto-approve; will now prompt at `execute` per call.
- **SearXNG MCP server** (raidbox 3000, StreamableHTTP per CLAUDE.md) — internet search; read-only intent; not in `RISK_TIERS`. Will prompt per call until P1 honors the annotation.
- **Any user-installed stdio MCP server** — same behavior. Operators can hand-add an entry to `RISK_TIERS` if a tool is genuinely safe enough to warrant zero-prompt operation; this is the same workaround used today for Airis.

Crawl4AI (port 11235) and MeTube (port 8081) are not MCP-exposed in this codebase — they are HTTP services consumed via the built-in `web_scrape` and `download_media` tools — so this fix does not affect their approval behavior.

When P1 lands, the `readOnlyHint: true` annotation from these servers will (under an escalate-only trust policy) bring the prompt back to where the server claims the tier should be — but only when the operator has opted in to trusting that server's annotations.

## 8. Branch and PR shape

- **Worktree:** `/home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/`
- **Branch:** `feat/mcp-default-tier-fix` (off `main` at `b8ff53e`)
- **Single commit** containing source + tests + CLAUDE.md updates
- **PR title:** `fix(security): require approval for unknown MCP tools (close fail-open bypass)`
- **PR body:** brief — link this spec, paste the behavior matrix from §4.5, note that P1 (annotation consumption) and P2 (built-in annotation parity) are queued separately
- **Reviewer focus:** §4.2 + §4.3 logic, §5 test coverage, §7 acceptance of the new prompt friction for Crawl4AI / MeTube / SearXNG users

## 9. Out-of-scope follow-ups (queued)

- **P1 — MCP annotation consumption.** Persist `tool.annotations` and `tool.title` through `McpToolInfo`; introduce `mcpAnnotationTier()` that may *escalate* (never lower) the platform default; per-server `trustAnnotations` toggle in `McpServerConfig`; UI badges on the tool card and approval prompt; `mcpToolAdapter` switches its display tier to the annotation-derived value, replacing the `TODO(P1)` comment from §4.4.
- **P2 — Built-in annotation parity.** Add optional `title`, `annotations.{readOnlyHint,destructiveHint,idempotentHint,openWorldHint}`, `category`, `deprecated` fields to `tool-definitions.schema.json`; backfill all 35 entries; teach `formatToolForPrompt` to emit annotations to the LLM; add a startup drift assertion that warns when JSON `riskTier` disagrees with `RISK_TIERS[name]` (and fix the existing `generate_video` drift in passing).
