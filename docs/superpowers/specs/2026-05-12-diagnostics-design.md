# Diagnostics & Observability Subsystem — Design

**Date:** 2026-05-12
**Status:** Spec — awaiting implementation plan
**Author:** brainstormed with Claude (`superpowers:brainstorming`)
**Target release:** OSS launch of bonobo-terminal

---

## 1. Problem

bonobo-terminal has fragmented telemetry today, none of which survives a process restart, and frontend events never reach the backend at all.

| Layer | What exists | What's missing |
|---|---|---|
| Backend logs | `createLogger(tag)` → stdout, used by ~159 files | Persistence, query, structure |
| Per-conversation telemetry | `services/telemetryCollector.ts` — RAM ring buffer of chat rounds + tool calls | Survives restart, scope beyond a single conversation |
| Debug dump | `POST /api/chat/:convId/debug-dump` → JSON file in `server/dumps/` | Manual, per-conversation only |
| LLM crash log | Last 10 `llama-server` crashes in `llamaManager` RAM | Every other subsystem (PTY, downloads, MCP, install-pipeline…) |
| Frontend errors | `<ErrorBoundary>` wraps the React tree; 44 files use `console.*` | Anything reaches the backend (`window.onerror`, `unhandledrejection`, fetch failures, WS drops are invisible outside the browser console) |
| Global crash safety net | `server/src/index.ts` registers `SIGTERM`/`SIGINT` only | `process.on("uncaughtException")` / `unhandledRejection` — a single uncaught throw can crash the backend silently |
| Cross-stream correlation | Each domain has its own SSE/WS channel | Nothing joins them — *"what was happening across the app at 11:47?"* is unanswerable today |

This spec proposes a **single durable event log** (SQLite-backed, in-process, OpenTelemetry-compatible) that captures structured domain events from both backend and frontend, surfaces them in an in-app Diagnostics tab, and is queryable by the chat agent itself via a new tool.

The system is designed for the upcoming **OSS launch on GitHub**, so privacy posture, license cleanliness, and contributor-friendly defaults are first-order constraints — not afterthoughts.

## 2. Goals & non-goals

### Goals (v1)

- **Persistent**: events survive backend restart. SQLite, retained 7 days by default.
- **Cross-stack**: backend and frontend emit through one envelope, correlated by W3C-shaped `traceId`.
- **Structured, not ambient**: a curated set of domain events at boundaries — not every log line.
- **Redacted at ingest**: secrets are stripped *before* the row is written. The on-disk DB is safe to share.
- **In-app first**: a Diagnostics tab in the existing Settings shell. No external UI required.
- **Optionally exportable**: a switchable OTLP exporter forwards to a user-installed HyperDX/OpenObserve/Bugsink if they want the rich third-party UI. Disabled by default; no embedded endpoint.
- **LLM-consumable**: a `query_diagnostics` tool lets the chat agent inspect recent events for self-debugging.
- **Contributor-friendly bug reports**: a one-click bundle produces a redacted JSON file suitable for attaching to GitHub issues.

### Non-goals (v1)

- Ambient request-body / SSE-frame / Dexie-write capture (deferred behind `diagnosticsLevel: debug`).
- Session replay / DOM playback (OpenReplay territory; out of scope).
- Multi-tenant or hosted deployment.
- Cross-process or cross-machine event sharing (Redis-style daemons are explicitly rejected for single-user scale).
- React render profiling.
- Anonymous telemetry to maintainer. **The system never phones home.** This is non-negotiable.

## 3. Architecture overview

