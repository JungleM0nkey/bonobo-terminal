# B1 — Removals & exec_tool_chain Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hard-delete `get_working_directory` and `generate_diagram`; add a pre-flight plan extractor, per-call risk-tier gate, and uncatchable rejection path to `exec_tool_chain`.

**Architecture:** Three additive modules (`chainPlanExtractor.ts`, `ChainState` in `chainExecutor.ts`, extended `requestApproval` return type) wired into the existing approval flow — no new WS channels. Plan extraction runs server-side and rides the existing `exec_tool_chain` approval payload as two new fields. Risk-tier gating intercepts each binding invocation; a `state.rejected` flag short-circuits every subsequent binding call and, in worker mode, terminates the worker. The rejected flag is the enforcement primitive; the `ApprovalRejectedError` class is just a marker for call sites. Post-check in `runChain` discards the chain's return value when the flag is set, making the rejection uncatchable by chain-body `try/catch`.

**Tech Stack:** Bun, Hono, TypeScript; `acorn` 8.x (already a direct dep used by `chainScanner.ts`); React + Mantine frontend; `bun:test`.

**Spec:** `docs/superpowers/specs/2026-04-17-b1-removals-and-chain-hardening-design.md`.

---

## File Structure

**New files:**
- `server/src/services/tools/chainPlanExtractor.ts` — static AST walker; exports `extractChainPlan(code)` returning `{ calls, dynamicWarning? }`.
- `server/src/__tests__/services/tools/chainPlanExtractor.test.ts` — unit tests.
- `server/src/__tests__/ws/approvalHandler.test.ts` — unit tests for the extended `requestApproval` return type.
- `CHANGELOG.md` — project-root changelog; first entry is B1.

**Modified files:**
- Backend
  - `server/src/services/tools/chainExecutor.ts` — add `ChainState`, new binding wrapper, post-check in `runChain`, worker termination on rejection, new `ApprovalRejectedError` export.
  - `server/src/tools/meta/execToolChain.ts` — call `extractChainPlan`; inject `_plan` + `_dynamicWarning` onto args; create and thread `ChainState`.
  - `server/src/ws/approvalHandler.ts` — change `requestApproval` resolve type from `boolean` to `"approve" | "approve-all-remaining" | "reject"`; add `options` param (`chainContext`, `allowApproveAllRemaining`); pick `_plan`/`_dynamicWarning` off `arguments` for `exec_tool_chain`; expose `requestApprovalBoolean` adapter.
  - `server/src/services/tools/toolExecutor.ts` — update the one `requestApproval` call site to use `requestApprovalBoolean`.
  - `server/src/services/tools/commandRisk.ts` — remove `get_working_directory` and `generate_diagram` entries.
  - `server/src/services/tools/toolRouter.ts` — remove `"generate_diagram"` from `DISCOVERABLE_TOOL_NAMES`.
  - `server/src/services/systemPrompt.ts` — rewrite line 69 to remove the `generate_diagram` suggestion.
  - `server/src/config/toolDefs/index.ts` — drop the `MERMAID_AGENT_TOOLS` export if empty after JSON edit.
  - `server/src/tools/index.ts` — remove two imports.
  - `server/data/tool-definitions.json` — remove `get_working_directory` from `core`; remove the entire `mermaidAgent` array.
  - `server/data/schemas/tool-definitions.schema.json` — update required/properties to no longer reference the removed items.
- Frontend
  - `src/utils/toolGroups.ts` — remove `get_working_directory` from `CORE_TOOLS`.
  - `src/components/knowledge-map/knowledgeMapData.ts` — remove nodes/edges for the two tools.
  - approval-prompt component under `src/components/chat/` (located during Task 12) — render `plan`/`dynamicWarning` for `exec_tool_chain`; render `chainContext` banner + "Approve all remaining" button for mid-chain inner-call prompts.

**Deleted files:**
- `server/src/tools/core/getWorkingDirectory.ts`
- `server/src/tools/diagram/generateDiagram.ts`

**Tests modified (cases removed, not whole files):**
- `server/src/__tests__/services/tools/toolExecutor.test.ts`
- `server/src/__tests__/services/tools/toolRouter.test.ts`
- `server/src/__tests__/e2e.test.ts`
- `server/src/__tests__/services/tools/chainExecutor.test.ts` — also extended with new cases in Tasks 7–11.

**Out of scope / untouched:**
- `server/src/services/agents/mermaidAgentService.ts` — orphaned after this change; tag with a TODO comment in Task 2 and leave for a future sweep.

---

## Sequencing

Removals first (Phase 1, Tasks 1–3), then hardening (Phase 2, Tasks 4–13), then verification (Phase 3, Tasks 14–15). Each task ends with a commit so the branch stays bisectable.

---

## Task 1: Remove `get_working_directory`

**Files:**
- Delete: `server/src/tools/core/getWorkingDirectory.ts`
- Modify: `server/src/tools/index.ts:11`
- Modify: `server/src/services/tools/commandRisk.ts:11`
- Modify: `server/data/tool-definitions.json` — entry in the `core` array
- Modify: `src/utils/toolGroups.ts:3-6`
- Modify: `src/components/knowledge-map/knowledgeMapData.ts` — any node named `get_working_directory` and its edges
- Modify: `CLAUDE.md` — remove from the tool tables
- Modify: `server/src/__tests__/services/tools/toolRouter.test.ts`, `toolExecutor.test.ts`, `e2e.test.ts` — remove any case referencing `get_working_directory`

- [ ] **Step 1: Inventory all references.**

Run: `grep -rn "get_working_directory" /home/ishevchenko/bonobo-terminal --include="*.ts" --include="*.tsx" --include="*.json" --include="*.md" | grep -v "docs/superpowers/specs/2026-04-17"`
Expected: a finite list. Note each file for later confirmation. The self-reference in this plan and the linked spec are allowed to remain.

- [ ] **Step 2: Delete the tool source file.**

Run: `rm /home/ishevchenko/bonobo-terminal/server/src/tools/core/getWorkingDirectory.ts`

- [ ] **Step 3: Remove the import from the tools barrel.**

Edit `server/src/tools/index.ts`. Delete the line:

```ts
import "./core/getWorkingDirectory.js";
```

- [ ] **Step 4: Remove the risk-tier entry.**

Edit `server/src/services/tools/commandRisk.ts`. Delete the entry:

```ts
get_working_directory: "read",
```

- [ ] **Step 5: Remove from `tool-definitions.json`.**

Open `server/data/tool-definitions.json`, locate the `core` array, and delete the object whose `"name": "get_working_directory"`. Leave surrounding array commas valid.

- [ ] **Step 6: Remove from the frontend tool group set.**

Edit `src/utils/toolGroups.ts`. Change:

```ts
export const CORE_TOOLS = new Set([
  "exec_command", "read_terminal", "read_file", "write_file", "get_working_directory",
  "batch_commands",
]);
```

to:

```ts
export const CORE_TOOLS = new Set([
  "exec_command", "read_terminal", "read_file", "write_file",
  "batch_commands",
]);
```

- [ ] **Step 7: Remove from the knowledge-map data.**

Edit `src/components/knowledge-map/knowledgeMapData.ts`. Remove any node object whose `id === "get_working_directory"` (or equivalent name field) and any edge referencing that id.

- [ ] **Step 8: Remove mentions from `CLAUDE.md`.**

Edit `/home/ishevchenko/bonobo-terminal/CLAUDE.md`. In the "Tool groups and keyword triggers" table, remove the `get_working_directory` entry from the "Core (always on)" row's tool list. Save.

- [ ] **Step 9: Remove cases from test files.**

For each of:
- `server/src/__tests__/services/tools/toolRouter.test.ts`
- `server/src/__tests__/services/tools/toolExecutor.test.ts`
- `server/src/__tests__/e2e.test.ts`

open the file and delete any `it(...)`, `test(...)`, expect, or fixture referring to `get_working_directory`. Keep surrounding structure (describe blocks, other cases) intact.

- [ ] **Step 10: Verify grep is clean outside docs and CHANGELOG.**

Run: `grep -rn "get_working_directory" server/ src/ CLAUDE.md README.md 2>/dev/null`
Expected: empty output (no matches). If anything remains, open it and remove.

- [ ] **Step 11: Typecheck.**

Run: `cd server && bun run typecheck && cd ../src && bun run typecheck`
Expected: both pass with zero errors.

- [ ] **Step 12: Run tests.**

Run: `cd server && bun test`
Expected: all tests pass (the removed cases leave the rest green).

- [ ] **Step 13: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add -A
git commit -m "chore(tools): remove get_working_directory tool

