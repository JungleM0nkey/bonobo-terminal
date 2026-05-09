# MCP Default Risk Tier Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the fail-open MCP approval bypass — unknown `mcp_*` tools must require user approval at `execute` tier on both the normal execution path and inside `exec_tool_chain`.

**Architecture:** Single named constant `MCP_UNKNOWN_DEFAULT_TIER = "execute"` in `commandRisk.ts` becomes the source of truth. `getRiskTier()` already returns the right tier for unknown names — we just rename the magic string to the constant. The behavioral fix is a one-branch addition in `needsApproval()` that special-cases `mcp_*` names absent from `RISK_TIERS` to require approval. `mcpToolAdapter` bumps its display-only `riskTier` stamp from `read` to `execute` so the toolbox UI matches the runtime prompt the user will see.

**Tech Stack:** Bun (runtime + test runner), TypeScript, `bun:test` for unit tests. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-04-23-mcp-default-tier-fix-design.md`

**Branch:** `feat/mcp-default-tier-fix` off `main` (worktree at `.worktrees/mcp-default-tier-fix/`)

**Baseline (recorded 2026-04-23 in this worktree):** `1190 pass · 26 skip · 120 fail · 1 error · 1336 tests · 88 files`. The 120 failures are all chronic infra-dependent (Qdrant / Ollama / live-network / live-HF). Acceptance: `+7 passes` (2 from Task 1, 4 from Task 2, 1 from Task 3) and **0 new failures**. The spec's §5 lists 6 enumerated assertions; this plan adds one defensive constant-equals-behavior tie test in Task 1 step 1 to detect drift if anyone separates the constant from its consumers in `getRiskTier`.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `server/src/services/tools/commandRisk.ts` | modify | Add `MCP_UNKNOWN_DEFAULT_TIER` constant. Replace literal `"execute"` at L158 with the constant. Add `mcp_*` override in `needsApproval` at L224-229 to require approval for unknown MCP tools. |
| `server/src/__tests__/services/tools/commandRisk.test.ts` | modify | Append a new `describe("MCP unknown tool default tier", ...)` block with 5 assertions: pin constant value, behavior of `getRiskTier`, behavior of `needsApproval`, regression guards for the three `mcp_airis_*` overrides and the built-in path. |
| `server/src/services/mcp/mcpToolAdapter.ts` | modify | One-line change at L55: `riskTier: "read"` → `riskTier: "execute"` with `// TODO(P1)` comment. Display-only — runtime authority is unchanged. |
| `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts` | create | New file; one test that asserts `mcpToolToDefinition()` returns `riskTier: "execute"`. Existing `mcp/` test directory has no adapter coverage — this is the first test there. |
| `CLAUDE.md` | modify | Update the `exec_tool_chain` bullet at L216 (the parenthetical "stricter than the normal auto-approve path" becomes wrong post-fix). Add one bullet to the Tool safety guardrails block documenting the new MCP default. |

No new directories, no schema changes, no UI changes, no migrations.

---

## Task 1: Introduce `MCP_UNKNOWN_DEFAULT_TIER` constant + thread through `getRiskTier()`

This task is a pure refactor with a pinned-value test. No behavioral change — the existing `?? "execute"` literal is the same value as the new constant. We commit it separately so blame on the security fix in Task 2 is clean.

**Files:**
- Modify: `server/src/services/tools/commandRisk.ts:1-9` (add constant) and `:158` (replace literal)
- Test: `server/src/__tests__/services/tools/commandRisk.test.ts` (append a new describe block at end of file)

- [ ] **Step 1: Write the failing test** in a new describe block at the end of `server/src/__tests__/services/tools/commandRisk.test.ts`

```ts
// ---------------------------------------------------------------------------
// MCP unknown tool default tier (closes fail-open approval bypass)
// ---------------------------------------------------------------------------

import { MCP_UNKNOWN_DEFAULT_TIER } from "../../../services/tools/commandRisk.js";

describe("MCP_UNKNOWN_DEFAULT_TIER constant", () => {
  it("is exactly 'execute' (pinned)", () => {
    // Pinning this value forces a reviewer conversation if anyone retunes it
    // to "write" for friction reasons or to "destructive" for paranoia.
    expect(MCP_UNKNOWN_DEFAULT_TIER).toBe("execute");
  });

  it("is the value getRiskTier returns for unknown mcp_* tools", () => {
    expect(getRiskTier("mcp_unknown_tool", {})).toBe(MCP_UNKNOWN_DEFAULT_TIER);
  });
});
```