```
┌─────────── frontend (React + Vite) ───────────┐
│  window.onerror / unhandledrejection ─┐       │
│  ErrorBoundary onCatch ───────────────┤       │
│  apiFetch / apiWs wrappers ───────────┤       │
│  Manual emit() calls ─────────────────┤       │
│                                       │       │
│  services/diagnostics/emitter.ts      │       │
│   (thin custom — NO @opentelemetry/sdk-trace-web)
│   - generateTraceId() → 32-char hex   │       │
│   - batch (1 s / 100 events)          │       │
│   - sendBeacon fallback on pagehide ──┘       │
└───────────────────────┬───────────────────────┘
                        │ POST /api/diagnostics/v1/ingest
                        │ Bearer auth · batched · max 256 KB
                        ▼
┌────────────────────── backend (Bun + Hono) ─────────────────────┐
│ routes/system/diagnostics.ts                                    │
│   POST /v1/ingest       (frontend batches)                      │
│   GET  /v1/events       (paginated history)                     │
│   GET  /v1/stream       (SSE live tail)                         │
│   GET  /v1/fingerprints (error rollups)                         │
│   GET  /v1/in-flight    (current running ops)                   │
│   GET  /v1/config       (level, OTLP flag, retention)           │
│   PUT  /v1/config       (Settings UI)                           │
│   POST /v1/bundle       (bug-report ZIP/JSON)                   │
│   POST /v1/purge        (manual retention sweep)                │
│                                                                 │
│ services/diagnostics/                                           │
│   emitter.ts ─ single entry point: emit(event)                  │
│      ↓                                                          │
│   redactor.ts ─ reads server/data/diagnostics-redaction.json    │
│      ↓                                                          │
│   state/ ──── in-RAM caches (see §6)                            │
│      ↓                                                          │
│   exporters/                                                    │
│     sqlite.ts ─ always-on (source of truth)                     │
│     otlp.ts   ─ optional; reads otlp_exporter_url from config   │
│   tracer.ts ── OTel SDK bootstrap (server only)                 │
│   instrumentation/ ─ Hono middleware + per-subsystem hooks      │
│                                                                 │
│ SQLite: server/data/diagnostics.db (WAL mode, single writer)    │
└──────────────────────────────┬──────────────────────────────────┘
                               │  (only if user configures URL)
                               ▼
                  ┌──────────────────────────────┐
                  │ User-installed third party:  │
                  │  HyperDX (MIT)               │
                  │  OpenObserve (AGPL-3.0)      │
                  │  Bugsink (MIT)               │
                  │  — we do NOT bundle these    │
                  └──────────────────────────────┘
```

### Key invariants

- **One entry point**: every event goes through `emit(event)`. No backdoor writes.
- **Redaction before persistence**: redaction runs before SQLite *and* before the OTLP exporter. Same shape on both paths.
- **OTLP is best-effort**: `await`-less; if exporter is offline, events still land in SQLite. Failed batches are persisted to `pending_export` and retried on a sweep.
- **Frontend never talks to the third-party UI directly**: it ships only to our backend. Keeps redaction central, avoids CORS/SSO complexity, and means the frontend bundle never bloats with `@opentelemetry/sdk-trace-web` (~70 KB) — replaced with ~150 LOC of custom emitter.
- **W3C-shaped trace IDs**: frontend mints 32-char hex IDs that the backend uses as the OTel parent span context when forwarding to OTLP. Cross-stack correlation works without the heavy SDK on the browser.
- **No mothership**: no embedded default OTLP endpoint, no anonymous-usage beacons. Stranger's machine = stranger's machine.

## 4. Event taxonomy (v1)

Every event shares an envelope. `kind` is the discriminator; `attrs` is kind-specific.

```ts
interface DiagnosticEvent {
  id:              string;         // ULID
  ts:              number;         // epoch ms
  kind:            string;         // dotted name; see table
  level:           "debug" | "info" | "warn" | "error";
  source:          "backend" | "frontend";
  traceId?:        string;         // W3C-shaped 32-char hex
  spanId?:         string;
  parentSpanId?:   string;
  conversationId?: string;
  durationMs?:     number;
  attrs:           Record<string, unknown>;   // redacted
  schemaVersion:   1;
}
```

### Kinds shipped in v1

