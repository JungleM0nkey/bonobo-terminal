# `@bonobo/shared-schemas` Expansion Roadmap

**Status**: draft, 2026-04-26
**Owner**: TBD
**Scope**: Selectively grow `shared/` to cover the wire contracts that currently drift, without diluting the existing trust-boundary discipline.

---

## 1. Where we are today

### Existing central type store: `shared/` (`@bonobo/shared-schemas`)

- `shared/index.ts` re-exports four schema modules:
  - `src/modelPortal.ts` (385 LOC) — egress: `/api/models/*` → frontend
  - `src/hfIngress.ts` (130 LOC) — ingress: HF Hub → server
  - `src/knowledgeMap.ts` (145 LOC) — `/api/system/knowledge-map` + SSE
  - `src/llama.ts` (104 LOC) — llama-server adopt/probe shapes
- ~25 consumer files across both workspaces (server routes, services, frontend stores, hooks, components).
- Validation helpers in place:
  - **Backend egress**: `server/src/lib/jsonValidated.ts → jsonValidated()` — drift logs `{event:"schema-drift",direction:"egress"}`, throws `HttpError(500)`.
  - **Backend ingress**: `.parse()` against `hfIngress` schemas in `server/src/services/modelPortal/hf/{search,repo}.ts`.
  - **Frontend**: `withHint()` in `src/services/modelPortalApi.ts` + generic `fetchJsonValidated()` at `src/services/api.ts:73` + `<ShapeDriftBanner>` UI surface.
- Round-trip tests: `shared/src/__tests__/schemas.test.ts` parses live HF fixtures, confirms egress accepts/rejects the right shapes.

### Workspace-local type stashes

| Path | LOC | Contents |
|---|---|---|
| `server/src/types/` | 256 | `index.ts`, `modelPortal.ts`, `toolDisplay.ts` — backend-only domain types |
| `src/types/` | ~470 | `chat.ts`, `api.ts`, `tools.ts`, `downloads.ts`, `terminal.ts` + 4 ambient `.d.ts` shims |

### The known gap (already documented in CLAUDE.md and `shared/README.md`)

> "Other routes still use unchecked `fetchJson<T>` (`src/services/api.ts:56`) — deferred."

`fetchJson<T>()` does an unchecked `as Promise<T>` cast — every non-portal API route is unvalidated on the frontend.

---

## 2. Findings recap (from research turn)

1. **Don't build a megabarrel "central type store".** That dilutes the ingress/egress trust-boundary discipline that makes `shared/` valuable today (Zod parse + drift log + UI banner).
2. **Extend the existing pattern selectively** to cover wire contracts that don't have schemas yet.
3. **Two highest-drift-risk gaps**:
   - **SSE event union** — chat events (`tools | content | content_rollback | thinking | tool_calls | tool_call_delta | tool_result | tool_executing | usage | fallback | rate_limit | auth_error | error | [DONE]`) are re-typed independently in `server/src/services/chat/roundExecutor.ts` and `src/services/chatService.ts` / `src/stores/conversationStore.ts`.
   - **WS approval payload** — `requestApproval()` in `server/src/ws/approvalHandler.ts:139` builds the payload object literally; `src/hooks/useToolApproval.ts` re-types it on the receiving side.
4. **Workspace-local types stay local.** `server/src/types/`, `src/types/*.d.ts` ambient shims, store-internal shapes — these are healthy stashes, not symptoms of disorganization.

---

## 3. Decision criteria (for future schema promotion)

| Promote to `shared/` | Keep workspace-local |
|---|---|
| Crosses the network (REST body, SSE event, WS frame) | Internal to one workspace |
| Both workspaces consume it | Single consumer |
| Has drifted before, or is likely to (versioned protocol, optional fields) | Stable, leaf-of-tree |
| Already cast with `as T` on receive | Constructed and consumed in one file |
| Third-party shape (HF, LLM API) — needs ingress wall | Pure domain logic |

If a candidate doesn't tick at least the first criterion, leave it where it is.

---

## 4. Phased plan

### Phase A — SSE event union (HIGH impact, MEDIUM effort)

**Why first**: 14 event types, two independent re-typings, and the contract changes whenever we add a streaming feature (`tool_call_delta` was the most recent). Drift risk is highest.

**Tasks**

1. Create `shared/src/chatStream.ts`:
   - `ChatSseEventSchema` as a Zod discriminated union on `event` (or `type`, whichever the wire uses) covering all 14 events.
   - Keep payload shapes loose where they're already loose (e.g. `usage`'s provider-specific fields go through `.passthrough()`).
   - Export `z.infer` aliases per variant: `ToolsEvent`, `ContentEvent`, `ToolCallDeltaEvent`, etc.
2. Migrate `server/src/services/chat/roundExecutor.ts` to import the inferred types instead of declaring them inline.
3. Migrate `src/services/chatService.ts` + `src/stores/conversationStore.ts` to consume the union; fold any divergent local fields into the schema first if they're real, drop them if they're stale.
4. Add a parser at the SSE boundary in `chatService.ts` — `safeParse` per event, log+drop unknown events with the existing `event:"schema-drift"` shape so log filters keep working.
5. Add a round-trip test in `shared/src/__tests__/` with a fixture per event (capture from a live session).

**Acceptance**

- One source of truth for all 14 event types.
- Adding a new event requires editing `shared/src/chatStream.ts`; both workspaces fail to compile until they handle it.
- Frontend logs a drift warning instead of silently swallowing an unknown event.

**Risk**