Note: the existing import at the top of the file is `import { getRiskTier, needsApproval } from "../../../services/tools/commandRisk.js";`. Add `MCP_UNKNOWN_DEFAULT_TIER` to that existing import — do not write a second import line — but show it inline in the new describe block here for clarity.

- [ ] **Step 2: Run the test, verify it fails**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun test src/__tests__/services/tools/commandRisk.test.ts 2>&1 | tail -10
```

Expected: TypeScript / module-load error mentioning `MCP_UNKNOWN_DEFAULT_TIER` is not exported from `commandRisk`. The two new `it` blocks should not run; everything else should still pass (`121 pass` or whatever the existing count is, plus the failure on import).

- [ ] **Step 3: Add the constant and consume it in `getRiskTier`**

In `server/src/services/tools/commandRisk.ts`, immediately after the existing `import` lines and the `CURL_WRITE_FLAGS` declaration (so above the `RISK_TIERS` map at line 8), insert:

```ts
/**
 * Default risk tier applied to MCP tools whose names are not explicitly mapped in RISK_TIERS.
 * Matches the chain-executor's existing inner-call default. Set to "execute" so the standard
 * approval prompt fires once per call. Annotation-derived tiers (P1 — see
 * docs/superpowers/specs/2026-04-23-mcp-default-tier-fix-design.md §9) may override.
 */
export const MCP_UNKNOWN_DEFAULT_TIER: RiskTier = "execute";
```

Then in the same file at line 158, change:

```ts
const baseTier = RISK_TIERS[toolName] ?? "execute";
```

to:

```ts
const baseTier = RISK_TIERS[toolName] ?? MCP_UNKNOWN_DEFAULT_TIER;
```

- [ ] **Step 4: Run the test, verify it passes**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun test src/__tests__/services/tools/commandRisk.test.ts 2>&1 | tail -6
```

Expected: All commandRisk tests pass, including the two new ones. No existing test newly fails.

- [ ] **Step 5: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun run typecheck 2>&1 | tail -5
```

Expected: 0 errors.

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
git add server/src/services/tools/commandRisk.ts server/src/__tests__/services/tools/commandRisk.test.ts && \
git commit -m "refactor(commandRisk): extract MCP_UNKNOWN_DEFAULT_TIER constant"
```

---

## Task 2: Fix `needsApproval()` to require approval for unknown MCP tools

This is the security fix. Before this task, calling `needsApproval("mcp_anything_not_in_RISK_TIERS", {})` returns `false` → no prompt → server-side handler runs without user consent. After this task, it returns `true` → standard approval prompt → user decides.

**Files:**
- Modify: `server/src/services/tools/commandRisk.ts:224-229` (one-branch addition)
- Test: `server/src/__tests__/services/tools/commandRisk.test.ts` (extend the same describe block from Task 1)

- [ ] **Step 1: Write the failing tests** — append inside the existing `describe("MCP unknown tool default tier", ...)` block from Task 1, **after** the two `it` blocks already there:

```ts
  it("needsApproval returns true for an unknown mcp_* tool (the bug fix)", () => {
    expect(needsApproval("mcp_evil_rm_rf", {})).toBe(true);
    expect(needsApproval("mcp_some_new_server_some_tool", {})).toBe(true);
  });

  it("getRiskTier returns 'execute' for an unknown mcp_* tool", () => {
    expect(getRiskTier("mcp_evil_rm_rf", {})).toBe("execute");
  });

  it("preserves the explicit mcp_airis_* overrides from RISK_TIERS", () => {
    // airis_find / airis_schema are explicitly tier "read" → no approval
    expect(needsApproval("mcp_airis_airis_find", {})).toBe(false);
    expect(needsApproval("mcp_airis_airis_schema", {})).toBe(false);
    // airis_exec is explicitly tier "execute" → approval required
    expect(needsApproval("mcp_airis_airis_exec", {})).toBe(true);
  });

  it("does not change built-in tool approval behavior (regression guard)", () => {
    // built-in read tier — auto-approved
    expect(needsApproval("read_file", {})).toBe(false);
    expect(needsApproval("search_code", {})).toBe(false);
    // built-in execute tier — approval required
    expect(needsApproval("write_file", {})).toBe(true);
    expect(needsApproval("exec_command", { command: "rm important.txt" })).toBe(true);
    // unknown built-in (not prefixed with mcp_) keeps the existing short-circuit auto-approve
    expect(needsApproval("totally_unknown_builtin_tool", {})).toBe(false);
  });
```