| Kind                        | Source   | Level         | Key attrs                                                  |
|---|---|---|---|
| `app.startup`               | backend  | info          | bunVersion, repoSha, presetActive                          |
| `app.shutdown`              | backend  | info          | reason, uptimeMs                                           |
| `request.http`              | backend  | info/warn/err | method, path, status, durMs                                |
| `chat.round`                | backend  | info          | conversationId, round#, ttftMs, promptTok, complTok, finishReason |
| `chat.max-rounds-hit`       | backend  | warn          | conversationId, rounds, pendingToolCalls                   |
| `chat.stuck-detected`       | backend  | warn          | conversationId, signal                                     |
| `tool.call`                 | backend  | info/warn/err | name, riskTier, approved, durMs, resultStatus, errorPreview |
| `llama.spawn`               | backend  | info          | preset, port, pid                                          |
| `llama.crash`               | backend  | error         | preset, exitCode, signal, uptimeMs                         |
| `llama.adopt`               | backend  | info          | pid, port                                                  |
| `download.state`            | backend  | info/warn/err | groupId, state, bytes, errorMessage                        |
| `install-run.phase`         | backend  | info/warn/err | runId, phase, status                                       |
| `mcp.connect`               | backend  | info          | server, transport                                          |
| `mcp.disconnect`            | backend  | info/warn     | server, transport, durationConnectedMs                     |
| `pty.spawn`                 | backend  | info          | convId, shell                                              |
| `pty.exit`                  | backend  | info          | convId, exitCode                                           |
| `sse.error`                 | backend  | warn          | route, reason                                              |
| `ws.drop`                   | backend  | warn          | route, code, reason                                        |
| `process.uncaught`          | backend  | error         | type ("exception"\|"rejection"), errorMessage, stack       |
| `frontend.error-boundary`   | frontend | error         | component, errorMessage, stack                             |
| `frontend.uncaught`         | frontend | error         | type, errorMessage, stack, url                             |
| `frontend.api-error`        | frontend | warn          | url, method, status, durMs                                 |
| `frontend.ws-drop`          | frontend | warn          | url, code, durConnectedMs                                  |
| `frontend.user-action`      | frontend | info          | kind ("chat-send"\|"tool-approve"\|"tool-deny"\|"download-start"\|…) |

New kinds are added by registering them in a single `kinds.ts` registry — schema doesn't change.

## 5. SQLite schema

```sql
CREATE TABLE events (
  id              TEXT PRIMARY KEY,        -- ULID
  ts              INTEGER NOT NULL,
  kind            TEXT NOT NULL,
  level           TEXT NOT NULL,
  source          TEXT NOT NULL,
  trace_id        TEXT,
  span_id         TEXT,
  parent_span_id  TEXT,
  conversation_id TEXT,
  duration_ms     INTEGER,
  attrs_json      TEXT NOT NULL,           -- redacted JSON blob
  repeat_count    INTEGER NOT NULL DEFAULT 1,
  last_ts         INTEGER,                 -- when coalesced, last occurrence
  fingerprint     TEXT,                    -- FK to event_fingerprints
  schema_version  INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_events_ts       ON events(ts DESC);
CREATE INDEX idx_events_kind_ts  ON events(kind, ts DESC);
CREATE INDEX idx_events_level_ts ON events(level, ts DESC) WHERE level IN ('warn','error');
CREATE INDEX idx_events_conv     ON events(conversation_id, ts DESC) WHERE conversation_id IS NOT NULL;
CREATE INDEX idx_events_trace    ON events(trace_id) WHERE trace_id IS NOT NULL;
CREATE INDEX idx_events_fp       ON events(fingerprint) WHERE fingerprint IS NOT NULL;

CREATE TABLE event_fingerprints (
  fingerprint     TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  first_seen_ts   INTEGER NOT NULL,
  last_seen_ts    INTEGER NOT NULL,
  count           INTEGER NOT NULL,
  sample_event_id TEXT NOT NULL,
  level           TEXT NOT NULL
);
CREATE INDEX idx_fp_last_seen ON event_fingerprints(last_seen_ts DESC);

CREATE TABLE pending_export (   -- OTLP retry queue; populated only when exporter enabled
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    TEXT NOT NULL,
  payload     TEXT NOT NULL,    -- OTLP-shaped span JSON
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_try_ts INTEGER NOT NULL,
  last_error  TEXT
);
CREATE INDEX idx_pending_next ON pending_export(next_try_ts);

CREATE TABLE diagnostics_config (
  id                     INTEGER PRIMARY KEY CHECK (id = 1),
  diagnostics_level      TEXT NOT NULL DEFAULT 'info',    -- off|errors|info|debug
  retention_days         INTEGER NOT NULL DEFAULT 7,
  retention_max_rows     INTEGER NOT NULL DEFAULT 100000, -- ~20 MB
  otlp_exporter_enabled  INTEGER NOT NULL DEFAULT 0,
  otlp_exporter_url      TEXT,                            -- NULL = unset
  updated_at             INTEGER NOT NULL
);
```

