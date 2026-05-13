// Diagnostics HTTP routes (A24).
//
// Mounted at `/api/diagnostics` by bootstrap/app.ts (Task A25). Outside-
// package, so we go through the producer/consumer barrels rather than
// reaching into the focused state/store/emitter modules directly.
//
// Scope: /v1/{ingest, events, health, config} — the four routes the plan
// pairs with Phase A's read+write surface. /v1/stream lives in Phase C1;
// /v1/fingerprints and /v1/in-flight in D1; /v1/bundle in D4.

import { Hono } from "hono";
import { z } from "zod";

import { getDb, getEmitter } from "../../services/diagnostics/index.js";
import { emit, type EmitInput } from "../../services/diagnostics/producer.js";
import { query as queryEvents } from "../../services/diagnostics/consumer.js";
import { snapshotHealth } from "../../services/diagnostics/health.js";
import { readConfig, writeConfig } from "../../services/diagnostics/config.js";
import { parseDuration } from "../../services/diagnostics/utils/duration.js";
import type { EventLevel } from "../../types/diagnostics.js";

const LEVELS = ["debug", "info", "warn", "error"] as const;

const IngestEvent = z.object({
  kind: z.string().min(1),
  level: z.enum(LEVELS),
  attrs: z.record(z.unknown()),
  ts: z.number().optional(),
  traceId: z.string().optional(),
  spanId: z.string().optional(),
  parentSpanId: z.string().optional(),
  durationMs: z.number().optional(),
  conversationId: z.string().optional(),
});

const IngestBody = z.object({
  events: z.array(IngestEvent).max(100),
});

const ConfigPatch = z.object({
  diagnosticsLevel: z.enum(["off", "errors", "info", "debug"]).optional(),
  retentionDays: z.number().int().positive().optional(),
  retentionMaxRows: z.number().int().positive().optional(),
  otlpExporterEnabled: z.boolean().optional(),
  otlpExporterUrl: z.string().nullable().optional(),
});

function parseSince(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const asDuration = parseDuration(raw);
  if (asDuration !== null) return Date.now() - asDuration;
  const asMs = Number(raw);
  return Number.isFinite(asMs) ? asMs : undefined;
}

function isLevel(value: string | null): EventLevel | undefined {
  return value && (LEVELS as readonly string[]).includes(value) ? (value as EventLevel) : undefined;
}

export function buildDiagnosticsRoutes(): Hono {
  const r = new Hono();

  // POST /v1/ingest — frontend emitter batch (≤100 events per call). Each
  // event is forwarded into the same emitter pipeline as backend writers,
  // tagged with `source: "frontend"` so health/health-queries can split.
  r.post("/v1/ingest", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = IngestBody.safeParse(json);
    if (!parsed.success) {
      return c.json({ error: "bad request", issues: parsed.error.issues }, 400);
    }
    for (const e of parsed.data.events) {
      const input: EmitInput = { ...e, source: "frontend" };
      emit(input);
    }
    return c.body(null, 204);
  });

  // GET /v1/events — page through the SQLite store. `since` accepts either
  // an absolute ms timestamp or a duration string ("5m", "24h", "500ms").
  r.get("/v1/events", (c) => {
    const url = new URL(c.req.url);
    const sp = url.searchParams;
    const limitRaw = sp.get("limit");
    const limit = limitRaw && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : 50;
    const cursorRaw = sp.get("cursorTs");
    const untilRaw = sp.get("until");
    const result = queryEvents({
      since: parseSince(sp.get("since")),
      until: untilRaw && Number.isFinite(Number(untilRaw)) ? Number(untilRaw) : undefined,
      kinds: sp.getAll("kinds").length ? sp.getAll("kinds") : undefined,
      level: isLevel(sp.get("level")),
      conversationId: sp.get("conversationId") ?? undefined,
      traceId: sp.get("traceId") ?? undefined,
      q: sp.get("q") ?? undefined,
      limit,
      cursorTs: cursorRaw && Number.isFinite(Number(cursorRaw)) ? Number(cursorRaw) : undefined,
    });
    return c.json(result);
  });

  // GET /v1/health — composite snapshot used by the Diagnostics panel
  // header (event counts, dropped counters, exporter status, db size).
  r.get("/v1/health", (c) => {
    const emitter = getEmitter();
    const snap = snapshotHealth({
      db: getDb(),
      now: Date.now(),
      dropped: emitter.dropped(),
      droppedBackpressure: emitter.droppedBackpressure(),
      exporterStatus: "disabled",
      pendingExportDepth: 0,
      schemaVersion: 1,
    });
    return c.json(snap);
  });

  // GET /v1/config — persistent config row from the diagnostics_config table.
  r.get("/v1/config", (c) => c.json(readConfig(getDb())));

  // PUT /v1/config — patch the persistent config. Tuning knobs (env-only)
  // are intentionally not editable here; only the four user-visible levers.
  r.put("/v1/config", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = ConfigPatch.safeParse(json);
    if (!parsed.success) {
      return c.json({ error: "bad request", issues: parsed.error.issues }, 400);
    }
    writeConfig(getDb(), parsed.data);
    return c.json(readConfig(getDb()));
  });

  return r;
}