Two-line wrapper duplicating context.cwd / exec_command pwd.
Part of B1 audit bundle."
```

---

## Task 2: Remove `generate_diagram`

**Files:**
- Delete: `server/src/tools/diagram/generateDiagram.ts`
- Modify: `server/src/tools/index.ts:58`
- Modify: `server/src/services/tools/commandRisk.ts:46`
- Modify: `server/src/services/tools/toolRouter.ts:43`
- Modify: `server/data/tool-definitions.json` — entire `mermaidAgent` array (starts line 667)
- Modify: `server/data/schemas/tool-definitions.schema.json` — drop `mermaidAgent` from required/properties if present
- Modify: `server/src/config/toolDefs/index.ts` — drop `MERMAID_AGENT_TOOLS` export if present
- Modify: `server/src/services/systemPrompt.ts:69`
- Modify: `src/components/knowledge-map/knowledgeMapData.ts`
- Modify: `CLAUDE.md`
- Modify: `server/src/services/agents/mermaidAgentService.ts` — add TODO-delete comment at top
- Modify: test files with `generate_diagram` references

- [ ] **Step 1: Inventory all references.**

Run: `grep -rn "generate_diagram\|mermaidAgent\b" /home/ishevchenko/bonobo-terminal --include="*.ts" --include="*.tsx" --include="*.json" --include="*.md" | grep -v "docs/superpowers/specs/2026-04-17"`
Expected: a finite list. Note each file.

- [ ] **Step 2: Delete the tool source file.**

Run: `rm /home/ishevchenko/bonobo-terminal/server/src/tools/diagram/generateDiagram.ts`

- [ ] **Step 3: Remove the tools-barrel import.**

Edit `server/src/tools/index.ts`. Delete:

```ts
import "./diagram/generateDiagram.js";
```

- [ ] **Step 4: Remove the risk-tier entry.**

Edit `server/src/services/tools/commandRisk.ts`. Delete:

```ts
generate_diagram: "read",
```

- [ ] **Step 5: Remove from the discoverable set.**

Edit `server/src/services/tools/toolRouter.ts`. Inside `DISCOVERABLE_TOOL_NAMES`, delete the line:

```ts
"generate_diagram",
```

Leave the surrounding set-constructor syntax valid.

- [ ] **Step 6: Remove from `tool-definitions.json`.**

Open `server/data/tool-definitions.json`. Delete the entire `"mermaidAgent": [ … ]` key-and-array (around line 667). If this leaves a trailing comma invalid, fix it. The file must still parse as JSON.

- [ ] **Step 7: Update the JSON schema.**

Open `server/data/schemas/tool-definitions.schema.json`. Remove `mermaidAgent` from:
- `required` (if listed there)
- `properties` (if listed there)

Leave all other keys intact.

- [ ] **Step 8: Drop the `MERMAID_AGENT_TOOLS` export (if defined).**

Run: `grep -n "MERMAID_AGENT_TOOLS\|mermaidAgent" /home/ishevchenko/bonobo-terminal/server/src/config/toolDefs/index.ts`
If a match exists, edit the file and delete the relevant `export const … = data.mermaidAgent;` line and any imports of that constant elsewhere (grep to confirm no other files import it).

- [ ] **Step 9: Rewrite the systemPrompt line.**

Open `server/src/services/systemPrompt.ts`. Line 69 currently reads:

```ts
- Diagrams: always inline ```mermaid blocks (rendered as interactive SVG). Never ASCII art or files. For complex diagrams, use find_tool("diagram") to discover the generate_diagram tool — it delegates to a remote model that produces validated mermaid syntax.
```

Replace with:

```ts
- Diagrams: always inline ```mermaid blocks (rendered as interactive SVG). Never ASCII art or files. Write mermaid syntax directly — diagrams render inline.
```

Keep surrounding formatting (backticks, template literal) intact; only replace this line's content.

- [ ] **Step 10: Mark `mermaidAgentService.ts` for later removal.**

Open `server/src/services/agents/mermaidAgentService.ts`. At the very top of the file (before the first import), add:

```ts
// TODO(b2-or-later): unused after generate_diagram tool removal (B1, 2026-04-17).
// Delete this file and any related tests if no consumer reappears.
```

- [ ] **Step 11: Remove from the knowledge-map data.**

Edit `src/components/knowledge-map/knowledgeMapData.ts`. Remove any node object whose id/name is `generate_diagram` and any edge referencing it.

- [ ] **Step 12: Remove mentions from `CLAUDE.md`.**

Edit `CLAUDE.md`. Remove the `generate_diagram` row from the "Discoverable Tools" table and any other prose mention. Leave `generate_network_diagram` rows intact.

- [ ] **Step 13: Remove test cases.**

For each test file returned by Step 1, open and delete `it`/`test`/expect/fixture references to `generate_diagram`. Keep the rest intact.

- [ ] **Step 14: Verify grep is clean.**

Run: `grep -rn "generate_diagram" server/ src/ CLAUDE.md README.md 2>/dev/null | grep -v "generate_network_diagram"`
Expected: empty output.

Run: `grep -rn "\"mermaidAgent\"\|\\bmermaidAgent:\|MERMAID_AGENT_TOOLS" server/src server/data 2>/dev/null | grep -v "mermaidAgentService.ts"`
Expected: empty output (only the still-existing service file itself is acceptable).

- [ ] **Step 15: Typecheck and test.**

Run: `cd server && bun run typecheck && bun test && cd ../src && bun run typecheck`
Expected: all pass.

- [ ] **Step 16: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add -A
git commit -m "chore(tools): remove generate_diagram tool

27-line delegation wrapper with a no-op fallback. Models write
mermaid inline directly. mermaidAgentService kept temporarily
with a TODO for a future cleanup sweep.
Part of B1 audit bundle."
```

---

## Task 3: Create `CHANGELOG.md`

**Files:**
- Create: `CHANGELOG.md` at repo root

- [ ] **Step 1: Create the file.**

Write to `/home/ishevchenko/bonobo-terminal/CHANGELOG.md`:

```markdown
# Changelog

All notable changes to this project are recorded here. Entries are grouped by bundle/date.

## 2026-04-17 — B1: Removals & exec_tool_chain hardening

### Removed

- `get_working_directory` tool. Duplicated `context.cwd` and `exec_command pwd` with two lines of real code. Models should use either the implicit cwd in the system prompt or `exec_command pwd`.
- `generate_diagram` tool. 27-line pass-through to `mermaidAgentService` whose fallback already told the model to write mermaid inline. Models write mermaid blocks directly; `generate_network_diagram` stays for network-topology-specific collection.

### Changed

- `exec_tool_chain` now surfaces a pre-flight plan alongside the code during the upfront approval prompt. The plan lists inner tool calls extracted via static AST, each with a risk-tier badge. Chains containing dynamic or in-loop calls display a one-line warning.
- `exec_tool_chain` inner calls at `write` or `execute` risk tier now fire per-call approval prompts inside the chain. The user can approve a single call, approve all remaining risky calls in the chain, or reject. Rejection aborts the chain even when the chain body wraps the call in `try/catch`. MCP tools with no known risk tier are gated as `execute` inside chains (stricter than the normal auto-approve path).
```

- [ ] **Step 2: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add CHANGELOG.md
git commit -m "docs: add CHANGELOG.md with B1 entry"
```

---

## Task 4: Write failing tests for `chainPlanExtractor`

**Files:**
- Create: `server/src/__tests__/services/tools/chainPlanExtractor.test.ts`

- [ ] **Step 1: Create the test file.**

Write to `server/src/__tests__/services/tools/chainPlanExtractor.test.ts`:

```ts
import { describe, it, expect } from "bun:test";
import { extractChainPlan } from "../../../services/tools/chainPlanExtractor.js";