- [ ] **Step 2: Run the tests, verify the new ones fail**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun test src/__tests__/services/tools/commandRisk.test.ts 2>&1 | tail -15
```

Expected: The new "needsApproval returns true for an unknown mcp_* tool" assertions fail with `expected true, received false`. The other three new `it` blocks pass without code changes (regression guards already work). The existing test file's prior assertions remain green.

- [ ] **Step 3: Apply the fix to `needsApproval`**

In `server/src/services/tools/commandRisk.ts`, replace the function body at lines 224-229:

```ts
export function needsApproval(toolName: string, args?: Record<string, unknown>): boolean {
  // Unknown tools default to auto-approved (read tier)
  if (!(toolName in RISK_TIERS)) return false;
  const tier = getRiskTier(toolName, args);
  return tier !== "read";
}
```

with:

```ts
export function needsApproval(toolName: string, args?: Record<string, unknown>): boolean {
  // Unknown MCP tools require approval — see MCP_UNKNOWN_DEFAULT_TIER. This
  // closes the historical fail-open where any newly-discovered mcp_* name
  // bypassed the prompt entirely.
  if (toolName.startsWith("mcp_") && !(toolName in RISK_TIERS)) return true;
  // Unknown built-in tools default to auto-approved (read tier).
  if (!(toolName in RISK_TIERS)) return false;
  const tier = getRiskTier(toolName, args);
  return tier !== "read";
}
```

- [ ] **Step 4: Run the tests, verify all pass**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun test src/__tests__/services/tools/commandRisk.test.ts 2>&1 | tail -6
```

Expected: every assertion in the file passes, including the four new `it` blocks added in this task.

- [ ] **Step 5: Run the full server test suite, confirm baseline delta**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: `1196 pass / 26 skip / 120 fail / 1 error` — exactly +6 passes vs the recorded baseline of 1190, no new failures.

If a chain-executor or toolExecutor test newly fails: the change made unknown MCP tools require approval where a test was relying on the old short-circuit. Inspect the failing test, determine whether it now needs to assert the approval-required path or whether it should mock `needsApproval` explicitly. Do not "fix" by reverting the source change.

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
git add server/src/services/tools/commandRisk.ts server/src/__tests__/services/tools/commandRisk.test.ts && \
git commit -m "fix(security): require approval for unknown MCP tools (close fail-open bypass)"
```

---

## Task 3: Bump `mcpToolAdapter` display tier to `"execute"`

The display tier on `ToolDefinition` produced by `mcpToolToDefinition()` is consumed by the toolbox UI's `EnrichedTool` payload. Today it claims `"read"` for every MCP tool; after Task 2 the runtime prompts at `"execute"` for unknown ones. Bumping the stamp to `"execute"` keeps the badge consistent with the actual prompt the user will see. Runtime authority remains `commandRisk.getRiskTier()`.

**Files:**
- Modify: `server/src/services/mcp/mcpToolAdapter.ts:50-57` (one-line change + comment)
- Create: `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts` (new file — directory exists, no prior coverage of this module)

- [ ] **Step 1: Write the failing test** — create the new file `server/src/__tests__/services/mcp/mcpToolAdapter.test.ts` with this content:

```ts
/**
 * Smoke coverage for mcpToolAdapter.mcpToolToDefinition() display tier.
 * Runtime risk authority lives in commandRisk.getRiskTier; this stamp
 * surfaces in the toolbox UI's EnrichedTool payload only.
 */
import { describe, it, expect, mock } from "bun:test";
import type { McpToolInfo } from "../../../services/mcp/mcpClient.js";

const fakeTool: McpToolInfo = {
  qualifiedName: "fake_server.fake_tool",
  name: "fake_tool",
  serverName: "fake_server",
  description: "A fake tool for display-tier assertion.",
  inputSchema: { type: "object", properties: {} },
};

mock.module("../../../services/mcp/mcpClient.js", () => ({
  mcpClient: { getCachedTools: () => [fakeTool] },
}));

const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");