- `tool_call_delta` carries authored content streamed as it's generated — schema must allow partial / out-of-order chunks.
- Don't over-tighten: SSE is forward-compat by design, allow `.passthrough()` on payload bodies for now.

### Phase B — WS approval payload (HIGH impact, LOW effort)

**Why second**: small surface (~5 message types: `tool:request`, `tool:response`, plus chain-related `plan`/`displayName` extras), but a security-relevant boundary.

**Tasks**

1. Create `shared/src/wsApproval.ts`:
   - `ApprovalRequestSchema` — what the server emits at `approvalHandler.ts:170` (`type: "tool:request"`, `toolCall`, optional `displayName`, `approvalIndex`/`approvalTotal`, `plan`, `_dynamicWarning`).
   - `ApprovalResponseSchema` — what the frontend sends back (`type: "tool:response"`, `id`, `decision`, optional `approveAllRemaining`).
   - `RiskTierSchema` — currently re-typed in both workspaces; align with `tools/commandRisk.ts`.
2. Replace the inline `JSON.stringify({ type: "tool:request", … })` in `approvalHandler.ts` with a typed builder that round-trips through `ApprovalRequestSchema.parse`.
3. Validate inbound in `useToolApproval.ts` at the WS message boundary; reject unknown shapes loudly (this is a security-adjacent path).

**Acceptance**

- `requestApproval()` payload is constructed by a typed function, not a string-literal object.
- Frontend rejects malformed approval requests instead of rendering them.
- Risk tier strings match the source enum in `commandRisk.ts`.

### Phase C — Migrate `fetchJson<T>` consumers (MEDIUM impact, HIGH effort)

**Why last**: large surface (~20 routes), slow grind, but each migration is independent and low-risk. This is the work CLAUDE.md already labelled "deferred".

**Approach**

- One PR per route group (chat, knowledge, toolbox, projects, screenshots, …).
- For each route:
  1. Define egress schema in `shared/src/<bucket>.ts` (or extend an existing file).
  2. Add `jsonValidated(c, schema, body)` on the server side.
  3. Replace `fetchJson<T>(...)` with `fetchJsonValidated(url, Schema)` on the frontend.
  4. Lift the route's body-shape test to `shared/src/__tests__/`.
- Stop point: `as T` casts in `src/services/api.ts` should be down to zero (or only justified ones for genuinely opaque payloads — explain inline).

**Sequencing within Phase C** (drive by drift cost, not file size):

1. `/api/conversations` — already drifts when message format changes
2. `/api/toolbox` — touched whenever the tool catalog shifts
3. `/api/knowledge` — RAG ingestion shapes change with schema work
4. `/api/projects` — script-runner output is currently typed loose
5. `/api/system` (memory-graph already done; do `tracked-tasks`, `env`, `health`)
6. Everything else (screenshots, benchmarks, ssh) as time allows

### Phase D — Lint + drift assertions (LOW impact, LOW effort, SHOULD ship with Phase A)

- Extend `server/src/__tests__/lint/frontendAuthHygiene.test.ts` (or sibling) with a "no `fetchJson<T>` in new code" rule, gated by allowlist for the routes not yet migrated. Shrink the allowlist as Phase C progresses.
- Add a CI check that `shared/src/__tests__/schemas.test.ts` covers every exported schema.

---

## 5. Explicit non-goals

- **No moving `server/src/types/` or `src/types/` into `shared/`.** They're correctly scoped.
- **No promoting Zustand store shapes, Dexie row shapes, or component prop types.** Local concerns.
- **No new validation library.** Zod stays.
- **No retroactive schema for ambient `.d.ts` shims** (`three`, `d3-force-3d`, `bonoboUi`). These are library-shape declarations, not wire contracts.

---

## 6. Effort estimate (rough)

| Phase | Effort | Risk |
|---|---|---|
| A — SSE event union | 1 focused day | Medium (forward-compat traps) |
| B — WS approval | 0.5 day | Low |
| C — `fetchJson<T>` migration | 6–10 PRs over 2–3 weeks | Low per PR |
| D — Lint + drift assertions | 0.5 day, ships with A | Low |

---

## 7. Open questions

1. **Naming**: should we rename `@bonobo/shared-schemas` → `@bonobo/shared` once it covers more than HF-portal schemas? (Bare `shared/` is fine; the npm name is the question.)
2. **SSE schema strictness**: full discriminated-union vs `.passthrough()` per variant. Recommend the latter for forward-compat with provider-specific `usage` fields.
3. **WS approval risk-tier source of truth**: re-export from `tools/commandRisk.ts` or define in `shared/`? Recommend `shared/` (frontend can't import server code), and have `commandRisk.ts` import the shared enum.
4. **Phase C ordering**: drive by drift cost (current proposal) or by route ownership (one team, one batch)? Defer to whoever picks up Phase C.

---

## 8. References

- `shared/README.md` — design principle, schema-add recipe
- `server/src/lib/jsonValidated.ts` — backend egress helper
- `src/services/api.ts:50–80` — frontend `fetchJson` + `fetchJsonValidated`
- `src/services/modelPortalApi.ts` — `withHint` reference implementation
- `server/src/services/chat/roundExecutor.ts` — current SSE emission site
- `src/services/chatService.ts`, `src/stores/conversationStore.ts` — current SSE consumption sites
- `server/src/ws/approvalHandler.ts:139–195` — current approval payload construction
- `src/hooks/useToolApproval.ts` — current approval consumption
- CLAUDE.md → "Shape validation (modelPortal-only today)" section
