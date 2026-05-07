# B1 — Removals & exec_tool_chain Hardening

**Date:** 2026-04-17
**Status:** Design
**Parent audit:** `docs/superpowers/specs/2026-03-31-tool-audit-cleanup-design.md` (if present) and 2026-04-17 built-in tool audit conversation.
**Related prior work:** `docs/superpowers/specs/2026-04-15-exec-tool-chain-design.md`, `-roadmap.md`, `-status.md`, `-progress.md`.

## Summary

This is the first of five themed bundles (B1–B5) decomposing the 2026-04-17 built-in tool audit.

B1 delivers:

1. **Hard-delete `get_working_directory`** — a one-line wrapper returning `context.cwd`, identical to `exec_command pwd`.
2. **Hard-delete `generate_diagram`** — a 43-line pass-through to `mermaidAgentService` with a fallback that just tells the model to write Mermaid inline.
3. **Harden `exec_tool_chain`** — add a pre-flight plan, reuse the existing per-tool approval channel for risky inner calls (with an "approve all remaining" shortcut), and an uncatchable rejection path that also halts subsequent bindings. Keep the existing single-upfront-approval UX intact.

Not in scope: B2–B5 bundles (web consolidation, SSH consolidation, search/memory merges, download + exec merges).

## Audit-grounded corrections to initial brainstorm

Cross-checked against the live source on 2026-04-17. The following claims from the brainstorm needed correction; the spec below reflects the corrected design:

- `acorn` is **already a direct dep** of the server workspace (`server/package.json`: `"acorn": "^8.16.0"`, used by `chainScanner.ts`). No new dependency needed.
- `chainScanner.ts` already **rejects computed-member-expression** (`tools[name](...)`). The spec's "dynamic tool name" warning case is therefore unreachable from a scanner-accepted body — drop it.
- `chainExecutor.ts` already **blocks `destructive`-tier inner calls** at the binding level (lines 36–42 for built-ins, 62–66 for MCP). The new gate must therefore cover **`write` + `execute` only**, OR replace the existing block (we keep it; gate is additive).
- `exec_tool_chain` runs through **either main thread or a worker** depending on `CHAIN_USE_WORKER`. In worker mode, every binding call still executes on the **main thread** via the `worker.on("message", ...)` IPC handler (`chainExecutor.ts:153–196`), so the approval gate naturally works in both modes — but the post-check rejected-flag must live on the main thread, and we must also `worker.terminate()` once it flips (otherwise non-rejected non-destructive calls still run).
- The standard approval flow (`server/src/ws/approvalHandler.ts` + `services/tools/toolExecutor.ts`) already supports per-call approval keyed by `toolCall.id`, with 60s timeout and llama heartbeat protection. **Reuse it** instead of adding a parallel `chain-inner-call` WS message type. We extend the response shape with `approve-all-remaining` rather than building a new channel.
- The `Worker` thread serializes thrown errors as plain `Error.message` strings (`chainWorker.js`), so `ApprovalRejectedError` cannot be detected by class on the chain side — but it doesn't need to be. The post-check on `state.rejected` is the enforcement primitive; the error class is just a marker for the binding wrapper itself.

## Goals

- Reduce the local 16-tool budget pressure by removing two tools that add zero functional value.
- Close the `exec_tool_chain` approval loophole where the model could wrap risky inner calls in `try/catch` and retry after rejection.
- Give the user better information before approving a chain: the list of inner tool calls and their args, not just the code.

## Non-goals

- No redesign of the exec_tool_chain upfront approval UX. The plan is additive information next to the existing approve/reject buttons.
- No changes to the `mermaidAgentService` backing service (only the tool that exposed it). Pruning the service belongs in a later cleanup if it stays unused.
- No deprecation window. This is a single-user local app; the user chose hard delete.
- No migration scripts. No persisted references to either removed tool.

---

## Section 1 — Removals

### Rationale

**`get_working_directory`** (`server/src/tools/core/getWorkingDirectory.ts`) is 8 lines total, 2 of which do real work:

```ts
return context.cwd;
```

The system prompt already carries the current working directory as part of the session context. `exec_command pwd` is the exact behavioral equivalent when a model wants the value in a tool result. Retention cost: 1 slot of the 16-tool local budget and one more name to disambiguate.