describe("mcpToolToDefinition display tier", () => {
  it("stamps riskTier='execute' on every produced ToolDefinition", () => {
    // The word "discover" matches MCP_TOOL_PATTERN inside the adapter, so
    // the fake tool (non-Airis) passes the keyword filter.
    const tools = getMcpTools("please discover tools");
    expect(tools.length).toBe(1);
    expect(tools[0].riskTier).toBe("execute");
    expect(tools[0].name).toBe("mcp_fake_server_fake_tool");
  });
});
```

- [ ] **Step 2: Run the test, verify it fails**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun test src/__tests__/services/mcp/mcpToolAdapter.test.ts 2>&1 | tail -8
```

Expected: 1 fail with `expected "execute", received "read"`.

- [ ] **Step 3: Apply the fix**

In `server/src/services/mcp/mcpToolAdapter.ts` at line 55, replace:

```ts
function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"), // e.g., "mcp_crawl4ai_md"
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    riskTier: "read", // MCP tools default to read; can be overridden via RISK_TIERS
  };
}
```

with:

```ts
function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"), // e.g., "mcp_crawl4ai_md"
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    // Display tier mirrors the runtime default in commandRisk for unknown MCP tools.
    // Runtime authority is commandRisk.getRiskTier(); this stamp surfaces in the
    // toolbox UI EnrichedTool payload only.
    // TODO(P1): replace with annotation-derived tier (mcpAnnotationTier).
    riskTier: "execute",
  };
}
```

- [ ] **Step 4: Run the test, verify it passes**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun test src/__tests__/services/mcp/mcpToolAdapter.test.ts 2>&1 | tail -5
```

Expected: 1 pass.

- [ ] **Step 5: Run the full suite to confirm no regressions**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: `1197 pass / 26 skip / 120 fail / 1 error` (Task 2 added 6 passes; this task adds 1 more = 7 total above baseline).

- [ ] **Step 6: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
git add server/src/services/mcp/mcpToolAdapter.ts server/src/__tests__/services/mcp/mcpToolAdapter.test.ts && \
git commit -m "fix(mcp-adapter): bump LLM-visible display tier to execute (matches runtime)"
```

---

## Task 4: Update `CLAUDE.md`

Two edits — the `exec_tool_chain` paragraph mentions the old asymmetry that no longer exists, and the Tool safety guardrails block needs a new bullet documenting the new MCP default.

**Files:**
- Modify: `CLAUDE.md:210` (Risk tiers paragraph — append the new MCP default sentence) and `:216` (the `exec_tool_chain` bullet)

- [ ] **Step 1: Apply the first edit** — in `CLAUDE.md` at line 216 (the `exec_tool_chain` bullet), replace the substring:

```
MCP tools with unknown risk tier are gated as `execute` inside chains (stricter than the normal auto-approve path).
```

with:

```
MCP tools with unknown risk tier are gated as `execute` on both the normal path and inside chains (see Risk tiers above).
```

- [ ] **Step 2: Apply the second edit** — in `CLAUDE.md` at line 210, append a sentence to the Risk tiers paragraph. Replace:

```
Risk tiers (`tools/commandRisk.ts`): `read` (auto-approved), `write`/`execute`/`destructive` (require user approval via WebSocket). Safe-command auto-approval applies to both `exec_command` and `ssh_run` — read-only commands (ls, cat, df, uptime, etc.) are auto-approved regardless of whether they run locally or over SSH.
```

with:

```
Risk tiers (`tools/commandRisk.ts`): `read` (auto-approved), `write`/`execute`/`destructive` (require user approval via WebSocket). Safe-command auto-approval applies to both `exec_command` and `ssh_run` — read-only commands (ls, cat, df, uptime, etc.) are auto-approved regardless of whether they run locally or over SSH. Unknown MCP tools (any `mcp_*` name not explicitly mapped in `commandRisk.RISK_TIERS`) default to the `MCP_UNKNOWN_DEFAULT_TIER` constant (currently `"execute"`); the static `RISK_TIERS` overrides — currently the three `mcp_airis_*` entries — take precedence.
```

- [ ] **Step 3: Verify both edits with grep**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
grep -n "MCP_UNKNOWN_DEFAULT_TIER\|both the normal path and inside chains\|stricter than the normal" CLAUDE.md
```

Expected:
- Two matches — one for `MCP_UNKNOWN_DEFAULT_TIER` (the new sentence in Risk tiers), one for `both the normal path and inside chains` (the updated chain bullet).
- Zero matches for `stricter than the normal` (the old wording is gone).

- [ ] **Step 4: Commit**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
git add CLAUDE.md && \
git commit -m "docs: CLAUDE.md — document MCP unknown-tool default tier"
```