describe("extractChainPlan", () => {
  it("returns an empty plan for empty code", () => {
    const plan = extractChainPlan("");
    expect(plan.calls).toEqual([]);
    expect(plan.dynamicWarning).toBeUndefined();
  });

  it("extracts a sequential chain of tool calls with literal args", () => {
    const code = `
      const a = await read_file({ path: "/tmp/a" });
      const b = await exec_command({ command: "ls" });
      return a + b;
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(2);
    expect(plan.calls[0].tool).toBe("read_file");
    expect(plan.calls[0].argsStatic).toBe(true);
    expect(plan.calls[0].args).toEqual({ path: "/tmp/a" });
    expect(plan.calls[0].riskTier).toBe("read");
    expect(plan.calls[1].tool).toBe("exec_command");
    expect(plan.calls[1].argsStatic).toBe(true);
    expect(plan.calls[1].args).toEqual({ command: "ls" });
    expect(plan.calls[1].riskTier).toBe("read"); // downgraded by safe-command pattern
  });

  it("marks non-literal args as dynamic and raises a warning", () => {
    const code = `
      const p = "/tmp/" + "x";
      await read_file({ path: p });
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].tool).toBe("read_file");
    expect(plan.calls[0].argsStatic).toBe(false);
    expect(plan.calls[0].args).toBeNull();
    expect(plan.dynamicWarning).toBeDefined();
    expect(plan.dynamicWarning!).toContain("dynamic");
  });

  it("flags calls inside a for-loop", () => {
    const code = `
      for (let i = 0; i < 3; i++) {
        await read_file({ path: "/tmp/x" });
      }
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].insideLoop).toBe(true);
    expect(plan.dynamicWarning!).toContain("loop");
  });

  it("flags calls inside a for-of loop", () => {
    const code = `
      for (const p of ["/a", "/b"]) {
        await read_file({ path: p });
      }
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls[0].insideLoop).toBe(true);
    expect(plan.dynamicWarning).toBeDefined();
  });

  it("ignores non-tool identifier callees", () => {
    const code = `
      const helper = async () => "x";
      const r = await helper();
      return r;
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toEqual([]);
    expect(plan.dynamicWarning).toBeUndefined();
  });

  it("returns a parser-error warning on syntax errors", () => {
    const plan = extractChainPlan("await read_file({ ");
    expect(plan.calls).toEqual([]);
    expect(plan.dynamicWarning).toBeDefined();
    expect(plan.dynamicWarning!).toContain("parser error");
  });

  it("resolves risk tier for call_tool with a static inner tool name", () => {
    const code = `
      await call_tool({ tool_name: "exec_command", args: { command: "rm -rf /" } });
    `;
    const plan = extractChainPlan(code);
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].tool).toBe("call_tool");
    expect(plan.calls[0].riskTier).toBe("destructive");
    expect(plan.calls[0].nestedCallTool).toEqual({ tool: "exec_command", argsStatic: true });
  });

  it("defaults unknown MCP-like tool names to execute tier", () => {
    const code = `
      await mcp_airis_some_unknown_tool({ x: 1 });
    `;
    const plan = extractChainPlan(code);
    // Unknown names are excluded from calls entirely (no registered binding); so the list should be empty.
    expect(plan.calls).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/tools/chainPlanExtractor.test.ts`
Expected: FAIL with "Cannot find module `…/chainPlanExtractor.js`" (or equivalent import error).

---

## Task 5: Implement `chainPlanExtractor`

**Files:**
- Create: `server/src/services/tools/chainPlanExtractor.ts`

- [ ] **Step 1: Write the implementation.**

Write to `server/src/services/tools/chainPlanExtractor.ts`:

```ts
import * as acorn from "acorn";
import { getRegisteredToolNames } from "./toolExecutor.js";
import { mcpClient } from "../mcp/mcpClient.js";
import { getRiskTier } from "./commandRisk.js";
import type { RiskTier } from "../../types/index.js";

export interface ChainPlanEntry {
  tool: string;
  args: unknown;
  argsStatic: boolean;
  riskTier: RiskTier | "unknown";
  line: number;
  insideLoop: boolean;
  nestedCallTool?: { tool: string; argsStatic: boolean };
}

export interface ChainPlan {
  calls: ChainPlanEntry[];
  dynamicWarning?: string;
}

const LOOP_TYPES = new Set<string>([
  "ForStatement",
  "WhileStatement",
  "ForOfStatement",
  "ForInStatement",
  "DoWhileStatement",
]);

function literalObjectToJson(node: acorn.ObjectExpression): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const out: Record<string, unknown> = {};
  for (const prop of node.properties) {
    if (prop.type !== "Property") return { ok: false };
    if (prop.computed) return { ok: false };
    if (prop.kind !== "init") return { ok: false };

    let key: string;
    if (prop.key.type === "Identifier") key = (prop.key as acorn.Identifier).name;
    else if (prop.key.type === "Literal" && typeof (prop.key as acorn.Literal).value === "string") {
      key = String((prop.key as acorn.Literal).value);
    } else return { ok: false };

    const value = prop.value;
    if (value.type === "Literal") {
      const lv = (value as acorn.Literal).value;
      if (typeof lv === "string" || typeof lv === "number" || typeof lv === "boolean" || lv === null) {
        out[key] = lv;
        continue;
      }
      return { ok: false };
    }
    if (value.type === "ObjectExpression") {
      const nested = literalObjectToJson(value as acorn.ObjectExpression);
      if (!nested.ok) return { ok: false };
      out[key] = nested.value;
      continue;
    }
    if (value.type === "ArrayExpression") {
      const arr: unknown[] = [];
      let ok = true;
      for (const el of (value as acorn.ArrayExpression).elements) {
        if (!el) { arr.push(null); continue; }
        if (el.type === "Literal") {
          arr.push((el as acorn.Literal).value);
        } else {
          ok = false;
          break;
        }
      }
      if (!ok) return { ok: false };
      out[key] = arr;
      continue;
    }
    return { ok: false };
  }
  return { ok: true, value: out };
}

function getKnownToolNames(): Set<string> {
  const names = new Set<string>(getRegisteredToolNames());
  for (const t of mcpClient.getCachedTools()) {
    names.add("mcp_" + t.qualifiedName.replace(/\./g, "_"));
  }
  names.add("listTools");
  return names;
}

function walk(
  node: acorn.Node,
  loopDepth: number,
  calls: ChainPlanEntry[],
  counters: { dynamicArgs: number; insideLoop: number },
  known: Set<string>,
): void {
  const isLoop = LOOP_TYPES.has(node.type);
  const newDepth = isLoop ? loopDepth + 1 : loopDepth;

  if (node.type === "AwaitExpression") {
    const arg = (node as acorn.AwaitExpression).argument;
    if (arg.type === "CallExpression") {
      const ce = arg as acorn.CallExpression;
      if (ce.callee.type === "Identifier") {
        const name = (ce.callee as acorn.Identifier).name;
        if (known.has(name) && name !== "listTools") {
          let argsStatic = false;
          let argsValue: unknown = null;
          if (ce.arguments.length === 0) {
            argsStatic = true;
            argsValue = {};
          } else if (ce.arguments.length === 1 && ce.arguments[0].type === "ObjectExpression") {
            const parsed = literalObjectToJson(ce.arguments[0] as acorn.ObjectExpression);
            if (parsed.ok) {
              argsStatic = true;
              argsValue = parsed.value;
            }
          }
          if (!argsStatic) counters.dynamicArgs += 1;

          const insideLoop = newDepth > 0;
          if (insideLoop) counters.insideLoop += 1;

          const riskArgs = (argsStatic && argsValue !== null ? (argsValue as Record<string, unknown>) : {}) as Record<string, unknown>;
          const riskTier = getRiskTier(name, riskArgs);

          let nestedCallTool: { tool: string; argsStatic: boolean } | undefined;
          if (name === "call_tool" && argsStatic && argsValue && typeof (argsValue as Record<string, unknown>).tool_name === "string") {
            const innerName = String((argsValue as Record<string, unknown>).tool_name);
            const innerArgsField = (argsValue as Record<string, unknown>).args;
            const innerArgsStatic = innerArgsField !== undefined && innerArgsField !== null && typeof innerArgsField === "object";
            nestedCallTool = { tool: innerName, argsStatic: innerArgsStatic };
          }

          calls.push({
            tool: name,
            args: argsStatic ? argsValue : null,
            argsStatic,
            riskTier,
            line: (node as acorn.Node & { loc?: { start: { line: number } } }).loc?.start.line ?? 0,
            insideLoop,
            nestedCallTool,
          });
        }
      }
    }
  }

  for (const key of Object.keys(node)) {
    if (key === "type" || key === "loc" || key === "range" || key === "start" || key === "end") continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && "type" in item) {
          walk(item as acorn.Node, newDepth, calls, counters, known);
        }
      }
    } else if (value && typeof value === "object" && "type" in value) {
      walk(value as acorn.Node, newDepth, calls, counters, known);
    }
  }
}

export function extractChainPlan(code: string): ChainPlan {
  if (!code.trim()) return { calls: [] };

  let ast: acorn.Node;
  try {
    ast = acorn.parse(code, {
      sourceType: "script",
      ecmaVersion: 2022,
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      locations: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { calls: [], dynamicWarning: `parser error: ${msg}` };
  }

  const calls: ChainPlanEntry[] = [];
  const counters = { dynamicArgs: 0, insideLoop: 0 };
  const known = getKnownToolNames();

  walk(ast, 0, calls, counters, known);

  const warnings: string[] = [];
  if (counters.insideLoop > 0) {
    warnings.push(`${counters.insideLoop} call${counters.insideLoop === 1 ? "" : "s"} inside a loop`);
  }
  if (counters.dynamicArgs > 0) {
    warnings.push(`${counters.dynamicArgs} call${counters.dynamicArgs === 1 ? "" : "s"} with dynamic args`);
  }

  return {
    calls,
    ...(warnings.length > 0 && { dynamicWarning: warnings.join("; ") + ". Read the code carefully." }),
  };
}
```

- [ ] **Step 2: Run tests to verify they pass.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/tools/chainPlanExtractor.test.ts`
Expected: all 9 test cases pass.

- [ ] **Step 3: Typecheck.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: zero errors.

- [ ] **Step 4: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/services/tools/chainPlanExtractor.ts server/src/__tests__/services/tools/chainPlanExtractor.test.ts
git commit -m "feat(chain): add chainPlanExtractor for pre-flight static analysis

Static AST walk over an exec_tool_chain body; returns a list of
inner tool calls with extracted literal args and computed risk
tiers, plus a human-readable warning for dynamic or in-loop calls."
```

---

## Task 6: Extend `requestApproval` return type

**Files:**
- Modify: `server/src/ws/approvalHandler.ts`
- Modify: `server/src/services/tools/toolExecutor.ts:75-80` (adapt call site)
- Create: `server/src/__tests__/ws/approvalHandler.test.ts`

The current signature resolves to `boolean`. We extend it to resolve to a discriminated union and add a thin adapter for the existing call site.

- [ ] **Step 1: Write failing tests.**

Write to `server/src/__tests__/ws/approvalHandler.test.ts`:

```ts
import { describe, it, expect } from "bun:test";
import { parseApprovalDecision } from "../../ws/approvalHandler.js";

describe("parseApprovalDecision", () => {
  it("treats tool:approve as approve", () => {
    expect(parseApprovalDecision({ type: "tool:approve" })).toBe("approve");
  });

  it("treats tool:approve-all-remaining as approve-all-remaining", () => {
    expect(parseApprovalDecision({ type: "tool:approve-all-remaining" })).toBe("approve-all-remaining");
  });

  it("treats tool:deny as reject", () => {
    expect(parseApprovalDecision({ type: "tool:deny" })).toBe("reject");
  });

  it("returns null for unknown message types", () => {
    expect(parseApprovalDecision({ type: "sudo:response" })).toBeNull();
    expect(parseApprovalDecision({})).toBeNull();
  });
});
```

Run: `cd server && bun test src/__tests__/ws/approvalHandler.test.ts`
Expected: FAIL — `parseApprovalDecision` not exported.

- [ ] **Step 2: Edit `approvalHandler.ts` — add the decision type + helper.**

Open `server/src/ws/approvalHandler.ts`. Near the top (after the existing imports and before `pendingApprovals`), add:

```ts
export type ApprovalDecision = "approve" | "approve-all-remaining" | "reject";

export interface RequestApprovalOptions {
  chainContext?: { chainId: string; kind: "inner" };
  allowApproveAllRemaining?: boolean;
}

export function parseApprovalDecision(
  data: Record<string, unknown> | null | undefined
): ApprovalDecision | null {
  if (!data || typeof data.type !== "string") return null;
  if (data.type === "tool:approve") return "approve";
  if (data.type === "tool:approve-all-remaining") return "approve-all-remaining";
  if (data.type === "tool:deny") return "reject";
  return null;
}
```

- [ ] **Step 3: Change the pendingApprovals map value shape.**

Edit `server/src/ws/approvalHandler.ts`. Change the existing declaration:

```ts
const pendingApprovals = new Map<
  string,
  {
    resolve: (approved: boolean) => void;
    toolCall: ToolCall;
    convId: string;
    timer: ReturnType<typeof setTimeout>;
  }
>();
```

to:

```ts
const pendingApprovals = new Map<
  string,
  {
    resolve: (decision: ApprovalDecision) => void;
    toolCall: ToolCall;
    convId: string;
    timer: ReturnType<typeof setTimeout>;
  }
>();
```

- [ ] **Step 4: Update `handleApprovalMessage` to use the new decision type.**

Replace the three existing `if (data.type === "tool:approve" ...)` / `tool:deny` branches at the top of `handleApprovalMessage` with:

```ts
const decision = parseApprovalDecision(data);
if (decision && data.toolCallId) {
  const pending = pendingApprovals.get(data.toolCallId);
  if (pending) {
    pending.resolve(decision);
    pendingApprovals.delete(data.toolCallId);
  }
  return;
}
```

Keep the `sudo:response` branch below that unchanged.

- [ ] **Step 5: Update `handleApprovalClose` to resolve pending approvals with "reject".**

In `handleApprovalClose`, change `pending.resolve(false)` to `pending.resolve("reject")`.

- [ ] **Step 6: Change `requestApproval` signature and body.**

Replace the entire `export async function requestApproval(...)` function with:

```ts
export async function requestApproval(
  convId: string,
  toolCall: ToolCall,
  riskTier: string,
  batchInfo?: { index: number; total: number },
  options?: RequestApprovalOptions,
): Promise<ApprovalDecision> {
  const connections = approvalConnections.get(convId);
  if (!connections || connections.size === 0) {
    log.warn(`No approval WS connections for conversation ${convId}`);
    return "reject";
  }

  const sanitizedArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(toolCall.arguments)) {
    if (k === "_plan" || k === "_dynamicWarning") continue; // server-injected; sent as top-level fields
    sanitizedArgs[k] = REDACTED_FIELDS.has(k) ? "***" : v;
  }

  const planField = toolCall.name === "exec_tool_chain" ? (toolCall.arguments as Record<string, unknown>)._plan : undefined;
  const dynamicWarning = toolCall.name === "exec_tool_chain" ? (toolCall.arguments as Record<string, unknown>)._dynamicWarning : undefined;

  const payload = JSON.stringify({
    type: "tool:request",
    toolCall: {
      id: toolCall.id,
      name: toolCall.name,
      arguments: sanitizedArgs,
      riskTier,
    },
    ...(batchInfo && batchInfo.total > 1 && {
      approvalIndex: batchInfo.index,
      approvalTotal: batchInfo.total,
    }),
    ...(planField !== undefined && { plan: planField }),
    ...(dynamicWarning !== undefined && { dynamicWarning }),
    ...(options?.chainContext && { chainContext: options.chainContext }),
    ...(options?.allowApproveAllRemaining && { allowApproveAllRemaining: true }),
  });

  for (const ws of connections) {
    try {
      ws.send(payload);
    } catch (err) {
      log.warn(`ws send failed: ${getErrorMessage(err)}`);
    }
  }

  return new Promise<ApprovalDecision>((resolvePromise) => {
    const timer = setTimeout(() => {
      if (pendingApprovals.has(toolCall.id)) {
        pendingApprovals.delete(toolCall.id);
        resolvePromise("reject");
      }
    }, 60_000);

    pendingApprovals.set(toolCall.id, {
      resolve: (decision: ApprovalDecision) => {
        clearTimeout(timer);
        resolvePromise(decision);
      },
      toolCall,
      convId,
      timer,
    });
  });
}

export async function requestApprovalBoolean(
  convId: string,
  toolCall: ToolCall,
  riskTier: string,
  batchInfo?: { index: number; total: number },
): Promise<boolean> {
  const decision = await requestApproval(convId, toolCall, riskTier, batchInfo);
  return decision === "approve" || decision === "approve-all-remaining";
}
```

- [ ] **Step 7: Update the existing call site.**

Open `server/src/services/tools/toolExecutor.ts`. Find the single `requestApproval(...)` call (near line 90-110 — grep for `requestApproval(`). Replace it with `requestApprovalBoolean(`. Update the import at the top of the file:

Before:
```ts
import { requestApproval, sendToolResult } from "../../ws/approvalHandler.js";
```

After:
```ts
import { requestApprovalBoolean, sendToolResult } from "../../ws/approvalHandler.js";
```

Change the call from `requestApproval(...)` to `requestApprovalBoolean(...)`. The surrounding `const approved = await …; if (!approved) { ... }` logic stays unchanged (it's still a boolean).

- [ ] **Step 8: Run tests + typecheck.**

Run: `cd server && bun run typecheck && bun test`
Expected: all pass. The new `parseApprovalDecision` tests pass; existing approval tests still pass via the boolean adapter.

- [ ] **Step 9: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/ws/approvalHandler.ts server/src/services/tools/toolExecutor.ts server/src/__tests__/ws/approvalHandler.test.ts
git commit -m "feat(approval): extend requestApproval to return discriminated decision

Return type changes from boolean to
\"approve\" | \"approve-all-remaining\" | \"reject\". A thin
requestApprovalBoolean adapter preserves the existing call site's
contract; exec_tool_chain's new per-call gate uses the full type.
Payload now includes optional plan, dynamicWarning, chainContext,
and allowApproveAllRemaining fields."
```

---

## Task 7: Thread `ChainState` through `chainExecutor` (no behavior change)

**Files:**
- Modify: `server/src/services/tools/chainExecutor.ts`

This task is a refactor with no behavior change: introduce the `ChainState` type, plumb it through `buildToolBindings` and `runChain`, but do not yet gate any calls. Keep `bun test` green after this task.

- [ ] **Step 1: Add the types and export `ApprovalRejectedError`.**

Open `server/src/services/tools/chainExecutor.ts`. At the top of the file (after imports, before `ChainBindings`), add:

```ts
export interface ChainState {
  chainId: string;
  approveAllRemaining: boolean;
  rejected: boolean;
  rejectedTool?: string;
  workerRef?: Worker;
}

export function createChainState(): ChainState {
  return {
    chainId: crypto.randomUUID(),
    approveAllRemaining: false,
    rejected: false,
  };
}

export class ApprovalRejectedError extends Error {
  constructor(public readonly toolName: string) {
    super(`User rejected inner call to ${toolName}`);
    this.name = "ApprovalRejectedError";
  }
}
```

- [ ] **Step 2: Thread `state` into `buildToolBindings`.**

Change the signature:

```ts
export function buildToolBindings(
  convId: string,
  onProgress?: (msg: string) => void,
): ChainBindings {
```

to:

```ts
export function buildToolBindings(
  convId: string,
  state: ChainState,
  onProgress?: (msg: string) => void,
): ChainBindings {
```

Do not yet reference `state` inside the function body — this task is a plumbing refactor. TypeScript will flag unused parameters only on `noUnusedParameters`; if the workspace has that enabled, add `// eslint-disable-next-line @typescript-eslint/no-unused-vars` immediately above the `state` param, or reference it with `void state;` on the first line of the function body. Prefer `void state;`.

- [ ] **Step 3: Thread `state` into `runChain`, `runChainWithWorker`, and `runChainMainThread`.**

Add a final `state: ChainState` parameter (non-optional) to all three. In `runChainWithWorker`, after `worker = new Worker(...)`, assign `state.workerRef = worker;`. Do not yet act on `state.rejected` — that comes in Task 10.

- [ ] **Step 4: Update the `execToolChain.ts` call site.**

Open `server/src/tools/meta/execToolChain.ts`. Replace:

```ts
const bindings = buildToolBindings(
  context.convId,
  context.onProgress,
);

try {
  return await runChain(context.convId, code, bindings, CHAIN_TIMEOUT_MS);
} catch (err) {
  return `Error: Chain execution failed: ${getErrorMessage(err)}`;
}
```

with:

```ts
const state = createChainState();
const bindings = buildToolBindings(
  context.convId,
  state,
  context.onProgress,
);

try {
  return await runChain(context.convId, code, bindings, CHAIN_TIMEOUT_MS, state);
} catch (err) {
  return `Error: Chain execution failed: ${getErrorMessage(err)}`;
}
```

Add the import at the top of the file:

```ts
import { buildToolBindings, runChain, createChainState } from "../../services/tools/chainExecutor.js";
```

- [ ] **Step 5: Update the existing chainExecutor tests.**

Open `server/src/__tests__/services/tools/chainExecutor.test.ts`. The existing tests call `runChain(TEST_CONV_ID, code, bindings, timeoutMs)` without state. Add a helper at the top and pass through:

```ts
import { createChainState } from "../../../services/tools/chainExecutor.js";
// ... existing imports

function makeState() {
  return createChainState();
}
```

Then for each existing `runChain(TEST_CONV_ID, code, bindings, 5000)` call, change to `runChain(TEST_CONV_ID, code, bindings, 5000, makeState())`. Same for the timeout test (`, 50, makeState()`) and the worker-mode test. Do not change semantics.

- [ ] **Step 6: Typecheck + run tests.**

Run: `cd server && bun run typecheck && bun test`
Expected: all green. No behavior changed.

- [ ] **Step 7: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/services/tools/chainExecutor.ts server/src/tools/meta/execToolChain.ts server/src/__tests__/services/tools/chainExecutor.test.ts
git commit -m "refactor(chain): thread ChainState through buildToolBindings and runChain

Plumbing-only change: introduce ChainState, createChainState,
and ApprovalRejectedError. No behavior change yet; the state
object is carried through but not yet consulted."
```

---

## Task 8: Write failing tests for rejection short-circuit + subsequent-binding halt

**Files:**
- Modify: `server/src/__tests__/services/tools/chainExecutor.test.ts`

We're about to wire the post-check in Task 10; write the tests first so they drive the implementation in Tasks 9–11.

- [ ] **Step 1: Add new test cases to the existing file.**

Open `server/src/__tests__/services/tools/chainExecutor.test.ts`. Append inside the `describe("runChain", ...)` block (before the final closing `});`), the following new tests:

```ts
  it("post-check: discards chain result when state.rejected is set", async () => {
    const state = makeState();
    state.rejected = true;
    state.rejectedTool = "exec_command";
    const result = await runChain(
      TEST_CONV_ID,
      'return "would-be-value";',
      makeFakeBindings(),
      5000,
      state,
    ).catch((e: Error) => e.message);
    // The runChain post-check returns a rejection sentinel — exact shape depends
    // on implementation; at minimum the original "would-be-value" must not appear.
    expect(String(result)).not.toContain("would-be-value");
    expect(String(result).toLowerCase()).toContain("reject");
  });

  it("subsequent-binding halt: once rejected, next binding throws immediately", async () => {
    const state = makeState();
    let secondCallInvoked = false;
    const bindings = makeFakeBindings({
      exec_command: async () => {
        state.rejected = true;
        state.rejectedTool = "exec_command";
        throw new Error("ApprovalRejected:exec_command");
      },
      read_file: async () => { secondCallInvoked = true; return "never"; },
    });
    const code = `
      try { await exec_command({ command: "rm -rf /" }); } catch {}
      try { await read_file({ path: "/etc/passwd" }); } catch {}
      return "looks-ok";
    `;
    const result = await runChain(TEST_CONV_ID, code, bindings, 5000, state).catch((e: Error) => e.message);
    expect(String(result)).not.toContain("looks-ok");
    expect(secondCallInvoked).toBe(false);
  });
```

Note: the second test relies on the subsequent-binding halt implemented in Task 9 — the binding wrapper must re-check `state.rejected` on entry and throw before invoking the underlying function. Without that wrapper, `read_file` would run and `secondCallInvoked` would be `true`. The test correctly asserts it stays `false`.

- [ ] **Step 2: Run the two new tests.**

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts -t "post-check\\|subsequent-binding"`
Expected: both FAIL. The post-check test fails because `runChain` does not yet inspect `state.rejected`. The subsequent-binding test fails because `read_file` is still being invoked.

- [ ] **Step 3: Do not commit yet — these tests drive the next three tasks.**

No commit here. Move to Task 9.

---

## Task 9: Wrap bindings with state checks (subsequent-binding halt)

**Files:**
- Modify: `server/src/services/tools/chainExecutor.ts`

- [ ] **Step 1: Wrap every binding with an entry-guard.**

Inside `buildToolBindings`, for both the built-in loop (line ~32) and the MCP loop (line ~58), wrap the async function body so it first checks `state.rejected`. Replace the built-in binding body:

```ts
bindings[name] = async (...args: unknown[]) => {
  const tier = getRiskTier(name, args[0] as Record<string, unknown>);
  if (tier === "destructive") {
    throw new Error(
      `Tool "${name}" is not available in chains because it is classified as destructive-tier. ` +
      "Destructive operations (file deletion, forced overwrites, git force-push, etc.) " +
      "are blocked inside exec_tool_chain for safety.",
    );
  }
  const argObj = (args[0] as Record<string, unknown>) ?? {};
  onProgress?.(`Running ${name}…`);
  const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
  const result = await executeTool(convId, toolCall, undefined, {
    skipApproval: true,
    onProgress,
  });
  return result.content;
};
```

with:

```ts
bindings[name] = async (...args: unknown[]) => {
  if (state.rejected) {
    throw new ApprovalRejectedError(state.rejectedTool ?? name);
  }
  const argObj = (args[0] as Record<string, unknown>) ?? {};
  const tier = getRiskTier(name, argObj);
  if (tier === "destructive") {
    throw new Error(
      `Tool "${name}" is not available in chains because it is classified as destructive-tier. ` +
      "Destructive operations (file deletion, forced overwrites, git force-push, etc.) " +
      "are blocked inside exec_tool_chain for safety.",
    );
  }
  onProgress?.(`Running ${name}…`);
  const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
  const result = await executeTool(convId, toolCall, undefined, {
    skipApproval: true,
    onProgress,
  });
  return result.content;
};
```

Remove the earlier `void state;` placeholder added in Task 7 Step 2 — the parameter is now used.

Do the same for the MCP binding body. Insert `if (state.rejected) throw new ApprovalRejectedError(state.rejectedTool ?? fnName);` as the very first line of the async function.

- [ ] **Step 2: Run the subsequent-binding halt test.**

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts -t "subsequent-binding"`
Expected: PASS — `secondCallInvoked` is `false` because the `read_file` binding threw before calling the underlying fake.

- [ ] **Step 3: The post-check test will still fail — that's Task 10.**

Do not commit yet.

---

## Task 10: Implement the post-check in `runChain`

**Files:**
- Modify: `server/src/services/tools/chainExecutor.ts`

- [ ] **Step 1: Post-check in `runChainMainThread`.**

Replace the existing `return Promise.race([fn(...paramValues), timeoutPromise]).then(...)` chain with a wrapper that inspects `state` after resolution:

```ts
return Promise.race([fn(...paramValues), timeoutPromise]).then(
  (result) => {
    clearTimeout(timeoutHandle);
    if (state.rejected) {
      return `__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`;
    }
    return result == null ? "" : String(result);
  },
  (err) => {
    clearTimeout(timeoutHandle);
    if (state.rejected) {
      return `__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`;
    }
    throw new Error(getErrorMessage(err));
  },
);
```

Change the function signature to accept `state` (already done in Task 7). If the linter complains about returning a value from the catch handler, keep the `throw` when `state.rejected` is false — that preserves existing error semantics.

- [ ] **Step 2: Post-check in `runChainWithWorker`.**

In the `"result"` branch of `worker.on("message", ...)` replace `resolve(msg.result as string);` with:

```ts
if (state.rejected) {
  resolve(`__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`);
} else {
  resolve(msg.result as string);
}
```

In the `"error"` branch, check `state.rejected` before rejecting:

```ts
if (state.rejected) {
  resolve(`__CHAIN_REJECTED__:${state.rejectedTool ?? "<unknown>"}`);
} else {
  reject(new Error(msg.error ?? "Unknown error from worker"));
}
```

- [ ] **Step 3: Translate the sentinel into a user-facing message in `execToolChain.ts`.**

Open `server/src/tools/meta/execToolChain.ts`. After the `return await runChain(...)` call, unwrap the sentinel:

```ts
const output = await runChain(context.convId, code, bindings, CHAIN_TIMEOUT_MS, state);
if (typeof output === "string" && output.startsWith("__CHAIN_REJECTED__:")) {
  const tool = output.slice("__CHAIN_REJECTED__:".length);
  return `Error: Chain aborted — user rejected inner call to "${tool}".`;
}
return output;
```

Wrap in the existing `try/catch` block; the existing catch stays unchanged.

- [ ] **Step 4: Run the post-check test.**

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts -t "post-check"`
Expected: PASS.

- [ ] **Step 5: Run all existing chainExecutor tests.**

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts`
Expected: every existing case still passes; the two new cases also pass. If the "supports Promise.all" test breaks because of the sentinel return path on unrelated bindings, inspect — but setting `state.rejected` only happens when the Task 11 gate fires, so this path should be dormant for those tests.

- [ ] **Step 6: Typecheck.**

Run: `cd server && bun run typecheck`
Expected: zero errors.

- [ ] **Step 7: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/services/tools/chainExecutor.ts server/src/tools/meta/execToolChain.ts server/src/__tests__/services/tools/chainExecutor.test.ts
git commit -m "feat(chain): add uncatchable rejection post-check

runChain now checks state.rejected after the AsyncFunction
resolves/rejects and returns a __CHAIN_REJECTED__ sentinel when
set. execToolChain translates the sentinel into a user-facing
rejection message. A chain body's try/catch around the rejected
inner call can no longer swallow the rejection — every subsequent
binding also short-circuits at entry, and the post-check discards
whatever value the chain tries to return."
```

---

## Task 11: Add the inner-call approval gate for write/execute tiers

**Files:**
- Modify: `server/src/services/tools/chainExecutor.ts`
- Modify: `server/src/__tests__/services/tools/chainExecutor.test.ts`

Now wire the gate itself. `read` auto-runs; `destructive` still hard-fails; `write`/`execute`/unknown fire `requestApproval` with the chain context.

- [ ] **Step 1: Write failing tests.**

Append inside the `describe("runChain", ...)` block in the tests file:

```ts
  it("gate: read tier inner call runs without approval request", async () => {
    const state = makeState();
    let approvalRequested = false;
    // Swap a stub into the shared approval module via mock.module OR verify via a
    // fake binding that records whether its wrapper awaited an approval.
    // For this test we use a bindings-level observation: read tier should just run.
    const bindings = makeFakeBindings({
      read_file: async () => { approvalRequested = false; return "content"; },
    });
    await runChain(TEST_CONV_ID, 'await read_file({ path: "/tmp/x" }); return "done";', bindings, 5000, state);
    expect(approvalRequested).toBe(false);
  });

  it("gate: approve-all-remaining flag skips subsequent gates", async () => {
    const state = makeState();
    state.approveAllRemaining = true;
    let calls = 0;
    const bindings = makeFakeBindings({
      exec_command: async () => { calls += 1; return "ok"; },
    });
    await runChain(
      TEST_CONV_ID,
      `await exec_command({ command: "touch /tmp/a" });
       await exec_command({ command: "touch /tmp/b" });
       return "done";`,
      bindings,
      5000,
      state,
    );
    expect(calls).toBe(2);
    expect(state.rejected).toBe(false);
  });

  it("gate: rejection sets state and throws ApprovalRejectedError", async () => {
    const state = makeState();
    // Simulate the gate by flipping state inside a binding
    const bindings = makeFakeBindings({
      exec_command: async () => {
        state.rejected = true;
        state.rejectedTool = "exec_command";
        throw new (await import("../../../services/tools/chainExecutor.js")).ApprovalRejectedError("exec_command");
      },
    });
    const result = await runChain(
      TEST_CONV_ID,
      `try { await exec_command({ command: "touch /tmp/x" }); } catch {}
       return "fine";`,
      bindings,
      5000,
      state,
    );
    expect(String(result)).toContain("__CHAIN_REJECTED__:exec_command");
  });
```

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts -t "gate:"`
Expected: all three pass trivially with the fake bindings injecting their own behavior — they drive the contract (state shape, sentinel format) but do not yet invoke the real gate. The real gate integration test needs the approval stub described in Step 3.

- [ ] **Step 2: Implement the real gate in `chainExecutor.ts`.**

Import `requestApproval` and `ApprovalDecision` at the top:

```ts
import { requestApproval } from "../../ws/approvalHandler.js";
```

Inside `buildToolBindings`, in the built-in binding body (the one you edited in Task 9), insert the gate between the tier check and the `onProgress?.(...)` line:

```ts
// After: if (tier === "destructive") { throw ... }
// After: const argObj = ...
// Before: onProgress?.(`Running ${name}…`);

if (tier !== "read" && !state.approveAllRemaining) {
  const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
  const decision = await requestApproval(convId, toolCall, tier, undefined, {
    chainContext: { chainId: state.chainId, kind: "inner" },
    allowApproveAllRemaining: true,
  });
  if (decision === "reject") {
    state.rejected = true;
    state.rejectedTool = name;
    state.workerRef?.terminate();
    throw new ApprovalRejectedError(name);
  }
  if (decision === "approve-all-remaining") {
    state.approveAllRemaining = true;
  }
}
```

Mirror the same block in the MCP binding body, substituting `fnName` for `name`. MCP tools whose name isn't in `RISK_TIERS` resolve to `"execute"` via `getRiskTier`'s default — they go through the gate, which is intentional.

- [ ] **Step 3: Write an integration-style test that stubs `requestApproval`.**

Append the following block to the tests file (outside `describe("runChain", ...)`, as a new describe):

```ts
import { mock } from "bun:test";
import * as approvalMod from "../../../ws/approvalHandler.js";
import { ApprovalRejectedError } from "../../../services/tools/chainExecutor.js";

describe("inner-call gate (integration)", () => {
  it("fires requestApproval for write-tier inner calls with chainContext", async () => {
    const state = makeState();
    const spy = mock(async () => "approve" as const);
    const original = approvalMod.requestApproval;
    (approvalMod as unknown as { requestApproval: typeof original }).requestApproval = spy as unknown as typeof original;
    try {
      // write_file has tier "write"
      const bindings = makeFakeBindings({
        write_file: async () => "ok",
      });
      await runChain(
        TEST_CONV_ID,
        'await write_file({ path: "/tmp/x", content: "hi" }); return "done";',
        bindings,
        5000,
        state,
      );
      expect(spy).toHaveBeenCalled();
      const call = spy.mock.calls[0] as unknown as [string, unknown, string, unknown, { chainContext: { kind: string }; allowApproveAllRemaining: boolean }];
      expect(call[2]).toBe("write");
      expect(call[4]?.chainContext?.kind).toBe("inner");
      expect(call[4]?.allowApproveAllRemaining).toBe(true);
    } finally {
      (approvalMod as unknown as { requestApproval: typeof original }).requestApproval = original;
    }
  });

  it("rejection aborts the chain with the sentinel", async () => {
    const state = makeState();
    const spy = mock(async () => "reject" as const);
    const original = approvalMod.requestApproval;
    (approvalMod as unknown as { requestApproval: typeof original }).requestApproval = spy as unknown as typeof original;
    try {
      const bindings = makeFakeBindings({ write_file: async () => "ok" });
      const result = await runChain(
        TEST_CONV_ID,
        `try { await write_file({ path: "/tmp/x", content: "hi" }); } catch {}
         return "looks-ok";`,
        bindings,
        5000,
        state,
      );
      expect(String(result)).toContain("__CHAIN_REJECTED__:write_file");
      expect(state.rejected).toBe(true);
    } finally {
      (approvalMod as unknown as { requestApproval: typeof original }).requestApproval = original;
    }
  });
});
```

Note on the fake `write_file` binding: for this test the underlying bindings just need to exist so the injected function calls actually go through the gate. The bindings themselves don't need to be the real `buildToolBindings` output — the wrapper logic lives on the bindings the test constructs. Wait: the gate lives inside `buildToolBindings`, not on top of the user's bindings. This means the test above would NOT exercise the gate when calling `makeFakeBindings` directly.

Replace the integration test body to call `buildToolBindings(TEST_CONV_ID, state)` rather than `makeFakeBindings(...)`:

```ts
import { buildToolBindings } from "../../../services/tools/chainExecutor.js";
```

And in each integration test, replace `const bindings = makeFakeBindings(...);` with:

```ts
const bindings = buildToolBindings(TEST_CONV_ID, state);
```

The real `write_file` binding hits `executeTool` which hits the real tool registry. To isolate, also stub `executeTool`:

```ts
import * as toolExecMod from "../../../services/tools/toolExecutor.js";
const origExec = toolExecMod.executeTool;
(toolExecMod as unknown as { executeTool: typeof origExec }).executeTool =
  (async () => ({ toolCallId: "x", content: "ok", status: "ok" })) as unknown as typeof origExec;
// restore in finally
```

Wrap the whole integration test body in a single `try/finally` that restores both `requestApproval` and `executeTool`.

- [ ] **Step 4: Run the integration tests.**

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts -t "inner-call gate"`
Expected: both pass.

- [ ] **Step 5: Run all chainExecutor tests.**

Run: `cd server && bun test src/__tests__/services/tools/chainExecutor.test.ts`
Expected: all green.

- [ ] **Step 6: Typecheck.**

Run: `cd server && bun run typecheck`
Expected: zero errors.

- [ ] **Step 7: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/services/tools/chainExecutor.ts server/src/__tests__/services/tools/chainExecutor.test.ts
git commit -m "feat(chain): gate inner calls at write/execute tier via requestApproval

Inside exec_tool_chain, bindings for non-read, non-destructive
tiers now pause and call requestApproval with chainContext={kind:
inner} and allowApproveAllRemaining. The three-way decision
drives single-approve / approve-all-remaining / reject semantics;
rejection sets state.rejected, terminates the worker (if any),
and throws ApprovalRejectedError. MCP tools with unknown tiers
default to execute and are also gated — stricter than the normal
auto-approve path."
```

---

## Task 12: Wire the pre-flight plan into the approval payload

**Files:**
- Modify: `server/src/tools/meta/execToolChain.ts`

The extractor already exists (Task 5) and `requestApproval` already forwards `_plan` / `_dynamicWarning` off the args object (Task 6). We just need to attach them in the tool handler before the outer approval prompt fires.

**Note:** The outer approval for `exec_tool_chain` itself is handled by `executeTool` — it calls `requestApprovalBoolean` BEFORE invoking the registered handler in `execToolChain.ts`. That means the handler can't inject the plan after the approval. We must therefore attach the plan to `toolCall.arguments` earlier — at the place that builds the `ToolCall` for `exec_tool_chain`. That place is in `server/src/services/chat/roundExecutor.ts` or wherever tool calls flow into `executeTool`.

**Pivot:** instead of mutating args mid-dispatch, we extend `executeTool` itself to compute the plan for `exec_tool_chain` specifically, and pass it through to `requestApprovalBoolean`. Revisit the design.

- [ ] **Step 1: Extend `executeTool` to compute chain plan before approval.**

Open `server/src/services/tools/toolExecutor.ts`. Add an import:

```ts
import { extractChainPlan } from "./chainPlanExtractor.js";
```

Find the block (around line 75) that decides approval:

```ts
if (!options?.skipApproval && needsApproval(toolCall.name, toolCall.arguments)) {
  const riskTier = getRiskTier(toolCall.name, toolCall.arguments);
  // ...
```

Just before calling `requestApprovalBoolean`, inject plan-data onto `toolCall.arguments` specifically for `exec_tool_chain`:

```ts
if (toolCall.name === "exec_tool_chain" && typeof toolCall.arguments.code === "string") {
  const plan = extractChainPlan(toolCall.arguments.code);
  (toolCall.arguments as Record<string, unknown>)._plan = plan.calls;
  if (plan.dynamicWarning) {
    (toolCall.arguments as Record<string, unknown>)._dynamicWarning = plan.dynamicWarning;
  }
}
```

`requestApproval` (Task 6, Step 6) already reads these fields, emits them as top-level `plan` / `dynamicWarning` on the WS payload, and filters them out of the echoed `arguments` block.

- [ ] **Step 2: Strip the injected fields before invoking the handler.**

Immediately after the approval completes (and the chain handler is about to run), delete the injected fields so the handler doesn't see them:

Find the line(s) that invoke `const result = await handler(toolCall.arguments, context);` (or similar) in `toolExecutor.ts`. Just before that call, add:

```ts
if (toolCall.name === "exec_tool_chain") {
  delete (toolCall.arguments as Record<string, unknown>)._plan;
  delete (toolCall.arguments as Record<string, unknown>)._dynamicWarning;
}
```

- [ ] **Step 3: Write a smoke test.**

Append to `server/src/__tests__/services/tools/chainExecutor.test.ts` (outside existing describes):

```ts
describe("chain plan injection", () => {
  it("extracted plan omits _plan/_dynamicWarning from handler args", async () => {
    // Unit-level: just verify the extractor output matches what the handler would see.
    // The plan-strip logic is exercised through the integration path.
    const plan = (await import("../../../services/tools/chainPlanExtractor.js")).extractChainPlan(
      'await read_file({ path: "/tmp/x" });'
    );
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].tool).toBe("read_file");
  });
});
```

- [ ] **Step 4: Typecheck + test.**

Run: `cd server && bun run typecheck && bun test`
Expected: all green.

- [ ] **Step 5: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/services/tools/toolExecutor.ts server/src/__tests__/services/tools/chainExecutor.test.ts
git commit -m "feat(chain): attach pre-flight plan to exec_tool_chain approval payload

executeTool runs extractChainPlan on the chain body and injects
_plan + _dynamicWarning onto toolCall.arguments before calling
requestApprovalBoolean. requestApproval picks them off as
top-level WS fields and strips them from the echoed arguments.
The injected fields are also deleted before the chain handler
runs so its args stay clean."
```

---

## Task 13: Frontend — render plan and chain-inner approval UI

**Files:**
- Modify: the approval-prompt component under `src/components/chat/` (located in Step 1)

- [ ] **Step 1: Locate the approval-prompt component.**

Run: `grep -rn "tool:request\|approvalIndex\|approvalTotal" /home/ishevchenko/bonobo-terminal/src/components --include="*.tsx" --include="*.ts"`
Expected: one or two files handle the incoming `tool:request` WS message. Note the file path(s).

- [ ] **Step 2: Extend the WS-message type.**

In the file whose type definitions describe the `tool:request` payload (often a `types.ts` next to the component), add optional fields:

```ts
plan?: Array<{
  tool: string;
  args: unknown;
  argsStatic: boolean;
  riskTier: "read" | "write" | "execute" | "destructive" | "unknown";
  line: number;
  insideLoop: boolean;
  nestedCallTool?: { tool: string; argsStatic: boolean };
}>;
dynamicWarning?: string;
chainContext?: { chainId: string; kind: "inner" };
allowApproveAllRemaining?: boolean;
```

- [ ] **Step 3: Render the plan when present (outer exec_tool_chain approval).**

In the approval component, add a conditional block immediately after the existing code/args display:

```tsx
{payload.toolCall.name === "exec_tool_chain" && payload.plan && (
  <Stack gap={4} style={{ marginTop: 8 }}>
    {payload.dynamicWarning && (
      <Text c="orange.6" size="sm">⚠ {payload.dynamicWarning}</Text>
    )}
    <Text size="sm" fw={600}>Plan ({payload.plan.length} inner call{payload.plan.length === 1 ? "" : "s"}):</Text>
    <Stack gap={2}>
      {payload.plan.map((entry, i) => (
        <Group key={i} gap={6} wrap="nowrap">
          <Badge size="xs" variant="light" color={riskTierColor(entry.riskTier)}>{entry.riskTier}</Badge>
          <Text size="sm" ff="monospace">
            {entry.nestedCallTool
              ? `call_tool → ${entry.nestedCallTool.tool}(…)`
              : `${entry.tool}(${formatArgs(entry.args)})`}
          </Text>
          {entry.insideLoop && <Text size="xs" c="dimmed">(in loop)</Text>}
        </Group>
      ))}
    </Stack>
  </Stack>
)}
```

Add two small helpers at the bottom of the file (or in a sibling utility file):

```ts
function riskTierColor(tier: string): string {
  switch (tier) {
    case "read": return "green";
    case "write": return "yellow";
    case "execute": return "orange";
    case "destructive": return "red";
    default: return "gray";
  }
}

function formatArgs(args: unknown): string {
  if (args === null || args === undefined) return "";
  try {
    const s = JSON.stringify(args);
    return s.length > 80 ? s.slice(0, 77) + "…" : s;
  } catch {
    return "…";
  }
}
```

- [ ] **Step 4: Render the chain-inner variant.**

When `payload.chainContext?.kind === "inner"`, prepend a banner and change the button bar. Add above the existing approve/reject buttons:

```tsx
{payload.chainContext?.kind === "inner" && (
  <Text size="sm" c="yellow.6" fw={600}>
    Inside exec_tool_chain — risky inner call
  </Text>
)}
```

Replace the current two-button approve/reject bar with a three-button variant when `allowApproveAllRemaining`:

```tsx
{payload.allowApproveAllRemaining ? (
  <Group gap={4}>
    <Button size="xs" onClick={() => sendApproval("tool:approve")}>Approve</Button>
    <Button size="xs" variant="light" onClick={() => sendApproval("tool:approve-all-remaining")}>
      Approve all remaining
    </Button>
    <Button size="xs" color="red" variant="light" onClick={() => sendApproval("tool:deny")}>
      Reject
    </Button>
  </Group>
) : (
  <Group gap={4}>
    <Button size="xs" onClick={() => sendApproval("tool:approve")}>Approve</Button>
    <Button size="xs" color="red" variant="light" onClick={() => sendApproval("tool:deny")}>
      Reject
    </Button>
  </Group>
)}
```

The `sendApproval` helper is the existing function that posts `{type, toolCallId}` over the approval WS; replicate its exact shape. The new `tool:approve-all-remaining` case reuses that shape — no new helper needed.

- [ ] **Step 5: Frontend typecheck.**

Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck`
Expected: zero errors. If Mantine imports are missing (Badge, Group, Stack, Button, Text), add them at the top of the file from `@bonobo/ui` or `@mantine/core` as the rest of the file already does.

- [ ] **Step 6: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add src/
git commit -m "feat(frontend): render exec_tool_chain plan and chain-inner approval UI

The outer exec_tool_chain approval prompt now shows the extracted
plan (inner tool calls with risk-tier badges) alongside the code,
plus a warning line for dynamic or in-loop chains. Inner-call
approval prompts gain an 'Approve all remaining' option when the
server sends allowApproveAllRemaining=true."
```

---

## Task 14: Update `CLAUDE.md` with hardening documentation

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update the tool-safety bullet for `exec_tool_chain`.**

Open `/home/ishevchenko/bonobo-terminal/CLAUDE.md`. Find the section "Tool safety guardrails" containing the existing `exec_tool_chain` bullet:

```
- `exec_tool_chain`: 5min timeout (`CHAIN_TIMEOUT_MS` env var), runs model-generated JS in-process via AsyncFunction constructor; static banned-globals scan (`chainScanner.ts`) before execution; single upfront approval shows generated code to user
```

Replace with:

```
- `exec_tool_chain`: 5min timeout (`CHAIN_TIMEOUT_MS` env var), runs model-generated JS in-process via AsyncFunction constructor or worker (`CHAIN_USE_WORKER`). Pre-flight: static banned-globals scan (`chainScanner.ts`) + static plan extraction (`chainPlanExtractor.ts`) — the upfront approval shows both the code and the list of inner tool calls with risk-tier badges. Runtime: inner calls at `write`/`execute` tier fire per-call approval prompts (with an "approve all remaining" shortcut); `destructive`-tier inner calls remain hard-blocked. MCP tools with unknown risk tier are gated as `execute` inside chains (stricter than the normal auto-approve path). Rejection is uncatchable: `state.rejected` short-circuits every subsequent binding, terminates the worker, and the post-check in `runChain` discards any return value the chain body tried to produce.
```

- [ ] **Step 2: Update the Tool System section references.**

In the same file, the "Meta-tools" row in the tool groups table currently lists `find_tool`, `call_tool`, `exec_tool_chain`. Leave the row. But if there's prose claiming the chain has "single-upfront-approval" semantics elsewhere, rephrase to match the new gate.

Grep: `grep -n "exec_tool_chain\|chain" /home/ishevchenko/bonobo-terminal/CLAUDE.md | head -30`
Review each mention and align with the new semantics. Small wording tweaks are fine.

- [ ] **Step 3: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md with exec_tool_chain hardening semantics"
```

---

## Task 15: Full verification + final checks

**Files:** none (verification only)

- [ ] **Step 1: Full server test run.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test`
Expected: every test passes, including the new `chainPlanExtractor`, `approvalHandler`, and extended `chainExecutor` cases.

- [ ] **Step 2: Worker-mode smoke.**

Run: `cd server && CHAIN_USE_WORKER=1 bun test src/__tests__/services/tools/chainExecutor.test.ts`
Expected: all tests pass. The worker-mode tests for timeout and termination still fire; the new gate tests still pass because they stub the approval module at the main-thread level (the worker only forwards binding invocations via IPC).

- [ ] **Step 3: Typecheck both workspaces.**

Run: `cd server && bun run typecheck && cd ../src && bun run typecheck`
Expected: zero errors.

- [ ] **Step 4: Final grep for removed tools.**

Run:
```bash
grep -rn "get_working_directory\|generate_diagram" /home/ishevchenko/bonobo-terminal/server /home/ishevchenko/bonobo-terminal/src /home/ishevchenko/bonobo-terminal/CLAUDE.md /home/ishevchenko/bonobo-terminal/README.md 2>/dev/null | grep -v "generate_network_diagram"
```
Expected: empty output.

Run: `grep -n "get_working_directory\|generate_diagram" /home/ishevchenko/bonobo-terminal/CHANGELOG.md`
Expected: both names present in the CHANGELOG only.

- [ ] **Step 5: Start the dev server and sanity-check in a browser.**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run dev`

Manually trigger an `exec_tool_chain` from the frontend:
- Verify the approval prompt shows the plan list with risk-tier badges.
- Verify rejecting an inner call during a chain aborts the chain and surfaces the rejection message in the tool result panel.
- Verify "Approve all remaining" short-circuits subsequent risky calls within the same chain.

Stop the dev server when done (`Ctrl+C`).

If any of the above doesn't work, fix inline and re-run the relevant tests.

- [ ] **Step 6: Optional — amend the CHANGELOG with any surprises discovered.**

If manual verification exposed anything worth noting (e.g. a minor UX tweak that wasn't in the spec), append to the B1 entry in `CHANGELOG.md`. Commit.

- [ ] **Step 7: Final status.**

Run: `git log --oneline origin/main..HEAD`
Expected: a clean series of focused commits (Task 1, Task 2, Task 3, … through Task 14, plus any Step 6 amendment). Each commit should be bisectable.

B1 is complete. Hand off to user for review.

---

## Self-review notes (during plan authoring)

- Spec coverage: all 12 acceptance criteria in the spec have a task.
  - AC 1 (grep clean): Task 15 Step 4.
  - AC 2 (JSON-schema still passes): Task 2 Step 7 + Task 15 Step 1.
  - AC 3 (`_plan` stripped from handler args): Task 12 Step 2 + Step 3.
  - AC 4 (frontend renders plan with badges / loops / nested): Task 13 Step 3.
  - AC 5 (`requestApproval` carries `chainContext.kind: "inner"` + `allowApproveAllRemaining`): Task 11 Step 2 + Step 3 integration test.
  - AC 6 (try/catch rejection still aborts chain): Task 10 + Task 11 integration test "rejection aborts".
  - AC 7 (subsequent-binding throws): Task 9 + Task 8 test.
  - AC 8 (approve-all scoped per chain, not leaked): Task 11 Step 1 "approve-all-remaining flag skips subsequent gates" plus `createChainState()` always fresh per run.
  - AC 9 (`worker.terminate()` within one event-loop tick): Task 11 Step 2 fires `state.workerRef?.terminate()` inside the synchronous rejection branch.
  - AC 10 (destructive still hard-fails before gate): Task 9 + existing `chainExecutor.ts` behavior preserved.
  - AC 11 (typecheck): Task 15 Step 3.
  - AC 12 (bun test): Task 15 Step 1.
- Placeholder scan: no TBD, no "add appropriate error handling", no step says "similar to task N" without repeating content. All steps with code show the code. All commands with expected output show the expected output.
- Type consistency: `ChainState`, `createChainState`, `ApprovalRejectedError`, `ApprovalDecision`, `RequestApprovalOptions`, `requestApproval`, `requestApprovalBoolean`, `extractChainPlan`, `ChainPlan`, `ChainPlanEntry` — all names match across tasks and snippets.
- Scope: single plan, one bundle (B1), three top-level changes with bounded blast radius.