**`generate_diagram`** (`server/src/tools/diagram/generateDiagram.ts`) is 27 lines, entirely dispatch into `mermaidAgent.generateDiagram(...)`. When the agent is unavailable, the tool's fallback message instructs the model to write Mermaid inline — which is exactly what the model would have done without the tool. Models already produce valid Mermaid without delegation for normal diagrams; the specialized `generate_network_diagram` stays because it does real host/ARP collection work.

### Changes

The full reference list comes from `grep -rn "get_working_directory\|generate_diagram" /home/ishevchenko/bonobo-terminal` (run 2026-04-17, 28 files matched). Implementation must touch every site below or grep will fail acceptance criterion 1.

**Delete files:**
- `server/src/tools/core/getWorkingDirectory.ts`
- `server/src/tools/diagram/generateDiagram.ts`
- `server/src/__tests__/services/tools/toolExecutor.test.ts` and `toolRouter.test.ts` — keep files, remove only the cases referencing the two tool names.
- `server/src/__tests__/e2e.test.ts` — remove cases referencing the two tool names.

**Edit (code & config):**
- `server/data/tool-definitions.json` — remove the `get_working_directory` entry from the `core` array and the entire `mermaidAgent` array (single tool inside) plus any reference inside the `discoverable` array. Schema validation must still pass after edit.
- `server/src/config/toolDefs/index.ts` — remove the now-empty `MERMAID_AGENT_TOOLS = data.mermaidAgent` export (line 37) and any imports of it. If the JSON schema (`server/data/schemas/tool-definitions.schema.json`) requires the `mermaidAgent` key, update the schema too.
- `server/src/tools/index.ts` — remove `import "./core/getWorkingDirectory.js"` (line 11) and `import "./diagram/generateDiagram.js"` (line 58).
- `server/src/services/tools/toolRouter.ts` — remove `"generate_diagram"` from `DISCOVERABLE_TOOL_NAMES` (line 43).
- `server/src/services/tools/commandRisk.ts` — remove the `get_working_directory: "read"` (line 11) and `generate_diagram: "read"` (line 46) entries from `RISK_TIERS`.
- `server/src/services/systemPrompt.ts` — line 69 hard-codes `find_tool("diagram") to discover the generate_diagram tool`. Replace the sentence with a directive to write inline mermaid only.
- `src/utils/toolGroups.ts` — remove `"get_working_directory"` from the core group (line 4) and any diagram group.
- `src/components/knowledge-map/knowledgeMapData.ts` — remove the `generate_diagram` node and any edges referencing it; the knowledge map will lose one node, which is correct.

**Edit (docs):**
- `CLAUDE.md` — strike from the tool system tables, discoverable-tools table, and any prose mention.
- `README.md` — remove any tool list mention.
- `docs/superpowers/specs/2026-04-15-exec-tool-chain-*.md` — leave as historical record (per Section 3 below).

**Create:**
- `CHANGELOG.md` — does not currently exist. Create with a single B1 entry. Future bundles append.

**Untouched (with caveat):**
- `server/src/services/agents/mermaidAgentService.ts` stays. After this change it has zero consumers (the only caller was `generateDiagram.ts`). Mark with a `// TODO(b2-or-later): unused — delete if no consumer reappears` comment so a follow-up sweep can remove it cleanly without re-investigating.

### Risk

Any conversation mid-prompt that asks for one of these two tool names will hit `tool not found` on that call and the model will self-correct on retry. Acceptable for a single-user local app with no external API surface.

---

## Section 2 — exec_tool_chain Hardening

### Threat model being addressed

The audit flagged `exec_tool_chain` as an approval-flow escape hatch. Two specific weaknesses:

1. **Hidden intent.** The user approves the code upfront, but the code's effects are not surfaced in human-readable form. A long chain body can be hard to read quickly; the user may skim it.
2. **Catchable rejection.** Inner tool calls today run without per-call approval prompts. Even if we add them, a naive implementation would let the chain's `try/catch` around an inner call swallow the rejection and retry with different args — defeating user intent.

Both are closed by this design.

### Architecture

Four localized additions/modifications, all in the `exec_tool_chain` code path:

#### 2.1 Pre-flight plan extractor

**New file:** `server/src/services/tools/chainPlanExtractor.ts`

**Parser:** `acorn` — already a direct dep (`server/package.json: "acorn": "^8.16.0"`, used by `chainScanner.ts`). No dependency change.