---

## Task 5: Final verification + PR

- [ ] **Step 1: Final whole-suite run**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && timeout 240 bun test 2>&1 | tail -6
```

Expected: `1197 pass · 26 skip · 120 fail · 1 error` (matches the +7 acceptance from Task 3 step 5).

- [ ] **Step 2: Final typecheck (backend + frontend)**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/server && bun run typecheck 2>&1 | tail -5 && \
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix/src && bun run typecheck 2>&1 | tail -5
```

Expected: 0 errors on both. Frontend typecheck is included as a sanity net even though no frontend file was changed — it catches any inadvertent type leakage through `EnrichedTool` if the toolbox PR landed something dependent on `riskTier === "read"` for MCP tools.

- [ ] **Step 3: Verify git log shape (4 commits expected on top of the spec commit)**

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
git log --oneline main..HEAD
```

Expected output (5 lines, newest first):
- `<hash>` docs: CLAUDE.md — document MCP unknown-tool default tier
- `<hash>` fix(mcp-adapter): bump LLM-visible display tier to execute (matches runtime)
- `<hash>` fix(security): require approval for unknown MCP tools (close fail-open bypass)
- `<hash>` refactor(commandRisk): extract MCP_UNKNOWN_DEFAULT_TIER constant
- `790999d` docs(spec): P0 — close MCP fail-open approval bypass

- [ ] **Step 4: Push and open PR via Gitea MCP**

Push the branch first:

```bash
cd /home/ishevchenko/bonobo-terminal/.worktrees/mcp-default-tier-fix && \
git push -u origin feat/mcp-default-tier-fix 2>&1 | tail -5
```

Then open the PR through the Airis-gateway Gitea tools. Use the gitea-admin skill: invoke the gateway with the tool name `gitea:create_pull_request` and the following arguments:

- `owner`: `m0nkey`
- `repo`: `bonobo-terminal`
- `title`: `fix(security): require approval for unknown MCP tools (close fail-open bypass)`
- `head`: `feat/mcp-default-tier-fix`
- `base`: `main`
- `body`: see template below

PR body template:

```
Closes the fail-open approval bypass on the normal MCP execution path.

Spec: docs/superpowers/specs/2026-04-23-mcp-default-tier-fix-design.md

## Behavior matrix

| Tool                                | Path        | Pre-fix                  | Post-fix          |
|-------------------------------------|-------------|--------------------------|-------------------|
| mcp_airis_airis_find (in RISK_TIERS) | normal+chain | read, no prompt          | read, no prompt   |
| mcp_airis_airis_exec (in RISK_TIERS) | normal      | execute, prompt          | execute, prompt   |
| mcp_unknown_anything                 | normal      | read, **NO PROMPT (BUG)** | execute, prompt   |
| mcp_unknown_anything                 | chain       | execute, prompt          | execute, prompt   |
| read_file (built-in)                 | normal      | read, no prompt          | read, no prompt   |

## Test delta

+7 passes, 0 new failures vs the recorded 1190/120 baseline. Six new
assertions in commandRisk.test.ts, one new file mcpToolAdapter.test.ts.

## Migration impact

Users will see one prompt per unknown MCP tool the first time the LLM
calls it. Most affected: Airis-fronted tools beyond the three explicit
overrides (mcp_airis_supabase:*, mcp_airis_context7:*, mcp_airis_stripe:*,
mcp_airis_cloudflare:*), the SearXNG MCP server, and any user-installed
stdio server. Until P1 adds annotation-aware tier resolution, operators
can hand-add an entry to RISK_TIERS for any tool genuinely safe enough
to warrant zero-prompt operation.

## Follow-ups (queued)

- P1 — MCP annotation consumption with escalate-only trust policy +
  per-server trustAnnotations toggle.
- P2 — Built-in tool annotation parity (schema fields, backfill, drift
  assertion).
```

Mark the PR as ready for review. Reviewer focus: the Task 2 source change in `commandRisk.ts:224-235`, the Task 2 step 5 baseline delta, and the migration impact paragraph — anything we missed about real users hitting new prompts.