### Retention sweep

A background interval (every 5 min) runs:

```sql
DELETE FROM events
  WHERE ts < ?now - retention_days * 86400000;
DELETE FROM events WHERE id IN (
  SELECT id FROM events
   ORDER BY ts ASC
   LIMIT max(0, (SELECT COUNT(*) FROM events) - retention_max_rows)
);
```

WAL mode + `pragma synchronous=NORMAL` so writes don't block UI reads.

### Schema evolution policy

`schema_version` is contractual once OSS launches:

- Patch versions may add columns with `DEFAULT` values.
- Minor versions may add new event kinds (no schema change).
- Major versions may rename or remove fields, with a published migration guide.

`docs/reference/diagnostics-schema.md` is the source of truth.

## 6. In-RAM state (`services/diagnostics/state/`)

One new dependency: **`mnemonist`** (MIT, ~30 KB, 2.4k★, last release Apr 2026) for `CircularBuffer`. Everything else is `Map`.

| Module | Backing | Role |
|---|---|---|
| `liveTailRing.ts` | `CircularBuffer<Event>(1000)` | SSE backfill, Diagnostics tab initial paint, `query_diagnostics` for `since < 60s` |
| `dedupWindow.ts` | `Map<fingerprint, {firstTs,lastTs,count}>` swept every 1 s | Collapse identical events in crash storms into one row with `repeat_count` |
| `fingerprintIndex.ts` | `Map<fingerprint, …>` flushed to SQLite every 30 s | Sentry-style error grouping — *"this error has happened 47 times in 2 days"* |
| `inFlightRegistry.ts` | `Map<callId, {tool, startedAt, convId}>` | UI strip: *"tool X running 12 s"*; deleted on result |
| `toolStatsWindow.ts` | `Map<toolName, CircularBuffer<durMs>(100)>` | p95 / avg per tool, computed lazily (5 μs for n=100) |
| `rateLimiter.ts` | `Map<sourceId, {tokens,refilledAt}>` token bucket | Hard cap: max N events/s per source; prevents runaway loops from OOM-ing the ring |
| `state/index.ts` | — | Owns every `setInterval` and exposes `shutdown()` for SIGTERM |

**Explicitly avoided**: external KV daemons (Redis/Valkey/KeyDB/Dragonfly), `lru-cache`, `keyv`, `node-cache`, `level`, `better-sqlite3`. Justification: single-user single-process scale doesn't warrant any of them; SigNoz / OpenObserve / HyperDX / Pino-Hono stacks all converge on the same pattern (columnar persistence + in-process `Map`s for hot state). See research log in this commit.

## 7. Redaction policy (public API)

`server/data/diagnostics-redaction.json` ships with sensible defaults; users can extend without recompiling.

```json
{
  "stripKeys": ["password", "token", "apiKey", "authorization", "secret", "cookie"],
  "stripPatterns": [
    "Authorization:\\s*Bearer\\s+\\S+",
    "sk-[A-Za-z0-9]{20,}",
    "ghp_[A-Za-z0-9]{36}",
    "hf_[A-Za-z0-9]{30,}"
  ],
  "stripPathFragments": ["/.env", "/.auth-token", "/.ssh/id_"],
  "truncate": { "stringMax": 2000, "stackFramesMax": 50 }
}
```

The redactor reuses helpers from `services/debugDumpService.ts` (`sanitizeMessagesForDump`, `stripBase64Images`). Documented in `docs/reference/diagnostics.md`.

## 8. Frontend integration

```
src/services/diagnostics/
├── emitter.ts          — generateTraceId(), emit(kind, attrs, level?), batching loop
├── transport.ts        — POST /ingest via apiFetch; sendBeacon fallback on pagehide
├── handlers.ts         — installs window.onerror / unhandledrejection / wraps console.error
└── apiErrorBridge.ts   — wraps apiFetch + apiWs to emit frontend.api-error / frontend.ws-drop
```