**Where it runs:** invoked by `chainScanner` consumer in `server/src/tools/meta/execToolChain.ts` **after** `scanCode(code)` succeeds and **before** the upfront approval prompt. The plan is then attached to the args object that flows through the existing `executeTool` → `requestApproval` path. Concretely: extend the args type with a server-injected `_plan` field that the approval payload picker reads (and that the approval handler strips before passing to the tool). This avoids a parallel approval channel.

**Input:** the chain code string (the async function body the model produced, already scanner-validated).

**Output:**

```ts
interface ChainPlan {
  calls: Array<{
    tool: string;
    args: unknown;           // extracted object-literal, or null if non-literal
    argsStatic: boolean;     // true if args could be resolved at parse time
    riskTier: "read" | "write" | "execute" | "destructive" | "unknown";
    line: number;            // line in the chain body
    insideLoop: boolean;     // true if any ancestor is a For/While/ForOf node
    nestedCallTool?: { tool: string; argsStatic: boolean }; // when call_tool wraps another tool
  }>;
  dynamicWarning?: string;   // e.g. "2 calls inside a loop; 1 with non-literal args"
}
```

**Algorithm:**

1. Parse body with `acorn.parse(code, { sourceType: "script", ecmaVersion: 2022, allowAwaitOutsideFunction: true })`. **Note:** `script` (not `module`) — matches `chainScanner.ts` and avoids accepting `import`/`export` statements that the scanner rejects anyway.
2. Walk the AST. For each `AwaitExpression` whose argument is a `CallExpression`:
   - If `callee.type !== "Identifier"` → skip silently. The scanner already rejects computed/member-expression callees, so this is unreachable from a scanner-accepted body. Defensive only.
   - If `callee.name` is in `getRegisteredToolNames()` ∪ MCP names ∪ `listTools` → record a call. Otherwise skip (probably user-defined helper inside the chain).
   - Args: if a single `ObjectExpression` with literal string/number/boolean/null properties → set `argsStatic = true` and serialize as JSON. Otherwise → `argsStatic = false`, `args = null`; increment "dynamic args" counter.
   - Loop ancestor: if any `ForStatement` / `WhileStatement` / `ForOfStatement` / `ForInStatement` ancestor → set `insideLoop = true`; increment "inside loop" counter.
   - **Risk tier**: call `getRiskTier(callee.name, parsedArgs ?? {})` (so `exec_command("ls")` correctly downgrades to `read`). For unknown MCP names → `"execute"` (matches `getRiskTier`'s default branch). For `call_tool` with a static `tool_name` literal → recurse one level for tier; populate `nestedCallTool`.
3. If any counter > 0, format `dynamicWarning` as a human-readable line, e.g. `"2 calls inside a loop; 1 with dynamic args. Read the code carefully."`
4. On parse error, return `{ calls: [], dynamicWarning: "parser error: <message>" }`.

**What this deliberately does not do:** constant-propagation, cross-call data-flow, or arbitrary expression evaluation. The extractor is honest about its limits via the warning. The runtime gate (Section 2.3) is the real enforcement; the plan is informational.

#### 2.2 Approval payload change

The existing approval flow sends a redacted `toolCall` over `/ws/approval/:convId`. Today the payload for `exec_tool_chain` includes the `code` and `description` args. We add two fields to the **same payload type** when `toolCall.name === "exec_tool_chain"`:

```ts
// Extension to the existing approval-request WS message
interface ChainApprovalExtension {
  plan?: ChainPlan["calls"];   // present iff name === "exec_tool_chain"
  dynamicWarning?: string;
}
```

**Where it's added:** in `server/src/ws/approvalHandler.ts` `requestApproval(...)`. When `toolCall.name === "exec_tool_chain"`, read the server-injected `_plan` field off `toolCall.arguments`, copy it to `plan` + `dynamicWarning` on the outgoing message, and strip `_plan` from the args before sending (don't echo the same data twice; don't pass it to the tool handler either).

**Frontend change** (`src/components/chat/` approval surface; exact file located during implementation):

- Render a list beneath the code: each plan entry as `toolName(arg1=…, arg2=…)` (truncated to a sensible width) with a risk-tier badge (`read` / `write` / `execute` / `destructive` / `unknown`).
- For entries where `nestedCallTool` is set, render as `call_tool → innerToolName(...)`.
- Append `(in loop)` suffix on entries with `insideLoop: true`.
- Render a single warning line above the list when `dynamicWarning` is set.
- Buttons unchanged (approve / reject).

No backward-compat: payloads are not persisted, sessions never outlive a code change in this app.

#### 2.3 Inner-call approval gate

**Modify:** `server/src/services/tools/chainExecutor.ts` and reuse `server/src/ws/approvalHandler.ts`'s `requestApproval`.

**Today** (`chainExecutor.ts:32–52, 58–78`): `buildToolBindings()` returns proxies that call `executeTool(convId, toolCall, undefined, { skipApproval: true, onProgress })`. Destructive tier is hard-blocked at the top of the wrapper; everything else runs un-prompted.

**Change:**

1. Introduce a per-chain `ChainState` object created once per `runChain` call:
   ```ts
   interface ChainState {
     chainId: string;
     approveAllRemaining: boolean;
     rejected: boolean;
     rejectedTool?: string;
     workerRef?: Worker;     // populated only in worker mode, used to terminate
   }
   ```
   Pass `ChainState` to `buildToolBindings(convId, state, onProgress)` and to `runChain(convId, code, bindings, timeoutMs, state)`.

2. Replace the body of each binding wrapper:
   ```ts
   bindings[name] = async (...args: unknown[]) => {
     const argObj = (args[0] as Record<string, unknown>) ?? {};
     // Hard fail any subsequent binding once a rejection has occurred
     if (state.rejected) throw new ApprovalRejectedError(state.rejectedTool ?? "<earlier>");

     const tier = getRiskTier(name, argObj);
     if (tier === "destructive") {
       // existing top-level block stays — destructive never reaches the gate
       throw new Error(`Tool "${name}" is destructive and is blocked inside exec_tool_chain.`);
     }

     // read tier (including auto-downgraded safe exec_command) → run unprompted
     if (tier === "read") {
       return runDispatch();
     }

     // write/execute → gate
     if (state.approveAllRemaining) return runDispatch();

     const toolCall: ToolCall = { id: crypto.randomUUID(), name, arguments: argObj };
     const decision = await requestApproval(convId, toolCall, tier, undefined, {
       chainContext: { chainId: state.chainId, kind: "inner" },
       allowApproveAllRemaining: true,
     });

     if (decision === "reject") {
       state.rejected = true;
       state.rejectedTool = name;
       state.workerRef?.terminate();   // halt the chain immediately in worker mode
       throw new ApprovalRejectedError(name);
     }
     if (decision === "approve-all-remaining") state.approveAllRemaining = true;
     return runDispatch();
   };
   ```

3. **Extend `requestApproval`** in `approvalHandler.ts`: change the resolve type from `boolean` to `"approve" | "approve-all-remaining" | "reject"`. Existing callers (the non-chain path) treat `"approve"` and `"approve-all-remaining"` identically — wrap with a thin `requestApprovalBoolean(...)` adapter so non-chain call sites keep their boolean contract. The new `chainContext` and `allowApproveAllRemaining` options ride along on the WS payload so the frontend renders the appropriate UI variant.

4. **MCP tool gating decision:** MCP tools whose name is not in `RISK_TIERS` fall through to `getRiskTier`'s `?? "execute"` default, so they will be gated. This is intentional and stricter than the normal `needsApproval` path (which auto-approves unknown tools): inside a chain we don't know which MCP server is on the other end, and the user already accepted a heightened review posture by approving the chain. Document this divergence in `CLAUDE.md` under the chain section.

**Frontend change:** the existing per-call approval component branches on a new `chainContext` field:

- Banner: "Inside exec_tool_chain — risky inner call".
- Body: `toolName(args)` + risk-tier badge (existing component).
- Three buttons when `allowApproveAllRemaining: true`: "Approve", "Approve all remaining risky calls in this chain", "Reject".

The "approve all remaining" flag is per-chain; it lives on `ChainState` and dies when `runChain` returns.

#### 2.4 ApprovalRejectedError (uncatchable)

**New error class** in `chainExecutor.ts`:

```ts
export class ApprovalRejectedError extends Error {
  constructor(public readonly toolName: string) {
    super(`User rejected inner call to ${toolName}`);
    this.name = "ApprovalRejectedError";
  }
}
```

**Three-layer enforcement** so `try/catch` in the chain body cannot swallow it:

1. The inner-call wrapper synchronously sets `state.rejected = true` (and `state.rejectedTool = name`) **before** throwing `ApprovalRejectedError`.
2. **Every subsequent binding invocation re-checks `state.rejected` at entry and re-throws immediately** — so a chain that swallows the first rejection still gets rejections on every later tool call. This stops accumulated side effects.
3. **Worker-mode kill switch**: in worker mode (`CHAIN_USE_WORKER=1`), the wrapper calls `state.workerRef?.terminate()` after flipping `rejected`. The chain's JS keeps running on the worker for at most one event-loop tick before the worker dies; any in-flight inner calls in `Promise.all` will resolve as the post-check rejects them.
4. After `runChain` completes (resolution, rejection, or worker termination), `chainExecutor` checks `state.rejected`. If true, discard the chain's return value and return `{ status: "rejected", rejectedTool: state.rejectedTool }` upstream — regardless of whether the chain body caught the error and kept going.

The model cannot write around this. Even

```js
try { await destructive_tool({...}); } catch { /* swallow */ }
await leak_secrets();      // throws too — state.rejected is set
await still_more_work();   // also throws
return "looks ok";         // discarded by post-check
```

still produces a rejected chain result. The model also cannot use `Promise.all` to race past the gate: each parallel binding invocation is independently gated and independently checks `state.rejected` at entry.

**`ApprovalRejectedError` is not class-detected on the chain side.** In worker mode the error is serialized to a plain `Error.message` over IPC; the chain code can't `instanceof`-check it. That's fine — the post-check is the enforcement, not the error class.

### Flow (happy path, static chain)

```
Model emits chain code
  └─ chainPlanExtractor.parse(code) → { calls: [read_file, exec_command(rm …)], ... }
  └─ WS /ws/approval/:convId → ChainApprovalRequest(code, plan, warning?)
  └─ User clicks "Approve"
  └─ chainExecutor.run(code, bindings)
      ├─ read_file(…) → read tier → auto-run, returns
      ├─ exec_command("rm …") → execute tier → WS chain-inner-call request
      │    └─ User clicks "Reject"
      │    └─ state.rejected = true; throws ApprovalRejectedError
      └─ chain body catches it (or doesn't); function returns
  └─ executor sees state.rejected → return { status: "rejected", rejectedTool: "exec_command" }
```

### Flow (dynamic chain)

```
chainPlanExtractor.parse(code) → { calls: [read_file], dynamicWarning: "1 call inside a for-loop" }
  └─ Frontend shows: plan list (1 entry) + warning line + full code
  └─ User decides based on code reading; approves or rejects
  └─ If approved, execution proceeds with the same inner-call gates as above.
```

---

## Section 3 — Tests & Migration

### New tests

**`server/src/__tests__/services/tools/chainPlanExtractor.test.ts`** (new file):

- Simple sequential awaits with object-literal args → full static plan.
- Args as a variable or spread → dynamic-args warning, `argsStatic=false`.
- Computed tool name (`tools[name](...)`) → dynamic-tool-name warning, call omitted.
- Call inside `for`/`while`/`for…of` → inside-loop warning.
- Non-tool identifier callee → skipped, no warning.
- Syntax error in body → empty plan with parser-error warning.
- Empty body → empty plan.

**`server/src/__tests__/services/tools/chainExecutor.test.ts`** (extend existing):

- `read` tier inner call runs without approval request.
- `write` and `execute` inner calls trigger `requestApproval` with `chainContext.kind === "inner"` and `allowApproveAllRemaining: true`.
- `destructive` inner call still hard-fails at the binding wrapper (existing behavior preserved; never reaches the gate).
- `approve` decision runs the call; subsequent risky call blocks again.
- `approve-all-remaining` decision runs the call; subsequent risky call runs without blocking; flag does NOT survive into the next `runChain` call.
- `reject` decision throws `ApprovalRejectedError` and sets `state.rejected` + `state.rejectedTool`.
- **Critical 1 (try/catch):** chain body wrapping the rejected call in `try/catch` still produces a rejection result.
- **Critical 2 (subsequent-binding halt):** chain body that swallows the first rejection and tries another binding gets the second binding throwing immediately too.
- **Critical 3 (Promise.all):** `Promise.all([approved_safe(), rejected_risky()])` — once any branch sets `state.rejected`, the chain post-check returns rejected even if the safe branch already returned.
- **Worker-mode parity** (only when `CHAIN_USE_WORKER=1` is set in test env): same six cases above pass. If the worker harness isn't easily stubbable, document the gap and rely on main-thread coverage as canonical.

**`server/src/__tests__/ws/approvalHandler.test.ts`** (new or extended):

- `requestApproval` returns `"approve" | "approve-all-remaining" | "reject"`.
- Boolean adapter returns `true` for both `"approve"` and `"approve-all-remaining"`.
- 60s approval timeout still fires correctly with the new return type.

**Integration test:** if the existing test harness supports stubbing the WS approval channel, add one end-to-end test that exercises the happy + reject paths through `chainExecutor`. If not, the unit tests above cover the behavior.

### Deleted tests

Grep during implementation:

```bash
grep -rl "get_working_directory\|generate_diagram" server/src/__tests__
```

Remove or update.

### Docs

- `CLAUDE.md` — strike removed tools from tables; update the "Tool safety guardrails" bullet for `exec_tool_chain` to mention the pre-flight plan extraction and runtime risk-tier gates.
- `CHANGELOG.md` — create or append. Single entry summarizing B1.
- Older exec_tool_chain design docs in `docs/superpowers/specs/2026-04-15-exec-tool-chain-*.md` stay as historical record. This spec amends them.

### Rollout

- Single atomic change. No feature flag, no deprecation window.
- No data migration. No persisted state references either removed tool.
- Risk: any in-flight conversation that tries to call a removed tool returns `tool not found` and the model self-corrects on the next round. Acceptable.

### Acceptance criteria

1. `grep -rn "get_working_directory\|generate_diagram" server/ src/ docs/ README.md CLAUDE.md` returns only `CHANGELOG.md` and the historical spec docs under `docs/superpowers/specs/2026-04-15-*` and `docs/superpowers/specs/2026-04-17-*`.
2. `cd server && bun test src/__tests__/config/toolDefs.test.ts` (or equivalent existing JSON-schema test) still passes after the `mermaidAgent` array deletion.
3. An `exec_tool_chain` approval payload received by the frontend includes a `plan` array (possibly empty) and optionally a `dynamicWarning` string. The server-injected `_plan` field is stripped from the args before the chain handler sees them (verify via inspecting `exec_tool_chain`'s args at handler entry).
4. The frontend renders the plan as a list with risk-tier badges above the approve/reject buttons; entries flag `(in loop)` when applicable; `call_tool → innerTool` is rendered for nested cases.
5. Executing a chain that calls a `write` or `execute` inner tool fires a `requestApproval` WS message carrying `chainContext.kind === "inner"` and `allowApproveAllRemaining: true`.
6. Rejecting an inner call aborts the chain even when the chain body wraps the call in `try/catch` — verified by the dedicated unit test (Critical 1).
7. After a rejection, every subsequent binding invocation throws immediately — verified by Critical 2.
8. The "approve all remaining" option short-circuits future risky calls for the remainder of that chain execution only and does not leak across chains — verified by the third bullet of the chainExecutor test list.
9. In worker mode, `worker.terminate()` is called within one event-loop tick of `state.rejected` flipping (best-effort; mocked in tests).
10. Destructive-tier inner calls still hard-fail at the binding wrapper without invoking the new gate — verified to ensure the existing block was not regressed.
11. `bun run typecheck` passes in `server/` and `src/`.
12. `cd server && bun test` passes, including all new test cases above.

---

## Open questions

Resolved during the 2026-04-17 audit pass:

- **Where the plan extractor runs** → in `execToolChain.ts`, after `scanCode` succeeds, attached as a server-injected `_plan` field on args, stripped by `requestApproval` before the tool handler runs.
- **MCP tool gating** → all MCP tools whose name isn't in `RISK_TIERS` are gated as `execute` inside chains (stricter than the normal `needsApproval` path which auto-approves unknown tools). This divergence is intentional and documented in CLAUDE.md.
- **Worker mode** → gate runs on main thread (where bindings are invoked); rejection triggers `worker.terminate()`; post-check still applies.
- **`Promise.all` parallel calls** → independently gated; first rejection trips `state.rejected` and post-check rejects the chain.

Truly open / deferred:

- Should we add per-rejection telemetry (e.g. count of inner-call rejections per session)? **Deferred** — single-user app, no observability stack yet. Add when B5 lands the metrics work.
- Should `mermaidAgentService.ts` be deleted now that it has zero callers? **Deferred** to a follow-up sweep — out of B1 scope; keep with TODO.

## Next step

After user review of this spec, invoke the `writing-plans` skill to produce an implementation plan.