**Batching**: 1-second flush interval or 100-event high-water mark. On `pagehide`/`visibilitychange=hidden`, flush via `navigator.sendBeacon` so events from the last gesture aren't lost.

**Bundle weight**: ~3 KB min+gz. No new heavy deps.

**`<ErrorBoundary>` integration**: the existing `@bonobo/ui` boundary takes an optional `onCatch` prop; we wire it to `emit("frontend.error-boundary", …)`.

**Respect `diagnosticsLevel`**: on app boot, `GET /api/diagnostics/v1/config` returns the level. If `off`, `emit()` is a no-op. If `errors`, only `error`-level events emit.

## 9. Backend integration

```
server/src/services/diagnostics/
├── index.ts                — public barrel: emit(), query(), liveTail()
├── emitter.ts              — single entry: redactor → store → state → exporter
├── redactor.ts             — loads diagnostics-redaction.json
├── store.ts                — bun:sqlite write + retention sweep
├── tracer.ts               — OTel SDK bootstrap (no-op when otlp disabled)
├── exporters/
│   ├── sqlite.ts
│   └── otlp.ts             — async fire-and-forget; persists failures to pending_export
├── state/                  — see §6
├── instrumentation/
│   ├── honoMiddleware.ts   — request.http; threads AsyncLocalStorage trace context
│   ├── chatHooks.ts        — bridges telemetryCollector → emit() (chat.round, tool.call, …)
│   ├── llamaHooks.ts       — emits llama.spawn/crash/adopt
│   ├── downloadHooks.ts    — subscribes to downloadCoordinator EventEmitter
│   ├── installRunHooks.ts  — emits install-run.phase
│   ├── mcpHooks.ts         — emits mcp.connect/disconnect
│   ├── ptyHooks.ts         — emits pty.spawn/exit
│   └── processHooks.ts     — registers uncaughtException + unhandledRejection in bootstrap/app.ts
└── bundle.ts               — bug-report assembler; reuses debugDumpService helpers
```

### Routes

`server/src/routes/system/diagnostics.ts`, mounted at `/api/diagnostics/v1/*`. All behind existing Bearer auth.

| Route | Purpose |
|---|---|
| `POST /ingest` | Frontend event batch (max 100 events, max 256 KB) |
| `GET /events` | Paginated query — `since`, `until`, `kinds[]`, `level`, `conversationId`, `traceId`, `q`, `limit≤500` |
| `GET /stream` | SSE live tail — backfills from ring on connect, then live emits |
| `GET /fingerprints` | List rolled-up error groups |
| `GET /in-flight` | Current in-flight operations |
| `GET /config` | Returns level, OTLP enabled flag (no URL — secret), retention |
| `PUT /config` | Updates config |
| `POST /bundle` | Generates redacted bug-report JSON, registers in Downloads |
| `POST /purge` | Manual sweep; `purgeAll=true` is destructive, asks WS approval |

### Integration with existing pieces

| Existing | Action |
|---|---|
| `services/telemetryCollector.ts` | **Keep**. Add hooks in `recordToolCall`, `endRound`, `recordMaxRoundsHit`, `recordFinishRate` that call `emit()`. Collector stays as the per-conversation working buffer; diagnostics becomes the durable cross-conversation log. |
| `services/debugDumpService.ts` | **Keep**. Bug-report bundle reuses its sanitizers + writes alongside in `server/dumps/`. |
| `utils/logger.ts` | Add `log.event(kind, attrs)` convenience. Logger and diagnostics stay separate concerns: stdout for tail debugging, diagnostics for the persistent timeline. |
| `services/llama/process/llamaManager.ts` | The 10-crash ring stays for `GET /api/llama/status`; `llamaHooks.ts` mirrors crashes to diagnostics for the longer history. |
| `services/downloadCoordinator/coordinator.ts` | Already an EventEmitter — `downloadHooks.ts` subscribes; no changes to coordinator. |
| `bootstrap/app.ts` | Add `process.on("uncaughtException")` + `process.on("unhandledRejection")` — currently missing entirely. |

## 10. `query_diagnostics` LLM tool

Registered under the **meta** group, always-on, risk tier `read`.

```json
{
  "name": "query_diagnostics",
  "title": "Query app diagnostics",
  "category": "meta",
  "riskTier": "read",
  "inputSchema": {
    "since":          { "type": "string", "format": "duration", "description": "e.g. '5m', '1h', '24h'. Default '15m'." },
    "kinds":          { "type": "array",  "items": { "type": "string" } },
    "level":          { "type": "string", "enum": ["debug","info","warn","error"] },
    "conversationId": { "type": "string" },
    "traceId":        { "type": "string" },
    "q":              { "type": "string", "description": "Substring match on attrs.errorMessage / attrs.stack." },
    "limit":          { "type": "integer", "default": 50, "maximum": 200 }
  }
}
```

Returns events **post-redaction** (same path as the UI) — the LLM never sees raw secrets even if redaction was hypothetically disabled.

System-prompt blurb (one sentence, appended only when `diagnosticsLevel != "off"`):

> *"You can call `query_diagnostics` to inspect recent app events — crashes, tool failures, slow rounds, install-run progress, and frontend errors. Useful when the user asks 'why did X fail' or 'what happened just now'."*

## 11. Diagnostics tab UI

Lives in the existing Settings shell next to **Network / Toolbox / Models**.

```
src/components/diagnostics/
├── DiagnosticsPanel.tsx       — three sub-tabs: Live · History · Errors
├── EventRow.tsx               — virtualized; kind icon, ts, attrs preview
├── EventDetailDrawer.tsx      — full JSON + linked trace siblings
├── FingerprintRow.tsx         — Sentry-style grouped error
├── InFlightStrip.tsx          — top strip: "tool X running 12 s · install-run y phase z"
├── FilterBar.tsx              — kind/level/conv/text filters
└── BugReportButton.tsx        — POST /v1/bundle → Downloads

src/stores/diagnosticsStore.ts — Zustand: filter state, paused, ring + history merge
src/hooks/diagnostics/
├── useDiagnosticsStream.ts    — SSE subscription
├── useDiagnosticsQuery.ts     — paginated history
└── useDiagnosticsLevel.ts     — reads GET /config
```

The `InFlightStrip` is also surfaced on the main chat layout (above the input) so "tool running 12 s" is visible without opening the tab.

## 12. Bug-report bundle

`POST /api/diagnostics/v1/bundle` produces `server/dumps/diagnostic-bundle-<ts>.json` and registers it in the Downloads tab. Contents:

- Last 7 days of `events`, redacted, max 5 000 rows
- `event_fingerprints` rollup
- `llamaManager` last status + last 10 crashes
- Last 3 unfinished `install_runs`
- Active MCP server list (server names + transport only; no auth)
- System info: OS, Bun version, GPU model, active GGUF presets (filenames only)
- Repo HEAD commit hash + `package.json` version

UI: "Generate bug report bundle" button at the bottom of the Diagnostics tab. This is the headline contributor-facing feature — what makes the whole subsystem pay for itself in an OSS context.

## 13. Optional third-party UI

If the user wants a richer dashboard, the OTLP exporter forwards spans to their own self-hosted instance. We **recommend** in `docs/reference/diagnostics.md`:

| Tool | License | Why it might fit |
|---|---|---|
| HyperDX Local | MIT | Single container, single-user designed, MIT, trace+log correlation OOB |
| OpenObserve   | **AGPL-3.0** | Single Rust binary, no Docker — but AGPL is called out explicitly |
| Bugsink       | MIT | Sentry-wire-compatible errors-only; lightweight |

We do **not** bundle any of them. No embedded default URL.

## 14. Privacy & defaults

| Setting | Default |
|---|---|
| `diagnosticsLevel` | `info` |
| `retention_days` | `7` |
| `retention_max_rows` | `100 000` (~20 MB) |
| `otlp_exporter_enabled` | `false` |
| `otlp_exporter_url` | `null` (must be set explicitly; no embedded default) |
| Frontend payload weight | ~3 KB |
| Anonymous usage telemetry | **never; this code path does not exist** |

## 15. License audit

| Dep | License | OK for MIT/Apache OSS? |
|---|---|---|
| `mnemonist` | MIT | ✅ |
| `@opentelemetry/sdk-node` | Apache-2.0 | ✅ (server only) |
| `@opentelemetry/exporter-trace-otlp-http` | Apache-2.0 | ✅ |
| `bun:sqlite` | Bun-built-in (MIT) | ✅ |
| `crypto` (Node stdlib) | — | ✅ |
| No frontend OTel deps | — | ✅ (dropped) |

## 16. Test strategy

- **Unit**: each `state/*.ts` module gets a deterministic suite (inject `now()`; assert ring eviction, dedup coalescing, token-bucket math). Pattern matches the existing `*.test.ts` convention.
- **Integration**: `__tests__/services/diagnostics/emitterIntegration.test.ts` — fire events through real `bun:sqlite` tmpfile; assert redaction, ring backfill, dedup, fingerprint rollup.
- **Route**: `__tests__/routes/diagnostics.test.ts` — auth, schema validation, pagination, retention boundary, `purgeAll` approval flow.
- **Frontend**: emitter batching + sendBeacon fallback; React Testing Library smoke for `DiagnosticsPanel`.
- **No `*.live.ts` tests** — the optional OTLP exporter is mocked at the transport layer.

## 17. Phasing

| Phase | Scope | Independently shippable? |
|---|---|---|
| **A** | `services/diagnostics/{emitter,store,redactor,state/*}.ts` + schema + `process.on(...)` handlers + `chatHooks` + `llamaHooks` + `POST /v1/ingest` + `GET /v1/events` | ✅ — `curl` works, persistent crash capture begins |
| **B** | Frontend emitter + handlers + apiErrorBridge | ✅ — frontend errors reach DB |
| **C** | Diagnostics tab UI (Live + History) + `GET /v1/stream` SSE | ✅ — first end-user-visible surface |
| **D** | Fingerprint sub-tab + in-flight strip + bug-report bundle | ✅ — contributor-facing feature complete |
| **E** | `query_diagnostics` tool + system-prompt blurb + tests | ✅ — LLM self-debug capability |
| **F** | Optional OTLP exporter + Settings toggle + `pending_export` table | ✅ — power-user escape velocity |
| **G** | Docs: `docs/reference/diagnostics.md`, README section, redaction-config doc, schema doc | ✅ — OSS-ready |

## 18. Open questions deferred to implementation plan

1. **Trace-ID propagation across SSE and WebSocket**: AsyncLocalStorage handles HTTP, but SSE/WS handoffs are async-disjoint. Likely needs an explicit `traceparent` field on the SSE event envelope and the WS handshake message. Decide at implementation time.
2. **Frontend bundle CSP**: `sendBeacon` to `/api/diagnostics/v1/ingest` requires the same-origin connect-src allowance the existing API already has. Verify no CSP changes needed.
3. **`exec_tool_chain` inner-call attribution**: a chain runs many inner calls under one approval. Each inner call should emit a `tool.call` event with `parentSpanId` pointing to the outer chain. Plan: extend the chain runner to thread span context through `state.invocations`.
4. **`query_diagnostics` rate-limit**: should the LLM be capped to N calls per round to prevent it from churning on the diagnostics tool? Defer; reuse the existing redundant-tool-nudge mechanism if needed.

## 19. References

- Research log (this commit) — KV/cache strategy survey + observability-platform survey
- HyperDX Local docs: <https://www.hyperdx.io/docs/v2/local>
- OpenObserve: <https://github.com/openobserve/openobserve>
- Bugsink: <https://github.com/bugsink/bugsink>
- `mnemonist`: <https://github.com/Yomguithereal/mnemonist>
- OpenTelemetry on Bun: <https://github.com/oven-sh/bun/discussions/7185>
- W3C Trace Context: <https://www.w3.org/TR/trace-context/>
- Existing pieces:
  - `server/src/services/telemetryCollector.ts`
  - `server/src/services/debugDumpService.ts`
  - `server/src/services/llama/process/llamaManager.ts`
  - `server/src/utils/logger.ts`
  - `server/src/bootstrap/app.ts`
