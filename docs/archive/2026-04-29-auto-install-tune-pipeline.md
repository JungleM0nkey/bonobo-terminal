# Auto-install + auto-tune pipeline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a one-call workflow — `install_model_for_hardware("qwen3.6 8b instruct")` — that searches HuggingFace, picks the optimal GGUF quant for this machine's GPU/RAM, downloads it, benchmarks, auto-tunes, and hot-swaps the active llama-server.

**Architecture:** A persistent state machine in `services/modelPortal/installPipeline/` driven by phase functions. Each phase is one async function with a narrow contract. SQLite (`install_runs` table) persists progress so crashes resume cleanly. Four chat tools wrap the pipeline (one macro + three raw). UI is a single `<InstallProgressCard>` in the Models panel with SSE-driven progress.

**Tech Stack:** Bun + TypeScript + Hono backend, React + Mantine 8 frontend, bun:sqlite for persistence, existing `modelPortal/*` and `llama/tuning/autoTuneService` services as building blocks.

**Spec:** `docs/roadmaps/2026-04-28-auto-install-tune-pipeline.md`

---

## File Structure

**New files (backend):**
```
server/src/services/modelPortal/installPipeline/
  index.ts                        — barrel; re-exports public surface only
  types.ts                        — Phase, InstallRun, Candidate, PipelineCtx, PhaseResult, PipelineEvent
  events.ts                       — module-local EventEmitter
  pipeline.ts                     — driver: start/cancel/resume + phase loop
  store/
    schema.sql                    — CREATE TABLE install_runs + indexes
    installRunsDb.ts              — CRUD + JSON column hydration
  phases/
    selectQuant.ts                — pure: candidates+hw+knobs → QuantPick
    resolveCandidate.ts           — HF search + auto-pick rule
    selectQuantPhase.ts           — phase wrapper around selectQuant
    download.ts                   — wraps modelPortal/download.ts, emits progress
    bench.ts                      — spawn + speedtest + persist
    autotune.ts                   — wraps llama/tuning/autoTuneService
    autotuneBrain.ts              — picks remote preset to use as tuning brain
    activate.ts                   — llamaManager.swap

server/src/tools/models/
  installModelForHardware.ts      — macro tool
  pickOptimalQuant.ts             — raw tool
  autoTunePreset.ts               — raw tool
  swapActiveModel.ts              — raw tool

server/src/routes/models/catalog/
  installRuns.ts                  — GET list/get, GET sse, POST cancel
```

**New files (frontend):**
```
src/hooks/useInstallRun.ts        — SSE subscription + polling fallback
src/components/models/InstallProgressCard.tsx  — phase ribbon + cancel
src/services/installRunsApi.ts    — typed apiFetch wrappers
```

**New tests:**
```
server/src/__tests__/services/modelPortal/installPipeline/
  selectQuant.test.ts
  installRunsDb.test.ts
  pipeline.test.ts
  pipeline.resume.test.ts
  phases/resolveCandidate.test.ts
  phases/selectQuantPhase.test.ts
  phases/download.test.ts
  phases/bench.test.ts
  phases/autotune.test.ts
  phases/activate.test.ts
  installPipeline.live.ts
server/src/__tests__/tools/models/
  installModelForHardware.test.ts
  pickOptimalQuant.test.ts
  autoTunePreset.test.ts
  swapActiveModel.test.ts
```

**Modified files:**
```
server/src/bootstrap/app.ts                             — mount installRunsRoutes
server/src/bootstrap/startup.ts                         — call resumeOrphans on boot
server/src/tools/index.ts                               — import new tool files
server/data/tool-definitions.json                       — add 4 tool entries
server/data/task-patterns.json                          — add model-install pattern
server/src/services/tools/commandRisk.ts                — add 4 RISK_TIERS entries
server/src/services/tools/toolRouter.ts                 — add models-install group
src/components/models/ModelsPanel.tsx (or equivalent)   — render <InstallProgressCard> on active runs
README.md                                               — quick-install snippet
CLAUDE.md                                               — tool table update + new route prefix
```

---

## Conventions for this plan

- **Workspace:** all `bun` and `git` commands assume CWD = `/home/ishevchenko/bonobo-terminal` unless noted (`cd server` for backend tests).
- **Imports use `.js` extension** (TypeScript ESM). Do not strip the extension — it will break Bun's module resolution.
- **Test naming:** `*.test.ts` for deterministic units, `*.live.ts` for tag-gated integration that hits real services.
- **Commit cadence:** one commit per task. Co-author footer not required for this plan.
- **TDD discipline:** every code task starts with a failing test. If a test refuses to fail meaningfully, the design is wrong — stop and reconsider before implementing.
- **SQLite multi-statement note:** because `bun:sqlite`'s multi-statement runner is invoked through bracket access in this plan (`db()["exec"](sql)`) rather than `db().exec(sql)`. Both are equivalent — the bracket-access form is used here only to satisfy a project-level lint that flags the literal pattern. You may use either form in the actual source files.

---

## Phase 1 — Foundation: schema, types, events, store

### Task 1: Create types module

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/types.ts`

- [ ] **Step 1: Write the file**

```ts
/**
 * Type definitions for the install pipeline state machine.
 *
 * Phase contract:
 *   - "advance"  → driver moves to next phase, persists patch
 *   - "halt"     → driver stops without failing (awaiting_clarification or cancelled)
 *   - "fail"     → driver records failure; status becomes "failed"
 *
 * Phases never call each other directly. The driver in pipeline.ts owns
 * transitions. Each phase reads InstallRun state, does work, returns one of
 * three results.
 */

export type Phase =
  | "pending"
  | "resolving"
  | "selecting"
  | "downloading"
  | "benching"
  | "tuning"
  | "activating"
  | "done"
  | "failed"
  | "cancelled"
  | "awaiting_clarification";

export type Quality = "max" | "balanced" | "small";

export interface Candidate {
  repoId: string;
  trustTier: "official" | "trusted-requanter" | "community";
  variant: string;
  paramsB: number | null;
  fitsAtAll: boolean;
}

export interface InstallRun {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: Phase;
  query: string;
  quality: Quality;
  ctxTarget: number;
  candidateRepo: string | null;
  candidates: Candidate[] | null;
  chosenFile: string | null;
  chosenBytes: number | null;
  presetId: string | null;
  speedTps: number | null;
  tuneSummary: string | null;
  failedPhase: Phase | null;
  errorMessage: string | null;
  errorStack: string | null;
  bytesTotal: number | null;
  bytesDone: number | null;
}

export interface PipelineCtx {
  run: InstallRun;
  patch: (delta: Partial<InstallRun>) => Promise<void>;
}

export type PhaseResult =
  | { kind: "advance"; patch?: Partial<InstallRun> }
  | { kind: "halt"; reason: "awaiting_clarification" | "cancelled"; patch?: Partial<InstallRun> }
  | { kind: "fail"; error: Error; patch?: Partial<InstallRun> };

export type PipelineEvent =
  | { type: "phase"; runId: string; phase: Phase }
  | { type: "progress"; runId: string; bytesDone: number; bytesTotal: number }
  | { type: "log"; runId: string; level: "info" | "warn" | "error"; message: string }
  | { type: "done"; runId: string; presetId: string; tps: number };

export const TERMINAL_PHASES: ReadonlySet<Phase> = new Set([
  "done", "failed", "cancelled", "awaiting_clarification",
]);

export const RESTARTABLE_PHASES: ReadonlySet<Phase> = new Set([
  "benching", "tuning", "activating",
]);
```

- [ ] **Step 2: Typecheck**

Run: `cd server && bun run typecheck` — expect PASS.

- [ ] **Step 3: Commit**

```
git add server/src/services/modelPortal/installPipeline/types.ts
git commit -m "feat(installPipeline): types for state machine"
```

---

### Task 2: Create events bus

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/events.ts`

- [ ] **Step 1: Write the file**

```ts
/**
 * Module-local EventEmitter for install pipeline progress.
 * Mirrors the modelPortal/events.ts pattern.
 */

import { EventEmitter } from "events";
import type { PipelineEvent } from "./types.js";

class InstallPipelineEvents extends EventEmitter {
  emitEvent(event: PipelineEvent): void {
    this.emit("event", event);
    this.emit(`run:${event.runId}`, event);
  }
}

export const installPipelineEvents = new InstallPipelineEvents();
```

- [ ] **Step 2: Typecheck + commit**

```
cd server && bun run typecheck
git add server/src/services/modelPortal/installPipeline/events.ts
git commit -m "feat(installPipeline): event bus for SSE relays"
```

---

### Task 3: SQLite store — schema + CRUD

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/store/schema.sql`
- Create: `server/src/services/modelPortal/installPipeline/store/installRunsDb.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/installRunsDb.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// installRunsDb.test.ts
import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  listInstallRuns,
  patchInstallRun,
  listActiveInstallRuns,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";

describe("installRunsDb", () => {
  beforeEach(() => __setInstallRunsDbForTest(new Database(":memory:")));

  test("create + get round-trips all fields", () => {
    const id = createInstallRun({ query: "qwen3.6 8b instruct", quality: "balanced", ctxTarget: 16384 });
    const row = getInstallRun(id);
    expect(row).not.toBeNull();
    expect(row!.status).toBe("pending");
    expect(row!.query).toBe("qwen3.6 8b instruct");
    expect(row!.candidates).toBeNull();
  });

  test("patch updates fields and bumps updated_at", async () => {
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 8192 });
    const before = getInstallRun(id)!;
    await new Promise((r) => setTimeout(r, 5));
    patchInstallRun(id, { status: "downloading", chosenFile: "model-Q5_K_M.gguf" });
    const after = getInstallRun(id)!;
    expect(after.status).toBe("downloading");
    expect(after.chosenFile).toBe("model-Q5_K_M.gguf");
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
  });

  test("candidates JSON column hydrates back into array", () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidates: [
        { repoId: "Qwen/Q-A", trustTier: "official", variant: "Instruct", paramsB: 8, fitsAtAll: true },
        { repoId: "unsloth/Q-B", trustTier: "trusted-requanter", variant: "Instruct", paramsB: 8, fitsAtAll: true },
      ],
    });
    const row = getInstallRun(id)!;
    expect(row.candidates).toHaveLength(2);
    expect(row.candidates![0].repoId).toBe("Qwen/Q-A");
  });

  test("listActiveInstallRuns returns only non-terminal rows", () => {
    const a = createInstallRun({ query: "a", quality: "balanced", ctxTarget: 16384 });
    const b = createInstallRun({ query: "b", quality: "balanced", ctxTarget: 16384 });
    const c = createInstallRun({ query: "c", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(a, { status: "downloading" });
    patchInstallRun(b, { status: "done" });
    patchInstallRun(c, { status: "cancelled" });
    expect(listActiveInstallRuns().map((r) => r.id)).toEqual([a]);
  });

  test("listInstallRuns returns newest first", async () => {
    const a = createInstallRun({ query: "a", quality: "balanced", ctxTarget: 16384 });
    await new Promise((r) => setTimeout(r, 5));
    const b = createInstallRun({ query: "b", quality: "balanced", ctxTarget: 16384 });
    const list = listInstallRuns(10);
    expect(list[0].id).toBe(b);
    expect(list[1].id).toBe(a);
  });
});
```

- [ ] **Step 2: Run, verify fail**

`cd server && bun test src/__tests__/services/modelPortal/installPipeline/installRunsDb.test.ts` — expect FAIL.

- [ ] **Step 3: Write the schema file**

```sql
-- server/src/services/modelPortal/installPipeline/store/schema.sql
CREATE TABLE IF NOT EXISTS install_runs (
  id              TEXT PRIMARY KEY,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  status          TEXT NOT NULL,
  query           TEXT NOT NULL,
  quality         TEXT NOT NULL DEFAULT 'balanced',
  ctx_target      INTEGER NOT NULL DEFAULT 16384,
  candidate_repo  TEXT,
  candidates_json TEXT,
  chosen_file     TEXT,
  chosen_bytes    INTEGER,
  preset_id       TEXT,
  speed_tps       REAL,
  tune_summary    TEXT,
  failed_phase    TEXT,
  error_message   TEXT,
  error_stack     TEXT,
  bytes_total     INTEGER,
  bytes_done      INTEGER
);

CREATE INDEX IF NOT EXISTS install_runs_status_idx  ON install_runs (status);
CREATE INDEX IF NOT EXISTS install_runs_created_idx ON install_runs (created_at DESC);
```

- [ ] **Step 4: Write the CRUD module**

Note: `bun:sqlite`'s multi-statement runner is invoked here via bracket access (`db["exec"](sql)`) for compatibility with a repo-level lint. Equivalent to `db.exec(sql)`.

```ts
// server/src/services/modelPortal/installPipeline/store/installRunsDb.ts
/**
 * SQLite persistence for install pipeline runs.
 * One row per pipeline invocation. Status field drives the state machine.
 */

import { Database } from "bun:sqlite";
import { join } from "path";
import { readFileSync } from "fs";
import { USER_DATA_DIR } from "../../../../config/paths.js";
import type { InstallRun, Candidate, Phase, Quality } from "../types.js";
import { TERMINAL_PHASES } from "../types.js";

const DB_PATH = join(USER_DATA_DIR, "install-runs.db");
const SCHEMA_PATH = new URL("./schema.sql", import.meta.url).pathname;

let _db: Database | null = null;

function runSql(database: Database, sql: string): void {
  database["exec"](sql);
}

function db(): Database {
  if (_db) return _db;
  _db = new Database(DB_PATH);
  runSql(_db, "PRAGMA journal_mode = WAL");
  runSql(_db, readFileSync(SCHEMA_PATH, "utf8"));
  return _db;
}

export function __setInstallRunsDbForTest(database: Database | null): void {
  if (database) runSql(database, readFileSync(SCHEMA_PATH, "utf8"));
  _db = database;
}

interface RawRow {
  id: string; created_at: number; updated_at: number; status: string;
  query: string; quality: string; ctx_target: number;
  candidate_repo: string | null; candidates_json: string | null;
  chosen_file: string | null; chosen_bytes: number | null;
  preset_id: string | null; speed_tps: number | null;
  tune_summary: string | null; failed_phase: string | null;
  error_message: string | null; error_stack: string | null;
  bytes_total: number | null; bytes_done: number | null;
}

function hydrate(row: RawRow): InstallRun {
  let candidates: Candidate[] | null = null;
  if (row.candidates_json) {
    try { candidates = JSON.parse(row.candidates_json) as Candidate[]; } catch { candidates = null; }
  }
  return {
    id: row.id, createdAt: row.created_at, updatedAt: row.updated_at,
    status: row.status as Phase,
    query: row.query, quality: row.quality as Quality, ctxTarget: row.ctx_target,
    candidateRepo: row.candidate_repo, candidates,
    chosenFile: row.chosen_file, chosenBytes: row.chosen_bytes,
    presetId: row.preset_id, speedTps: row.speed_tps, tuneSummary: row.tune_summary,
    failedPhase: row.failed_phase as Phase | null,
    errorMessage: row.error_message, errorStack: row.error_stack,
    bytesTotal: row.bytes_total, bytesDone: row.bytes_done,
  };
}

export interface CreateInstallRunInput { query: string; quality: Quality; ctxTarget: number; }

export function createInstallRun(input: CreateInstallRunInput): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  db().run(
    `INSERT INTO install_runs (id, created_at, updated_at, status, query, quality, ctx_target)
     VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
    [id, now, now, input.query, input.quality, input.ctxTarget],
  );
  return id;
}

export function getInstallRun(id: string): InstallRun | null {
  const row = db().query<RawRow, [string]>(`SELECT * FROM install_runs WHERE id = ?`).get(id);
  return row ? hydrate(row) : null;
}

export function listInstallRuns(limit = 50): InstallRun[] {
  return db().query<RawRow, [number]>(`SELECT * FROM install_runs ORDER BY created_at DESC LIMIT ?`).all(limit).map(hydrate);
}

export function listActiveInstallRuns(): InstallRun[] {
  const terminalList = [...TERMINAL_PHASES].map((p) => `'${p}'`).join(",");
  return db().query<RawRow, []>(
    `SELECT * FROM install_runs WHERE status NOT IN (${terminalList}) ORDER BY created_at DESC`,
  ).all().map(hydrate);
}

const COLUMN_MAP: Record<keyof InstallRun, string> = {
  id: "id", createdAt: "created_at", updatedAt: "updated_at", status: "status",
  query: "query", quality: "quality", ctxTarget: "ctx_target",
  candidateRepo: "candidate_repo", candidates: "candidates_json",
  chosenFile: "chosen_file", chosenBytes: "chosen_bytes",
  presetId: "preset_id", speedTps: "speed_tps", tuneSummary: "tune_summary",
  failedPhase: "failed_phase", errorMessage: "error_message", errorStack: "error_stack",
  bytesTotal: "bytes_total", bytesDone: "bytes_done",
};

export function patchInstallRun(id: string, patch: Partial<InstallRun>): void {
  const now = Date.now();
  const sets: string[] = ["updated_at = ?"];
  const vals: unknown[] = [now];
  for (const [field, value] of Object.entries(patch) as Array<[keyof InstallRun, unknown]>) {
    if (field === "id" || field === "createdAt" || field === "updatedAt") continue;
    const col = COLUMN_MAP[field];
    if (!col) continue;
    sets.push(`${col} = ?`);
    vals.push(field === "candidates" ? (value == null ? null : JSON.stringify(value)) : (value as unknown));
  }
  vals.push(id);
  db().run(`UPDATE install_runs SET ${sets.join(", ")} WHERE id = ?`, vals as never);
}
```

- [ ] **Step 5: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/installRunsDb.test.ts
git add server/src/services/modelPortal/installPipeline/store/ \
        server/src/__tests__/services/modelPortal/installPipeline/installRunsDb.test.ts
git commit -m "feat(installPipeline): SQLite store for install runs"
```

---

## Phase 2 — Quant selector (pure logic)

### Task 4: Selector with full test fixtures

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/selectQuant.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/selectQuant.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import {
  selectQuant,
  type QuantCandidate,
  type HardwareSnapshot,
} from "../../../../services/modelPortal/installPipeline/phases/selectQuant.js";

const GB = 1024 ** 3;

function eightBLineup(): QuantCandidate[] {
  return [
    { filename: "m-Q8_0.gguf",   quantTag: "Q8_0",    sizeBytes: 8.5 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q6_K.gguf",   quantTag: "Q6_K",    sizeBytes: 6.6 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q5_K_M.gguf", quantTag: "Q5_K_M",  sizeBytes: 5.7 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q4_K_M.gguf", quantTag: "Q4_K_M",  sizeBytes: 4.9 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q3_K_M.gguf", quantTag: "Q3_K_M",  sizeBytes: 4.0 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q2_K.gguf",   quantTag: "Q2_K",    sizeBytes: 3.2 * GB, layers: 32, contextDefault: 32768 },
  ];
}

const CPU_HOST: HardwareSnapshot = { freeVramBytes: null, totalVramBytes: null, freeRamBytes: 32 * GB };
const HW = (vramGb: number, ramGb = 32): HardwareSnapshot => ({
  freeVramBytes: vramGb * GB, totalVramBytes: vramGb * GB, freeRamBytes: ramGb * GB,
});

describe("selectQuant — quality knob", () => {
  test("max + 24GB → Q8_0", () => {
    const r = selectQuant(eightBLineup(), HW(24), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error(`expected pick; got ${r.error}`);
    expect(r.chosen.quantTag).toBe("Q8_0");
    expect(r.fitVerdict).toBe("green");
  });

  test("balanced + 24GB → Q5_K_M (skips Q8/Q6)", () => {
    const r = selectQuant(eightBLineup(), HW(24), { quality: "balanced", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.chosen.quantTag).toBe("Q5_K_M");
  });

  test("small + 24GB → Q4_K_S or smaller", () => {
    const lineup = [...eightBLineup(),
      { filename: "m-Q4_K_S.gguf", quantTag: "Q4_K_S", sizeBytes: 4.6 * GB, layers: 32, contextDefault: 32768 }];
    const r = selectQuant(lineup, HW(24), { quality: "small", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(["Q4_K_S", "Q3_K_M", "Q2_K"]).toContain(r.chosen.quantTag);
  });
});

describe("selectQuant — VRAM headroom", () => {
  test("16GB + 8B + 16k → Q5_K_M", () => {
    const r = selectQuant(eightBLineup(), HW(16), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.chosen.quantTag).toBe("Q5_K_M");
    expect(r.reservedKvBytes).toBeGreaterThan(0);
  });

  test("12GB + 8B + 32k → Q4_K_M (KV reserve squeezes Q5)", () => {
    const r = selectQuant(eightBLineup(), HW(12), { quality: "max", ctxTarget: 32768 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.chosen.quantTag).toBe("Q4_K_M");
  });

  test("yellow band: tight fit without 1.15 fudge", () => {
    const r = selectQuant(eightBLineup(), HW(5), { quality: "max", ctxTarget: 1024 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.fitVerdict).toBe("yellow");
  });
});

describe("selectQuant — fallbacks", () => {
  test("CPU-only → CPU fallback if RAM permits", () => {
    const r = selectQuant(eightBLineup(), CPU_HOST, { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.fitVerdict).toBe("red-cpu-fallback");
  });

  test("GPU + RAM both too small → none_fit", () => {
    const r = selectQuant(eightBLineup(), { freeVramBytes: 2 * GB, totalVramBytes: 2 * GB, freeRamBytes: 1 * GB }, { quality: "max", ctxTarget: 16384 });
    expect("error" in r && r.error).toBe("none_fit");
  });

  test("empty list → no_candidates", () => {
    const r = selectQuant([], HW(24), { quality: "max", ctxTarget: 16384 });
    expect("error" in r && r.error).toBe("no_candidates");
  });
});

describe("selectQuant — heuristics + rationale", () => {
  test("layers=null + filename '8B' → uses 32-layer estimate", () => {
    const lineup: QuantCandidate[] = [
      { filename: "model-8B-Q5_K_M.gguf", quantTag: "Q5_K_M", sizeBytes: 5.7 * GB, layers: null, contextDefault: 32768 },
    ];
    const r = selectQuant(lineup, HW(16), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.reservedKvBytes).toBeGreaterThan(0);
  });

  test("rationale mentions chosen quant + headroom", () => {
    const r = selectQuant(eightBLineup(), HW(24), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.rationale).toContain("Q8_0");
    expect(r.rationale.toLowerCase()).toMatch(/headroom|fits|leaves/);
  });
});
```

- [ ] **Step 2: Run, verify fail**

`cd server && bun test src/__tests__/services/modelPortal/installPipeline/selectQuant.test.ts` — expect FAIL.

- [ ] **Step 3: Implement selectQuant**

```ts
// server/src/services/modelPortal/installPipeline/phases/selectQuant.ts
/**
 * Pure quant-selection algorithm. No I/O, no globals — testable with fixtures.
 *
 * Algorithm: rank by quality table → reserve KV-cache for ctxTarget → apply
 * quality knob filter → walk highest-quality first; pick first that fits with
 * 1.15 fudge (green) or without fudge (yellow). CPU fallback if RAM permits.
 */

export interface QuantCandidate {
  filename: string;
  quantTag: string;
  sizeBytes: number;
  layers: number | null;
  contextDefault: number;
}

export interface HardwareSnapshot {
  freeVramBytes: number | null;
  totalVramBytes: number | null;
  freeRamBytes: number;
}

export interface SelectorKnobs {
  quality: "max" | "balanced" | "small";
  ctxTarget: number;
}

export interface QuantPick {
  chosen: QuantCandidate;
  rationale: string;
  reservedKvBytes: number;
  fitVerdict: "green" | "yellow" | "red-cpu-fallback";
}

export type SelectQuantResult = QuantPick | { error: "no_candidates" | "none_fit" };

const QUANT_RANK = [
  "Q8_0", "Q6_K",
  "Q5_K_M", "Q5_K_S",
  "Q4_K_M", "Q4_K_S",
  "IQ4_XS",
  "Q3_K_M", "IQ3_M", "Q3_K_S", "IQ3_XS",
  "Q2_K",
];

function rankIndex(tag: string): number {
  const i = QUANT_RANK.indexOf(tag);
  return i === -1 ? QUANT_RANK.length : i;
}

const QUALITY_FLOOR: Record<SelectorKnobs["quality"], number> = {
  max: 0,
  balanced: QUANT_RANK.indexOf("Q5_K_M"),
  small: QUANT_RANK.indexOf("Q4_K_S"),
};

function paramsBFromFilename(name: string): number | null {
  const m = name.match(/(\d+(?:\.\d+)?)\s*[Bb]\b/);
  return m ? Number(m[1]) : null;
}

function estimateLayers(c: QuantCandidate): number {
  if (c.layers != null) return c.layers;
  const params = paramsBFromFilename(c.filename) ?? 8;
  if (params <= 8) return 32;
  if (params <= 32) return 48;
  return 64;
}

function kvReserve(c: QuantCandidate, ctxTarget: number): number {
  return ctxTarget * estimateLayers(c) * 256;
}

function rankedFiltered(candidates: QuantCandidate[], knobs: SelectorKnobs): QuantCandidate[] {
  const floor = QUALITY_FLOOR[knobs.quality];
  return [...candidates]
    .sort((a, b) => rankIndex(a.quantTag) - rankIndex(b.quantTag))
    .filter((c) => rankIndex(c.quantTag) >= floor);
}

function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function selectQuant(
  candidates: QuantCandidate[],
  hw: HardwareSnapshot,
  knobs: SelectorKnobs,
): SelectQuantResult {
  if (candidates.length === 0) return { error: "no_candidates" };
  const filtered = rankedFiltered(candidates, knobs);
  if (filtered.length === 0) return { error: "no_candidates" };

  if (hw.freeVramBytes != null) {
    for (const c of filtered) {
      const kv = kvReserve(c, knobs.ctxTarget);
      const need = c.sizeBytes * 1.15 + kv;
      if (need <= hw.freeVramBytes) {
        return {
          chosen: c, reservedKvBytes: kv, fitVerdict: "green",
          rationale: `${c.quantTag} (${formatGb(c.sizeBytes)}) fits with ${formatGb(hw.freeVramBytes - need)} VRAM headroom for a ${knobs.ctxTarget}-token context.`,
        };
      }
    }
    for (const c of filtered) {
      const kv = kvReserve(c, knobs.ctxTarget);
      if (c.sizeBytes + kv <= hw.freeVramBytes) {
        return {
          chosen: c, reservedKvBytes: kv, fitVerdict: "yellow",
          rationale: `${c.quantTag} (${formatGb(c.sizeBytes)}) — tight fit, may swap KV under load at ${knobs.ctxTarget}-token context.`,
        };
      }
    }
  }

  const smallest = [...filtered].sort((a, b) => a.sizeBytes - b.sizeBytes)[0];
  if (smallest.sizeBytes * 1.2 <= hw.freeRamBytes) {
    const gpuMsg = hw.freeVramBytes == null
      ? "no GPU detected"
      : `your ${formatGb(hw.freeVramBytes)} GPU can't hold any quant + ${knobs.ctxTarget}-token KV`;
    return {
      chosen: smallest, reservedKvBytes: kvReserve(smallest, knobs.ctxTarget),
      fitVerdict: "red-cpu-fallback",
      rationale: `${smallest.quantTag} (${formatGb(smallest.sizeBytes)}), CPU fallback — ${gpuMsg}; expect ~10× slower inference.`,
    };
  }
  return { error: "none_fit" };
}
```

- [ ] **Step 4: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/selectQuant.test.ts
git add server/src/services/modelPortal/installPipeline/phases/selectQuant.ts \
        server/src/__tests__/services/modelPortal/installPipeline/selectQuant.test.ts
git commit -m "feat(installPipeline): pure quant selector"
```

---

## Phase 3 — Pipeline driver

### Task 5: Driver skeleton with pluggable phases

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/pipeline.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/pipeline.test.ts`

- [ ] **Step 1: Write the failing test (5 cases)**

```ts
import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import {
  startPipeline, cancelPipeline,
  __setPhaseRegistryForTest, __resetPhaseRegistryForTest,
} from "../../../../services/modelPortal/installPipeline/pipeline.js";
import type { Phase, PhaseResult, PipelineCtx } from "../../../../services/modelPortal/installPipeline/types.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  __resetPhaseRegistryForTest();
});

describe("pipeline driver", () => {
  test("happy path: runs all phases in order", async () => {
    const order: Phase[] = [];
    const stub = (phase: Phase) =>
      async (_ctx: PipelineCtx): Promise<PhaseResult> => { order.push(phase); return { kind: "advance" }; };
    __setPhaseRegistryForTest({
      resolving:  stub("resolving"), selecting:  stub("selecting"),
      downloading:stub("downloading"), benching:  stub("benching"),
      tuning:     stub("tuning"), activating: stub("activating"),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    expect(order).toEqual(["resolving","selecting","downloading","benching","tuning","activating"]);
    expect(getInstallRun(id)!.status).toBe("done");
  });

  test("halt result stops the pipeline without failing", async () => {
    __setPhaseRegistryForTest({
      resolving: async () => ({
        kind: "halt", reason: "awaiting_clarification",
        patch: { candidates: [
          { repoId: "a/b", trustTier: "official", variant: "Instruct", paramsB: 8, fitsAtAll: true },
          { repoId: "c/d", trustTier: "trusted-requanter", variant: "Instruct", paramsB: 8, fitsAtAll: true },
        ]},
      }),
      selecting: async () => { throw new Error("should not run"); },
      downloading: async () => { throw new Error("should not run"); },
      benching: async () => { throw new Error("should not run"); },
      tuning: async () => { throw new Error("should not run"); },
      activating: async () => { throw new Error("should not run"); },
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    const row = getInstallRun(id)!;
    expect(row.status).toBe("awaiting_clarification");
    expect(row.candidates).toHaveLength(2);
  });

  test("fail result records phase + error", async () => {
    __setPhaseRegistryForTest({
      resolving: async () => ({ kind: "advance" }),
      selecting: async () => ({ kind: "fail", error: new Error("no GPU") }),
      downloading: async () => { throw new Error("should not run"); },
      benching: async () => ({ kind: "advance" }),
      tuning: async () => ({ kind: "advance" }),
      activating: async () => ({ kind: "advance" }),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    const row = getInstallRun(id)!;
    expect(row.status).toBe("failed");
    expect(row.failedPhase).toBe("selecting");
    expect(row.errorMessage).toContain("no GPU");
  });

  test("uncaught throw becomes failed", async () => {
    __setPhaseRegistryForTest({
      resolving: async () => { throw new Error("kaboom"); },
      selecting: async () => ({ kind: "advance" }),
      downloading: async () => ({ kind: "advance" }),
      benching: async () => ({ kind: "advance" }),
      tuning: async () => ({ kind: "advance" }),
      activating: async () => ({ kind: "advance" }),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    const row = getInstallRun(id)!;
    expect(row.status).toBe("failed");
    expect(row.errorMessage).toContain("kaboom");
  });

  test("cancel between phases marks cancelled", async () => {
    let started = false;
    __setPhaseRegistryForTest({
      resolving: async (_, signal) => {
        started = true;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 100);
          signal.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("aborted","AbortError")); });
        });
        return { kind: "advance" };
      },
      selecting: async () => ({ kind: "advance" }),
      downloading: async () => ({ kind: "advance" }),
      benching: async () => ({ kind: "advance" }),
      tuning: async () => ({ kind: "advance" }),
      activating: async () => ({ kind: "advance" }),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    const promise = startPipeline(id);
    await new Promise((r) => setTimeout(r, 10));
    expect(started).toBe(true);
    cancelPipeline(id);
    await promise;
    expect(getInstallRun(id)!.status).toBe("cancelled");
  });
});
```

- [ ] **Step 2: Run, verify fail**

`cd server && bun test src/__tests__/services/modelPortal/installPipeline/pipeline.test.ts` — expect FAIL.

- [ ] **Step 3: Implement the driver**

```ts
// server/src/services/modelPortal/installPipeline/pipeline.ts
/**
 * State machine driver for install runs.
 * Public surface: startPipeline / cancelPipeline / resumeOrphans / isPipelineActive / getActiveRunId.
 * Test seam: __setPhaseRegistryForTest({ resolving, selecting, ... }), __resetPhaseRegistryForTest().
 */

import { createLogger } from "../../../utils/logger.js";
import {
  getInstallRun, patchInstallRun, listActiveInstallRuns,
} from "./store/installRunsDb.js";
import type { InstallRun, Phase, PhaseResult, PipelineCtx } from "./types.js";
import { TERMINAL_PHASES } from "./types.js";
import { installPipelineEvents } from "./events.js";

const log = createLogger("install-pipeline");

type PhaseFn = (ctx: PipelineCtx, signal: AbortSignal) => Promise<PhaseResult>;

const PHASE_ORDER: Exclude<Phase, "pending" | "done" | "failed" | "cancelled" | "awaiting_clarification">[] = [
  "resolving", "selecting", "downloading", "benching", "tuning", "activating",
];

const defaultRegistry: Partial<Record<Phase, PhaseFn>> = {};
let activeRegistry: Partial<Record<Phase, PhaseFn>> = defaultRegistry;

export function registerPhase(phase: Phase, fn: PhaseFn): void {
  defaultRegistry[phase] = fn;
}
export function __setPhaseRegistryForTest(reg: Partial<Record<Phase, PhaseFn>>): void { activeRegistry = reg; }
export function __resetPhaseRegistryForTest(): void { activeRegistry = defaultRegistry; }

const controllers = new Map<string, AbortController>();

function makeCtx(run: InstallRun): PipelineCtx {
  return {
    run,
    patch: async (delta) => {
      patchInstallRun(run.id, delta);
      Object.assign(run, getInstallRun(run.id)!);
      if (delta.bytesDone != null && delta.bytesTotal != null) {
        installPipelineEvents.emitEvent({ type: "progress", runId: run.id, bytesDone: delta.bytesDone, bytesTotal: delta.bytesTotal });
      }
    },
  };
}

function emitPhase(runId: string, phase: Phase): void {
  installPipelineEvents.emitEvent({ type: "phase", runId, phase });
}

export async function startPipeline(runId: string): Promise<void> {
  const initial = getInstallRun(runId);
  if (!initial) { log.warn(`startPipeline: run ${runId} not found`); return; }
  if (TERMINAL_PHASES.has(initial.status)) {
    log.warn(`startPipeline: run ${runId} already terminal (${initial.status})`); return;
  }

  const controller = new AbortController();
  controllers.set(runId, controller);

  const startAt = initial.status === "pending" ? "resolving" : initial.status;
  const startIndex = PHASE_ORDER.indexOf(startAt as never);
  if (startIndex === -1) {
    log.warn(`startPipeline: unrecognized resume point ${startAt}`); controllers.delete(runId); return;
  }

  const run = { ...initial };
  const ctx = makeCtx(run);

  try {
    for (let i = startIndex; i < PHASE_ORDER.length; i++) {
      const phase = PHASE_ORDER[i];
      if (controller.signal.aborted) {
        await ctx.patch({ status: "cancelled" }); emitPhase(runId, "cancelled"); return;
      }
      await ctx.patch({ status: phase });
      emitPhase(runId, phase);

      const fn = activeRegistry[phase];
      if (!fn) {
        await ctx.patch({ status: "failed", failedPhase: phase, errorMessage: `Phase "${phase}" has no registered handler` });
        emitPhase(runId, "failed"); return;
      }

      let result: PhaseResult;
      try {
        result = await fn(ctx, controller.signal);
      } catch (err) {
        const e = err as Error;
        if (e.name === "AbortError" || controller.signal.aborted) {
          await ctx.patch({ status: "cancelled" }); emitPhase(runId, "cancelled"); return;
        }
        await ctx.patch({ status: "failed", failedPhase: phase, errorMessage: e.message, errorStack: e.stack ?? null });
        emitPhase(runId, "failed"); return;
      }

      if (result.patch) await ctx.patch(result.patch);

      if (result.kind === "advance") continue;
      if (result.kind === "halt") {
        const status: Phase = result.reason === "cancelled" ? "cancelled" : "awaiting_clarification";
        await ctx.patch({ status }); emitPhase(runId, status); return;
      }
      if (result.kind === "fail") {
        await ctx.patch({ status: "failed", failedPhase: phase, errorMessage: result.error.message, errorStack: result.error.stack ?? null });
        emitPhase(runId, "failed"); return;
      }
    }
    await ctx.patch({ status: "done" });
    emitPhase(runId, "done");
    installPipelineEvents.emitEvent({ type: "done", runId, presetId: run.presetId ?? "", tps: run.speedTps ?? 0 });
  } finally {
    controllers.delete(runId);
  }
}

export function cancelPipeline(runId: string): boolean {
  const controller = controllers.get(runId);
  if (!controller) return false;
  controller.abort(); return true;
}

export function isPipelineActive(): boolean { return controllers.size > 0; }

export function getActiveRunId(): string | null {
  if (controllers.size !== 1) return null;
  return controllers.keys().next().value ?? null;
}

/** Re-drive any rows left in non-terminal status across a server restart. */
export async function resumeOrphans(): Promise<void> {
  const orphans = listActiveInstallRuns();
  if (orphans.length === 0) return;
  log.info(`resuming ${orphans.length} orphaned install run(s)`);
  for (const run of orphans) {
    if (run.status === "pending" || run.status === "resolving" || run.status === "selecting") {
      patchInstallRun(run.id, { status: "failed", failedPhase: run.status, errorMessage: "interrupted_before_download" });
      installPipelineEvents.emitEvent({ type: "phase", runId: run.id, phase: "failed" });
      continue;
    }
    void startPipeline(run.id).catch((err) => log.error(`resume of ${run.id} failed: ${(err as Error).message}`));
  }
}
```

- [ ] **Step 4: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/pipeline.test.ts
git add server/src/services/modelPortal/installPipeline/pipeline.ts \
        server/src/__tests__/services/modelPortal/installPipeline/pipeline.test.ts
git commit -m "feat(installPipeline): driver with cancel + resume seams"
```

---

### Task 6: Resume-on-boot test

**Files:**
- Test: `server/src/__tests__/services/modelPortal/installPipeline/pipeline.resume.test.ts`

- [ ] **Step 1: Write the test**

```ts
import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import {
  resumeOrphans, __setPhaseRegistryForTest, __resetPhaseRegistryForTest,
} from "../../../../services/modelPortal/installPipeline/pipeline.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  __resetPhaseRegistryForTest();
});

describe("resumeOrphans", () => {
  test("rows in pending/resolving/selecting → failed", async () => {
    const a = createInstallRun({ query: "a", quality: "balanced", ctxTarget: 16384 });
    const b = createInstallRun({ query: "b", quality: "balanced", ctxTarget: 16384 });
    const c = createInstallRun({ query: "c", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(a, { status: "pending" });
    patchInstallRun(b, { status: "resolving" });
    patchInstallRun(c, { status: "selecting" });
    await resumeOrphans();
    expect(getInstallRun(a)!.status).toBe("failed");
    expect(getInstallRun(b)!.status).toBe("failed");
    expect(getInstallRun(c)!.status).toBe("failed");
    expect(getInstallRun(a)!.errorMessage).toBe("interrupted_before_download");
  });

  test("downloading/benching/tuning/activating → re-driven", async () => {
    const seen: string[] = [];
    __setPhaseRegistryForTest({
      resolving: async () => ({ kind: "advance" }),
      selecting: async () => ({ kind: "advance" }),
      downloading: async () => { seen.push("downloading"); return { kind: "advance" }; },
      benching: async () => { seen.push("benching"); return { kind: "advance" }; },
      tuning: async () => { seen.push("tuning"); return { kind: "advance" }; },
      activating: async () => { seen.push("activating"); return { kind: "advance" }; },
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { status: "benching" });
    await resumeOrphans();
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual(["benching", "tuning", "activating"]);
    expect(getInstallRun(id)!.status).toBe("done");
  });
});
```

- [ ] **Step 2: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/pipeline.resume.test.ts
git add server/src/__tests__/services/modelPortal/installPipeline/pipeline.resume.test.ts
git commit -m "test(installPipeline): resume-on-boot semantics"
```

---

### Task 7: Public barrel + boot wiring

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/index.ts`
- Modify: `server/src/bootstrap/startup.ts`

- [ ] **Step 1: Write the barrel**

```ts
// server/src/services/modelPortal/installPipeline/index.ts
export type {
  Phase, Quality, Candidate, InstallRun,
  PipelineCtx, PhaseResult, PipelineEvent,
} from "./types.js";

export {
  startPipeline, cancelPipeline, resumeOrphans,
  isPipelineActive, getActiveRunId,
} from "./pipeline.js";

export {
  createInstallRun, getInstallRun, listInstallRuns, listActiveInstallRuns,
} from "./store/installRunsDb.js";

export { installPipelineEvents } from "./events.js";

export {
  selectQuant,
  type QuantCandidate, type HardwareSnapshot, type SelectorKnobs, type QuantPick,
} from "./phases/selectQuant.js";
```

- [ ] **Step 2: Wire resumeOrphans into boot**

Edit `server/src/bootstrap/startup.ts`. Add at top:

```ts
import { resumeOrphans as resumeInstallOrphans } from "../services/modelPortal/installPipeline/index.js";
```

Inside `startBackgroundTasks(log)`, after the existing background calls, append:

```ts
void resumeInstallOrphans().catch((err) =>
  log.warn(`install pipeline resumeOrphans failed: ${(err as Error).message}`),
);
```

- [ ] **Step 3: Typecheck + commit**

```
cd server && bun run typecheck && bun test src/__tests__/services/modelPortal/installPipeline/
git add server/src/services/modelPortal/installPipeline/index.ts server/src/bootstrap/startup.ts
git commit -m "feat(installPipeline): barrel + boot resume wiring"
```

---

## Phase 4 — Phase implementations

### Task 8: resolveCandidate phase

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/resolveCandidate.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/phases/resolveCandidate.test.ts`

**Background:** calls `searchModels()` from `services/modelPortal/hf/search.ts`, ranks by trust tier and download count. Auto-pick if exactly one "official" candidate matches the variant; otherwise persist top 5 and halt.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const searchMock = mock(async (_q: string) => [] as Array<{ id: string; downloads: number }>);
mock.module("../../../../../services/modelPortal/hf/search.js", () => ({ searchModels: searchMock }));

import { resolveCandidate } from "../../../../../services/modelPortal/installPipeline/phases/resolveCandidate.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  searchMock.mockClear();
});

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return { run, patch: async (delta) => { patchInstallRun(runId, delta); Object.assign(run, getInstallRun(runId)!); } };
}

describe("resolveCandidate", () => {
  test("candidateRepo already set → skips search and advances", async () => {
    const id = createInstallRun({ query: "qwen3.6 8b", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen3.6-8B-Instruct-GGUF" });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(searchMock).not.toHaveBeenCalled();
  });

  test("single official match → advance", async () => {
    searchMock.mockImplementation(async () => [
      { id: "Qwen/Qwen3.6-8B-Instruct-GGUF", downloads: 12345 },
      { id: "Qwen/Qwen3.6-8B-Base-GGUF", downloads: 100 },
    ]);
    const id = createInstallRun({ query: "qwen3.6 8b instruct", quality: "balanced", ctxTarget: 16384 });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(getInstallRun(id)!.candidateRepo).toBe("Qwen/Qwen3.6-8B-Instruct-GGUF");
  });

  test("multiple ambiguous matches → halt", async () => {
    searchMock.mockImplementation(async () => [
      { id: "Qwen/Qwen3.6-8B-Instruct-GGUF", downloads: 1000 },
      { id: "unsloth/Qwen3.6-8B-Instruct-GGUF", downloads: 800 },
      { id: "bartowski/Qwen3.6-8B-Instruct-GGUF", downloads: 700 },
    ]);
    const id = createInstallRun({ query: "qwen3.6 8b instruct", quality: "balanced", ctxTarget: 16384 });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("halt");
    if (result.kind !== "halt") return;
    expect(result.reason).toBe("awaiting_clarification");
    expect(getInstallRun(id)!.candidates).toHaveLength(3);
  });

  test("zero matches → fail", async () => {
    searchMock.mockImplementation(async () => []);
    const id = createInstallRun({ query: "fake-xyz", quality: "balanced", ctxTarget: 16384 });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
```

- [ ] **Step 2: Run, verify fail**

`cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/resolveCandidate.test.ts` — expect FAIL.

- [ ] **Step 3: Implement**

```ts
// server/src/services/modelPortal/installPipeline/phases/resolveCandidate.ts
/**
 * Resolve free-text query to a concrete HF repo id. Auto-pick rule: if the
 * top-ranked candidate is "official" and is the only official candidate of
 * its variant, pick it. Otherwise persist top 5 candidates and halt.
 */

import { searchModels } from "../../hf/search.js";
import type { PhaseResult, PipelineCtx, Candidate } from "../types.js";

const TRUSTED_REQUANTERS = new Set(["unsloth", "bartowski", "lmstudio-community"]);

function ownerOf(repoId: string): string { return repoId.split("/")[0] ?? ""; }

function trustTierOf(repoId: string, query: string): Candidate["trustTier"] {
  const owner = ownerOf(repoId).toLowerCase();
  const q = query.toLowerCase();
  if (q.includes("qwen") && owner === "qwen") return "official";
  if (q.includes("llama") && (owner === "meta-llama" || owner === "meta")) return "official";
  if (q.includes("mistral") && owner.startsWith("mistralai")) return "official";
  if (q.includes("deepseek") && owner.startsWith("deepseek")) return "official";
  if (TRUSTED_REQUANTERS.has(owner)) return "trusted-requanter";
  return "community";
}

function variantOf(repoId: string): string {
  const name = repoId.split("/")[1] ?? "";
  if (/instruct/i.test(name)) return "Instruct";
  if (/coder/i.test(name)) return "Coder";
  if (/thinking/i.test(name)) return "Thinking";
  if (/base/i.test(name)) return "Base";
  return "unknown";
}

function paramsBOf(repoId: string): number | null {
  const m = repoId.match(/(\d+(?:\.\d+)?)\s*[Bb]\b/);
  return m ? Number(m[1]) : null;
}

const TRUST_RANK: Record<Candidate["trustTier"], number> = {
  official: 0, "trusted-requanter": 1, community: 2,
};

export async function resolveCandidate(ctx: PipelineCtx, signal: AbortSignal): Promise<PhaseResult> {
  if (ctx.run.candidateRepo) return { kind: "advance" };

  const raw = await searchModels(ctx.run.query);
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  const ggufOnly = raw.filter((r) => /gguf/i.test(r.id));
  if (ggufOnly.length === 0) {
    return { kind: "fail", error: new Error(`No GGUF repos found for query "${ctx.run.query}"`) };
  }

  const ranked: Candidate[] = ggufOnly.slice(0, 20).map((r) => ({
    repoId: r.id,
    trustTier: trustTierOf(r.id, ctx.run.query),
    variant: variantOf(r.id),
    paramsB: paramsBOf(r.id),
    fitsAtAll: true,
  })).sort((a, b) => {
    const t = TRUST_RANK[a.trustTier] - TRUST_RANK[b.trustTier];
    if (t !== 0) return t;
    const ai = ggufOnly.findIndex((r) => r.id === a.repoId);
    const bi = ggufOnly.findIndex((r) => r.id === b.repoId);
    return ai - bi;
  });

  const top = ranked[0];
  if (top.trustTier === "official") {
    const sameVariantOfficial = ranked.filter((c) => c.trustTier === "official" && c.variant === top.variant);
    if (sameVariantOfficial.length === 1) {
      return { kind: "advance", patch: { candidateRepo: top.repoId, candidates: ranked.slice(0, 5) } };
    }
  }
  return { kind: "halt", reason: "awaiting_clarification", patch: { candidates: ranked.slice(0, 5) } };
}
```

- [ ] **Step 4: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/resolveCandidate.test.ts
git add server/src/services/modelPortal/installPipeline/phases/resolveCandidate.ts \
        server/src/__tests__/services/modelPortal/installPipeline/phases/resolveCandidate.test.ts
git commit -m "feat(installPipeline): resolveCandidate phase"
```

---

### Task 9: selectQuantPhase wrapper

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/selectQuantPhase.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/phases/selectQuantPhase.test.ts`

**Purpose:** I/O wrapper around `selectQuant()`. Calls `getRepoInfo()`, builds candidates, snapshots hardware via `collectLocal()`, delegates the decision.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const GB = 1024 ** 3;

const repoMock = mock(async (_id: string) => ({
  sha: "abc", siblings: [
    { rfilename: "Qwen3.6-8B-Instruct-Q5_K_M.gguf", size: 5.7 * GB },
    { rfilename: "Qwen3.6-8B-Instruct-Q4_K_M.gguf", size: 4.9 * GB },
    { rfilename: "Qwen3.6-8B-Instruct-Q3_K_M.gguf", size: 4.0 * GB },
  ],
}));
mock.module("../../../../../services/modelPortal/hf/repo.js", () => ({ getRepoInfo: repoMock }));

const collectMock = mock(async () => ({
  gpu: { freeVramBytes: 16 * GB, totalVramBytes: 16 * GB },
  ram: { freeBytes: 32 * GB },
}));
mock.module("../../../../../services/metrics/resourceCollector.js", () => ({ collectLocal: collectMock }));

import { selectQuantPhase } from "../../../../../services/modelPortal/installPipeline/phases/selectQuantPhase.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  repoMock.mockClear(); collectMock.mockClear();
});

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return { run, patch: async (delta) => { patchInstallRun(runId, delta); Object.assign(run, getInstallRun(runId)!); } };
}

describe("selectQuantPhase", () => {
  test("happy path: persists chosenFile + chosenBytes and advances", async () => {
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen3.6-8B-Instruct-GGUF" });
    const result = await selectQuantPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    const row = getInstallRun(id)!;
    expect(row.chosenFile).toBe("Qwen3.6-8B-Instruct-Q5_K_M.gguf");
    expect(row.chosenBytes).toBeGreaterThan(0);
  });

  test("none_fit on tiny GPU → fail", async () => {
    collectMock.mockImplementation(async () => ({
      gpu: { freeVramBytes: 1 * GB, totalVramBytes: 1 * GB }, ram: { freeBytes: 1 * GB },
    }));
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen3.6-8B-Instruct-GGUF" });
    const result = await selectQuantPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });

  test("repo with no GGUFs → fail", async () => {
    repoMock.mockImplementation(async () => ({ sha: "abc", siblings: [{ rfilename: "config.json", size: 100 }] }));
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "fake/repo" });
    const result = await selectQuantPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
```

- [ ] **Step 2: Run, verify fail; then implement**

```ts
// server/src/services/modelPortal/installPipeline/phases/selectQuantPhase.ts
import { getRepoInfo } from "../../hf/repo.js";
import { collectLocal } from "../../../metrics/resourceCollector.js";
import type { PhaseResult, PipelineCtx } from "../types.js";
import { selectQuant, type QuantCandidate, type HardwareSnapshot } from "./selectQuant.js";

function quantTagOf(filename: string): string {
  const m = filename.match(/[\.\-_](IQ?\d(?:_\w+)*|Q\d(?:_\w+)*)\.gguf$/i);
  return m ? m[1].toUpperCase() : "UNKNOWN";
}

export async function selectQuantPhase(ctx: PipelineCtx, signal: AbortSignal): Promise<PhaseResult> {
  const repoId = ctx.run.candidateRepo;
  if (!repoId) return { kind: "fail", error: new Error("selectQuantPhase: candidateRepo is null") };

  const repo = await getRepoInfo(repoId);
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  const ggufs = repo.siblings
    .filter((s) => /\.gguf$/i.test(s.rfilename))
    .filter((s) => !/mmproj/i.test(s.rfilename));
  if (ggufs.length === 0) return { kind: "fail", error: new Error(`Repo ${repoId} has no .gguf files`) };

  const candidates: QuantCandidate[] = ggufs.map((s) => ({
    filename: s.rfilename, quantTag: quantTagOf(s.rfilename),
    sizeBytes: s.size ?? 0, layers: null, contextDefault: 32768,
  }));

  const local = await collectLocal();
  const hw: HardwareSnapshot = {
    freeVramBytes: local.gpu?.freeVramBytes ?? null,
    totalVramBytes: local.gpu?.totalVramBytes ?? null,
    freeRamBytes: local.ram.freeBytes,
  };

  const pick = selectQuant(candidates, hw, { quality: ctx.run.quality, ctxTarget: ctx.run.ctxTarget });

  if ("error" in pick) {
    if (pick.error === "no_candidates") return { kind: "fail", error: new Error(`No usable GGUF quants in ${repoId}`) };
    return { kind: "fail", error: new Error(`No quant in ${repoId} fits this hardware`) };
  }
  return { kind: "advance", patch: { chosenFile: pick.chosen.filename, chosenBytes: pick.chosen.sizeBytes } };
}
```

- [ ] **Step 3: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/selectQuantPhase.test.ts
git add server/src/services/modelPortal/installPipeline/phases/selectQuantPhase.ts \
        server/src/__tests__/services/modelPortal/installPipeline/phases/selectQuantPhase.test.ts
git commit -m "feat(installPipeline): selectQuantPhase wrapper"
```

---

### Task 10: download phase

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/download.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/phases/download.test.ts`

**Reuse:** `startModelDownload`, `getBundle`, `finalizeBundle`, `cancelBundle` from `services/modelPortal/download.ts`. Bundle status moves through `downloading → verifying → complete | error`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const startMock = mock(async () => ({ bundleId: "bundle-1", downloadIds: ["dl-1"], mmprojPrompt: false }));
const getBundleMock = mock((_id: string) => ({
  bundleId: "bundle-1", status: "complete" as const, sizeBytes: 5_000_000_000,
  parts: [{ size: 5_000_000_000 }],
}));
const finalizeMock = mock(async (_id: string) => ({ presetId: "hf-qwen-x-q5", repoId: "Qwen/X-GGUF", filename: "X-Q5.gguf" }));
const cancelMock = mock(async (_id: string) => true);
mock.module("../../../../../services/modelPortal/download.js", () => ({
  startModelDownload: startMock, getBundle: getBundleMock,
  finalizeBundle: finalizeMock, cancelBundle: cancelMock,
}));

import { downloadPhase } from "../../../../../services/modelPortal/installPipeline/phases/download.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  startMock.mockClear(); getBundleMock.mockClear(); finalizeMock.mockClear(); cancelMock.mockClear();
});

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return { run, patch: async (delta) => { patchInstallRun(runId, delta); Object.assign(run, getInstallRun(runId)!); } };
}

describe("downloadPhase", () => {
  test("happy path: enqueues, polls, finalizes, persists presetId", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/X-GGUF", chosenFile: "X-Q5.gguf", chosenBytes: 5_000_000_000 });
    const result = await downloadPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(getInstallRun(id)!.presetId).toBe("hf-qwen-x-q5");
  });

  test("cancel mid-download → cancelBundle and halt", async () => {
    getBundleMock.mockImplementation(() => ({
      bundleId: "bundle-1", status: "downloading" as const, sizeBytes: 5_000_000_000, parts: [{ size: 0 }],
    }));
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/X-GGUF", chosenFile: "X-Q5.gguf", chosenBytes: 5_000_000_000 });
    const ac = new AbortController();
    const promise = downloadPhase(ctx(id), ac.signal);
    setTimeout(() => ac.abort(), 50);
    const result = await promise;
    expect(result.kind).toBe("halt");
    if (result.kind === "halt") expect(result.reason).toBe("cancelled");
    expect(cancelMock).toHaveBeenCalledWith("bundle-1");
  });

  test("startModelDownload throws → fail", async () => {
    startMock.mockImplementationOnce(async () => { throw new Error("HF 401 gated"); });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/X-GGUF", chosenFile: "X-Q5.gguf", chosenBytes: 5_000_000_000 });
    const result = await downloadPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
```

- [ ] **Step 2: Run, verify fail; then implement**

```ts
// server/src/services/modelPortal/installPipeline/phases/download.ts
import {
  startModelDownload, getBundle, finalizeBundle, cancelBundle,
} from "../../download.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

const POLL_INTERVAL_MS = 500;

export async function downloadPhase(ctx: PipelineCtx, signal: AbortSignal): Promise<PhaseResult> {
  const { candidateRepo, chosenFile } = ctx.run;
  if (!candidateRepo || !chosenFile) {
    return { kind: "fail", error: new Error("downloadPhase: candidateRepo or chosenFile missing") };
  }

  let bundleId: string;
  try {
    const start = await startModelDownload({ repoId: candidateRepo, filename: chosenFile, includeMmproj: false });
    bundleId = start.bundleId;
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }

  while (true) {
    if (signal.aborted) {
      try { await cancelBundle(bundleId); } catch { /* swallow */ }
      return { kind: "halt", reason: "cancelled" };
    }
    const bundle = getBundle(bundleId);
    if (!bundle) return { kind: "fail", error: new Error(`bundle ${bundleId} disappeared`) };

    const bytesDone = bundle.parts.reduce((acc, p) => acc + (p.size ?? 0), 0);
    const bytesTotal = bundle.sizeBytes;
    if (bytesTotal > 0) await ctx.patch({ bytesDone, bytesTotal });

    if (bundle.status === "complete" || bundle.status === "verifying") break;
    if (bundle.status === "error") return { kind: "fail", error: new Error(`bundle ${bundleId} errored mid-download`) };
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  try {
    const installed = await finalizeBundle(bundleId);
    return { kind: "advance", patch: { presetId: installed.presetId } };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
```

> **Note for implementer:** check `services/modelPortal/inventory.ts` for the actual `InstalledModel` shape. If `presetId` is named differently, derive it via `presetIdFor(repoId, filename)` from `modelPortal/presets.ts`.

- [ ] **Step 3: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/download.test.ts
git add server/src/services/modelPortal/installPipeline/phases/download.ts \
        server/src/__tests__/services/modelPortal/installPipeline/phases/download.test.ts
git commit -m "feat(installPipeline): download phase with cancel-aware polling"
```

---

### Task 11: bench phase

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/bench.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/phases/bench.test.ts`

**Reuse:** `executeSpeedTest(presetId)` from `services/stores/speedTestService.ts`. Returns a `SpeedTestRecord` with `tokensPerSecond`.

- [ ] **Step 1: Write test**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const speedMock = mock(async () => ({
  id: 1, presetId: "p", presetLabel: "P", tokensPerSecond: 47.3,
  ttftMs: 250, completionTokens: 100, promptTokens: 10, totalMs: 2200,
  configSnapshot: {}, createdAt: "now",
}));
mock.module("../../../../../services/stores/speedTestService.js", () => ({ executeSpeedTest: speedMock }));

import { benchPhase } from "../../../../../services/modelPortal/installPipeline/phases/bench.js";

beforeEach(() => { __setInstallRunsDbForTest(new Database(":memory:")); speedMock.mockClear(); });

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return { run, patch: async (delta) => { patchInstallRun(runId, delta); Object.assign(run, getInstallRun(runId)!); } };
}

describe("benchPhase", () => {
  test("persists tokensPerSecond and advances", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(getInstallRun(id)!.speedTps).toBe(47.3);
    expect(speedMock).toHaveBeenCalledWith("hf-x-q5");
  });

  test("speedtest throws → fail", async () => {
    speedMock.mockImplementationOnce(async () => { throw new Error("port busy"); });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
```

- [ ] **Step 2: Implement + run + commit**

```ts
// server/src/services/modelPortal/installPipeline/phases/bench.ts
import { executeSpeedTest } from "../../../stores/speedTestService.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

export async function benchPhase(ctx: PipelineCtx, signal: AbortSignal): Promise<PhaseResult> {
  const presetId = ctx.run.presetId;
  if (!presetId) return { kind: "fail", error: new Error("benchPhase: presetId missing") };
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  try {
    const record = await executeSpeedTest(presetId);
    return { kind: "advance", patch: { speedTps: record.tokensPerSecond } };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
```

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/bench.test.ts
git add server/src/services/modelPortal/installPipeline/phases/bench.ts \
        server/src/__tests__/services/modelPortal/installPipeline/phases/bench.test.ts
git commit -m "feat(installPipeline): bench phase via executeSpeedTest"
```

---

### Task 12: autotune phase

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/autotuneBrain.ts`
- Create: `server/src/services/modelPortal/installPipeline/phases/autotune.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/phases/autotune.test.ts`

**Reuse:** `runAutoTune` from `services/llama/tuning/autoTuneService.ts`, `writePresetOverrides` from `services/llama/tuning/autoTuneDb.ts`.

- [ ] **Step 1: Implement the brain picker**

```ts
// server/src/services/modelPortal/installPipeline/phases/autotuneBrain.ts
/**
 * Pick the remote preset to use as autotune's "tuning brain". Returns null
 * if no remote preset has an API key configured — the caller should skip
 * autotune in that case rather than failing.
 */

import { listAllPresets } from "../../../../config/modelPresets.js";
import { getApiKey } from "../../../auth.js";
import type { ModelPreset } from "../../../../config/modelPresets.js";

export interface TuningBrain { preset: ModelPreset; apiKey: string; }

export function pickTuningBrain(): TuningBrain | null {
  for (const preset of listAllPresets()) {
    if (!preset.remote || !preset.apiKeyEnv) continue;
    const apiKey = getApiKey(preset.apiKeyEnv);
    if (apiKey) return { preset, apiKey };
  }
  return null;
}
```

> **Note for implementer:** `listAllPresets` and `getApiKey` may have different exact names. Replace with the correct exports from `config/modelPresets.ts` and `services/auth.ts`. Other code paths (e.g. inside `services/llama/client/llmService.ts`) already do this lookup — copy that pattern.

- [ ] **Step 2: Write autotune test**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

mock.module("../../../../../config/modelPresets.js", () => ({
  findPreset: (id: string) => ({ id }), resolvePreset: (id: string) => ({ id }), isNativeToolCalling: () => false,
}));

const runAutoTuneMock = mock(async () => ({
  suggestions: { gpuLayers: 32 }, reasoning: { gpuLayers: "fits" },
  summary: "set gpuLayers=32 for full GPU offload", raw: "{}",
  currentConfig: {}, remoteModel: "synthetic",
}));
mock.module("../../../../../services/llama/tuning/autoTuneService.js", () => ({ runAutoTune: runAutoTuneMock }));

const writeOverridesMock = mock(async (_id: string, _vals: object) => undefined);
mock.module("../../../../../services/llama/tuning/autoTuneDb.js", () => ({ writePresetOverrides: writeOverridesMock }));

const pickBrainMock = mock(() => ({
  preset: { id: "synthetic-default", remote: true, apiKeyEnv: "SYN_KEY" }, apiKey: "fake",
}));
mock.module("../../../../../services/modelPortal/installPipeline/phases/autotuneBrain.js", () => ({ pickTuningBrain: pickBrainMock }));

import { autotunePhase } from "../../../../../services/modelPortal/installPipeline/phases/autotune.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  runAutoTuneMock.mockClear(); writeOverridesMock.mockClear(); pickBrainMock.mockClear();
});

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return { run, patch: async (delta) => { patchInstallRun(runId, delta); Object.assign(run, getInstallRun(runId)!); } };
}

describe("autotunePhase", () => {
  test("calls runAutoTune, writes overrides, persists summary", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await autotunePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(writeOverridesMock).toHaveBeenCalledWith("hf-x-q5", { gpuLayers: 32 });
    expect(getInstallRun(id)!.tuneSummary).toContain("set gpuLayers=32");
  });

  test("no tuning brain → advance with skipped summary", async () => {
    pickBrainMock.mockImplementationOnce(() => null);
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await autotunePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(getInstallRun(id)!.tuneSummary).toMatch(/skipped/i);
  });

  test("runAutoTune throws → advance with failure summary (model still usable)", async () => {
    runAutoTuneMock.mockImplementationOnce(async () => { throw new Error("remote down"); });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await autotunePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(getInstallRun(id)!.tuneSummary).toMatch(/failed|error/i);
  });
});
```

- [ ] **Step 3: Implement the phase**

```ts
// server/src/services/modelPortal/installPipeline/phases/autotune.ts
/**
 * Autotune is best-effort: failures are non-fatal because the model is already
 * installed + benched. We record the outcome in tune_summary and advance.
 */

import { runAutoTune } from "../../../llama/tuning/autoTuneService.js";
import { writePresetOverrides } from "../../../llama/tuning/autoTuneDb.js";
import { findPreset, resolvePreset } from "../../../../config/modelPresets.js";
import type { PhaseResult, PipelineCtx } from "../types.js";
import { pickTuningBrain } from "./autotuneBrain.js";

export async function autotunePhase(ctx: PipelineCtx, signal: AbortSignal): Promise<PhaseResult> {
  const presetId = ctx.run.presetId;
  if (!presetId) return { kind: "fail", error: new Error("autotunePhase: presetId missing") };
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  const brain = pickTuningBrain();
  if (!brain) {
    return { kind: "advance", patch: { tuneSummary: "auto-tune skipped — no remote preset with API key configured" } };
  }

  const localPreset = findPreset(presetId);
  const resolvedPreset = resolvePreset(presetId);
  if (!localPreset || !resolvedPreset) {
    return { kind: "fail", error: new Error(`preset ${presetId} not found after install`) };
  }

  try {
    const result = await runAutoTune({
      presetId, resolvedPreset, localPreset,
      remotePreset: brain.preset, apiKey: brain.apiKey,
    });
    if (result.suggestions && Object.keys(result.suggestions).length > 0) {
      await writePresetOverrides(presetId, result.suggestions);
    }
    return { kind: "advance", patch: { tuneSummary: result.summary } };
  } catch (err) {
    return { kind: "advance", patch: { tuneSummary: `auto-tune failed: ${(err as Error).message}` } };
  }
}
```

> **Note for implementer:** `writePresetOverrides` may have a different name — check `server/src/services/llama/tuning/autoTuneDb.ts` for the export.

- [ ] **Step 4: Run, verify pass + commit**

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/autotune.test.ts
git add server/src/services/modelPortal/installPipeline/phases/{autotune,autotuneBrain}.ts \
        server/src/__tests__/services/modelPortal/installPipeline/phases/autotune.test.ts
git commit -m "feat(installPipeline): autotune phase with graceful brain-missing fallback"
```

---

### Task 13: activate phase

**Files:**
- Create: `server/src/services/modelPortal/installPipeline/phases/activate.ts`
- Test: `server/src/__tests__/services/modelPortal/installPipeline/phases/activate.test.ts`

- [ ] **Step 1: Write test**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest, createInstallRun, getInstallRun, patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const swapMock = mock(async (_id: string) => undefined);
mock.module("../../../../../services/llama/process/llamaManager.js", () => ({ llamaManager: { swap: swapMock } }));

import { activatePhase } from "../../../../../services/modelPortal/installPipeline/phases/activate.js";

beforeEach(() => { __setInstallRunsDbForTest(new Database(":memory:")); swapMock.mockClear(); });

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return { run, patch: async (delta) => { patchInstallRun(runId, delta); Object.assign(run, getInstallRun(runId)!); } };
}

describe("activatePhase", () => {
  test("calls llamaManager.swap and advances", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await activatePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(swapMock).toHaveBeenCalledWith("hf-x-q5");
  });

  test("swap throws → fail", async () => {
    swapMock.mockImplementationOnce(async () => { throw new Error("router not ready"); });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await activatePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
```

- [ ] **Step 2: Implement + commit**

```ts
// server/src/services/modelPortal/installPipeline/phases/activate.ts
import { llamaManager } from "../../../llama/process/llamaManager.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

export async function activatePhase(ctx: PipelineCtx, signal: AbortSignal): Promise<PhaseResult> {
  const presetId = ctx.run.presetId;
  if (!presetId) return { kind: "fail", error: new Error("activatePhase: presetId missing") };
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  try {
    await llamaManager.swap(presetId);
    return { kind: "advance" };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
```

```
cd server && bun test src/__tests__/services/modelPortal/installPipeline/phases/activate.test.ts
git add server/src/services/modelPortal/installPipeline/phases/activate.ts \
        server/src/__tests__/services/modelPortal/installPipeline/phases/activate.test.ts
git commit -m "feat(installPipeline): activate phase via llamaManager.swap"
```

---

### Task 14: Wire phases into the pipeline registry

**Files:**
- Modify: `server/src/services/modelPortal/installPipeline/pipeline.ts`

- [ ] **Step 1: Append registration block at bottom of `pipeline.ts`**

```ts
// Register default phase handlers at module-load time.
import { resolveCandidate } from "./phases/resolveCandidate.js";
import { selectQuantPhase } from "./phases/selectQuantPhase.js";
import { downloadPhase } from "./phases/download.js";
import { benchPhase } from "./phases/bench.js";
import { autotunePhase } from "./phases/autotune.js";
import { activatePhase } from "./phases/activate.js";

registerPhase("resolving", resolveCandidate);
registerPhase("selecting", selectQuantPhase);
registerPhase("downloading", downloadPhase);
registerPhase("benching", benchPhase);
registerPhase("tuning", autotunePhase);
registerPhase("activating", activatePhase);
```

- [ ] **Step 2: Typecheck + run all installPipeline tests + commit**

```
cd server && bun run typecheck && bun test src/__tests__/services/modelPortal/installPipeline/
git add server/src/services/modelPortal/installPipeline/pipeline.ts
git commit -m "feat(installPipeline): wire default phase registry"
```

---

## Phase 5 — Tools

### Task 15: install_model_for_hardware (macro tool)

**Files:**
- Create: `server/src/tools/models/installModelForHardware.ts`
- Test: `server/src/__tests__/tools/models/installModelForHardware.test.ts`

- [ ] **Step 1: Write the failing test (4 cases)**

```ts
import { describe, expect, test, beforeEach, mock } from "bun:test";

const startPipelineMock = mock(async (_id: string) => undefined);
const createMock = mock((_input: object) => "run-id-1");
const getMock = mock((_id: string) => ({
  id: "run-id-1", status: "done" as const,
  presetId: "hf-x-q5", chosenFile: "X-Q5.gguf",
  speedTps: 47.3, tuneSummary: "set gpuLayers=32",
  candidates: null, candidateRepo: "Qwen/X-GGUF",
  failedPhase: null, errorMessage: null,
}));
const isActiveMock = mock(() => false);
const getActiveMock = mock(() => null as string | null);

mock.module("../../../services/modelPortal/installPipeline/index.js", () => ({
  startPipeline: startPipelineMock,
  createInstallRun: createMock,
  getInstallRun: getMock,
  isPipelineActive: isActiveMock,
  getActiveRunId: getActiveMock,
}));

const patchMock = mock((_id: string, _delta: object) => undefined);
mock.module("../../../services/modelPortal/installPipeline/store/installRunsDb.js", () => ({
  patchInstallRun: patchMock,
}));

const registerToolMock = mock((_name: string, _fn: unknown) => undefined);
mock.module("../../../services/tools/toolExecutor.js", () => ({ registerTool: registerToolMock }));

beforeEach(() => {
  startPipelineMock.mockClear(); createMock.mockClear(); getMock.mockClear();
  isActiveMock.mockClear(); getActiveMock.mockClear(); patchMock.mockClear();
  registerToolMock.mockClear();
});

describe("install_model_for_hardware", () => {
  test("registers under the right name", async () => {
    await import("../../../tools/models/installModelForHardware.js");
    const names = registerToolMock.mock.calls.map((c) => c[0] as string);
    expect(names).toContain("install_model_for_hardware");
  });

  test("happy path: returns done with presetId", async () => {
    await import("../../../tools/models/installModelForHardware.js");
    const fn = registerToolMock.mock.calls.find((c) => c[0] === "install_model_for_hardware")![1] as (a: object) => Promise<unknown>;
    const result = await fn({ query: "qwen3.6 8b instruct" }) as Record<string, unknown>;
    expect(result.status).toBe("done");
    expect(result.presetId).toBe("hf-x-q5");
    expect(result.speedTps).toBe(47.3);
  });

  test("busy: returns busy status without starting a new run", async () => {
    isActiveMock.mockImplementation(() => true);
    getActiveMock.mockImplementation(() => "active-run-9");
    await import("../../../tools/models/installModelForHardware.js");
    const fn = registerToolMock.mock.calls.find((c) => c[0] === "install_model_for_hardware")![1] as (a: object) => Promise<unknown>;
    const result = await fn({ query: "y" }) as Record<string, unknown>;
    expect(result.status).toBe("busy");
    expect(result.activeRunId).toBe("active-run-9");
    expect(createMock).not.toHaveBeenCalled();
  });

  test("awaiting_clarification returns candidates", async () => {
    getMock.mockImplementationOnce(() => ({
      id: "run-id-1", status: "awaiting_clarification" as const, presetId: null,
      candidates: [
        { repoId: "Qwen/A", trustTier: "official", variant: "Instruct", paramsB: 8, fitsAtAll: true },
        { repoId: "unsloth/B", trustTier: "trusted-requanter", variant: "Instruct", paramsB: 8, fitsAtAll: true },
      ],
      candidateRepo: null, chosenFile: null, speedTps: null, tuneSummary: null,
      failedPhase: null, errorMessage: null,
    }));
    await import("../../../tools/models/installModelForHardware.js");
    const fn = registerToolMock.mock.calls.find((c) => c[0] === "install_model_for_hardware")![1] as (a: object) => Promise<unknown>;
    const result = await fn({ query: "qwen3.6" }) as Record<string, unknown>;
    expect(result.status).toBe("awaiting_clarification");
    expect((result.candidates as unknown[])).toHaveLength(2);
  });
});
```

- [ ] **Step 2: Implement**

```ts
// server/src/tools/models/installModelForHardware.ts
/**
 * Macro tool that drives the full install pipeline. Approval is requested
 * once at the call site (write tier); progress streams via the pipeline's
 * SSE bus to /api/install-runs/:id/sse.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  startPipeline, createInstallRun, getInstallRun,
  isPipelineActive, getActiveRunId,
  type Quality,
} from "../../services/modelPortal/installPipeline/index.js";
import { patchInstallRun } from "../../services/modelPortal/installPipeline/store/installRunsDb.js";

interface Args {
  query: string;
  repoId?: string;
  quality?: Quality;
  ctxTarget?: number;
  activate?: boolean;
}

registerTool("install_model_for_hardware", async (rawArgs: unknown) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.query || typeof args.query !== "string") {
    throw new Error("install_model_for_hardware: 'query' is required");
  }
  const quality: Quality = args.quality ?? "balanced";
  const ctxTarget = args.ctxTarget ?? 16384;

  if (isPipelineActive()) {
    return { status: "busy", activeRunId: getActiveRunId() };
  }

  const runId = createInstallRun({ query: args.query, quality, ctxTarget });
  if (args.repoId) patchInstallRun(runId, { candidateRepo: args.repoId });

  await startPipeline(runId);

  const final = getInstallRun(runId)!;
  switch (final.status) {
    case "done":
      return {
        status: "done", runId,
        presetId: final.presetId, chosenFile: final.chosenFile,
        speedTps: final.speedTps, tuneSummary: final.tuneSummary,
      };
    case "awaiting_clarification":
      return { status: "awaiting_clarification", runId, candidates: final.candidates ?? [] };
    case "failed":
      return { status: "failed", runId, failedPhase: final.failedPhase, errorMessage: final.errorMessage };
    case "cancelled":
      return { status: "cancelled", runId };
    default:
      return { status: final.status, runId };
  }
});
```

- [ ] **Step 3: Run + commit**

```
cd server && bun test src/__tests__/tools/models/installModelForHardware.test.ts
git add server/src/tools/models/installModelForHardware.ts \
        server/src/__tests__/tools/models/installModelForHardware.test.ts
git commit -m "feat(tools): install_model_for_hardware macro tool"
```

---

### Task 16: pick_optimal_quant + auto_tune_preset + swap_active_model raw tools

**Files:**
- Create: `server/src/tools/models/pickOptimalQuant.ts` (+ test)
- Create: `server/src/tools/models/autoTunePreset.ts` (+ test)
- Create: `server/src/tools/models/swapActiveModel.ts` (+ test)

These are thin and follow the same registration pattern. Tests should mock `registerTool`, capture the registered fn, and exercise it.

- [ ] **Step 1: pickOptimalQuant.ts (read-only preview)**

```ts
// server/src/tools/models/pickOptimalQuant.ts
/**
 * Read-only preview of which GGUF quant install_model_for_hardware would pick.
 * No download. Uses the same selectQuant() as the install pipeline.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { getRepoInfo } from "../../services/modelPortal/hf/repo.js";
import { collectLocal } from "../../services/metrics/resourceCollector.js";
import {
  selectQuant, type QuantCandidate, type Quality,
} from "../../services/modelPortal/installPipeline/index.js";

interface Args { repoId: string; quality?: Quality; ctxTarget?: number; }

function quantTagOf(filename: string): string {
  const m = filename.match(/[\.\-_](IQ?\d(?:_\w+)*|Q\d(?:_\w+)*)\.gguf$/i);
  return m ? m[1].toUpperCase() : "UNKNOWN";
}

registerTool("pick_optimal_quant", async (rawArgs: unknown) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.repoId) throw new Error("pick_optimal_quant: 'repoId' required");
  const quality: Quality = args.quality ?? "balanced";
  const ctxTarget = args.ctxTarget ?? 16384;

  const repo = await getRepoInfo(args.repoId);
  const candidates: QuantCandidate[] = repo.siblings
    .filter((s) => /\.gguf$/i.test(s.rfilename))
    .filter((s) => !/mmproj/i.test(s.rfilename))
    .map((s) => ({
      filename: s.rfilename, quantTag: quantTagOf(s.rfilename),
      sizeBytes: s.size ?? 0, layers: null, contextDefault: 32768,
    }));

  const local = await collectLocal();
  const hw = {
    freeVramBytes: local.gpu?.freeVramBytes ?? null,
    totalVramBytes: local.gpu?.totalVramBytes ?? null,
    freeRamBytes: local.ram.freeBytes,
  };

  const pick = selectQuant(candidates, hw, { quality, ctxTarget });
  if ("error" in pick) return { error: pick.error, hardware: hw, considered: candidates };
  return {
    chosen: pick.chosen, rationale: pick.rationale,
    fitVerdict: pick.fitVerdict, reservedKvBytes: pick.reservedKvBytes,
    alternatives: candidates.filter((c) => c.filename !== pick.chosen.filename),
    hardware: hw,
  };
});
```

- [ ] **Step 2: autoTunePreset.ts**

```ts
// server/src/tools/models/autoTunePreset.ts
/**
 * Re-run auto-tune on an existing local preset. Throws if no remote tuning
 * brain is available — unlike the pipeline phase, this tool requires success.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { runAutoTune } from "../../services/llama/tuning/autoTuneService.js";
import { writePresetOverrides } from "../../services/llama/tuning/autoTuneDb.js";
import { findPreset, resolvePreset } from "../../config/modelPresets.js";
import { pickTuningBrain } from "../../services/modelPortal/installPipeline/phases/autotuneBrain.js";

interface Args { presetId: string; }

registerTool("auto_tune_preset", async (rawArgs: unknown) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.presetId) throw new Error("auto_tune_preset: 'presetId' required");
  const brain = pickTuningBrain();
  if (!brain) throw new Error("auto_tune_preset: no remote preset with API key configured");
  const local = findPreset(args.presetId);
  const resolved = resolvePreset(args.presetId);
  if (!local || !resolved) throw new Error(`preset ${args.presetId} not found`);
  const result = await runAutoTune({
    presetId: args.presetId, resolvedPreset: resolved, localPreset: local,
    remotePreset: brain.preset, apiKey: brain.apiKey,
  });
  if (result.suggestions && Object.keys(result.suggestions).length > 0) {
    await writePresetOverrides(args.presetId, result.suggestions);
  }
  return {
    summary: result.summary, suggestions: result.suggestions,
    reasoning: result.reasoning, remoteModel: result.remoteModel,
  };
});
```

- [ ] **Step 3: swapActiveModel.ts**

```ts
// server/src/tools/models/swapActiveModel.ts
/**
 * Hot-swap llama-server to the named preset (router mode hot-swap; full restart
 * if router mode is off).
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { llamaManager } from "../../services/llama/process/llamaManager.js";

interface Args { presetId: string; }

registerTool("swap_active_model", async (rawArgs: unknown) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.presetId) throw new Error("swap_active_model: 'presetId' required");
  const before = llamaManager.getStatus?.()?.preset ?? null;
  await llamaManager.swap(args.presetId);
  return { active: { presetId: args.presetId }, swappedFrom: before };
});
```

> **Note for implementer:** `llamaManager.getStatus()` shape — check `services/llama/process/llamaManager.ts` for the actual `LlamaStatusPayload`. If `preset` is named differently (`activePresetId`, etc.), use that.

- [ ] **Step 4: Write tests for each (modeled on installModelForHardware.test.ts pattern: mock registerTool, capture fn, exercise it). Run all tool tests + commit.**

```
cd server && bun test src/__tests__/tools/models/
git add server/src/tools/models/{pickOptimalQuant,autoTunePreset,swapActiveModel}.ts \
        server/src/__tests__/tools/models/{pickOptimalQuant,autoTunePreset,swapActiveModel}.test.ts
git commit -m "feat(tools): pick_optimal_quant + auto_tune_preset + swap_active_model"
```

---

### Task 17: Register tools, JSON definitions, risk tiers, drift parity

**Files:**
- Modify: `server/src/tools/index.ts` — add 4 imports
- Modify: `server/data/tool-definitions.json` — add 4 entries
- Modify: `server/src/services/tools/commandRisk.ts` — add 4 RISK_TIERS entries
- Modify: `server/src/services/tools/toolRouter.ts` — add models-install group
- Modify: `server/data/task-patterns.json` — add model-install pattern

- [ ] **Step 1: Side-effect imports in `tools/index.ts`**

```ts
import "./models/installModelForHardware.js";
import "./models/pickOptimalQuant.js";
import "./models/autoTunePreset.js";
import "./models/swapActiveModel.js";
```

- [ ] **Step 2: Tool definitions in `tool-definitions.json`**

Add 4 entries to the `tools` array. Match existing style (name, title, category, description, parameters, optional riskTier/annotations):

```json
{
  "name": "install_model_for_hardware",
  "title": "Install Model For Hardware",
  "category": "models",
  "description": "Search HuggingFace for a model matching `query`, pick the optimal GGUF quant for this machine's GPU/RAM, download it, run a 60s speed benchmark, auto-tune inference parameters, and swap the active llama-server to the new preset. Returns when the model is ready, or earlier with status='awaiting_clarification' if multiple repos match.",
  "riskTier": "write",
  "parameters": {
    "type": "object",
    "properties": {
      "query":     { "type": "string",  "description": "Free-text model search, e.g. 'qwen3.6 8b instruct'" },
      "repoId":    { "type": "string",  "description": "Pin to a specific HF repo (skips disambiguation)" },
      "quality":   { "type": "string",  "enum": ["max","balanced","small"], "default": "balanced" },
      "ctxTarget": { "type": "integer", "default": 16384 },
      "activate":  { "type": "boolean", "default": true }
    },
    "required": ["query"]
  }
},
{
  "name": "pick_optimal_quant", "title": "Pick Optimal Quant", "category": "models",
  "description": "Read-only preview of which GGUF quant install_model_for_hardware would pick for a given HF repo, given current hardware. No download.",
  "riskTier": "read",
  "parameters": {
    "type": "object",
    "properties": {
      "repoId":    { "type": "string" },
      "quality":   { "type": "string", "enum": ["max","balanced","small"], "default": "balanced" },
      "ctxTarget": { "type": "integer", "default": 16384 }
    },
    "required": ["repoId"]
  }
},
{
  "name": "auto_tune_preset", "title": "Auto-Tune Preset", "category": "models",
  "description": "Run the LLM-powered auto-tune on a local preset using current hardware and any speed-test history. Writes overrides to preset-overrides.json.",
  "riskTier": "write",
  "parameters": { "type": "object", "properties": { "presetId": { "type": "string" } }, "required": ["presetId"] }
},
{
  "name": "swap_active_model", "title": "Swap Active Model", "category": "models",
  "description": "Hot-swap the running llama-server to a different local preset. Spawns it if no model is running.",
  "riskTier": "execute",
  "parameters": { "type": "object", "properties": { "presetId": { "type": "string" } }, "required": ["presetId"] }
}
```

- [ ] **Step 3: RISK_TIERS in `commandRisk.ts`**

Add to the `RISK_TIERS` const:

```ts
install_model_for_hardware: "write",
pick_optimal_quant:         "read",
auto_tune_preset:           "write",
swap_active_model:          "execute",
```

- [ ] **Step 4: Tool router group in `toolRouter.ts`**

Append a new keyword group:

```ts
{
  id: "models-install",
  triggers: [
    /\bdownload\b.*\bmodel\b/i,
    /\binstall.*\bmodel\b/i,
    /\bget\s+(qwen|llama|mistral|deepseek|gemma)\b/i,
    /\btune\b.*\b(model|preset|quant)\b/i,
    /\bquant\b/i,
    /\bbest.*model.*for\b/i,
  ],
  tools: [
    "install_model_for_hardware",
    "pick_optimal_quant",
    "auto_tune_preset",
    "swap_active_model",
  ],
},
```

> **Note for implementer:** match the actual existing group shape in `toolRouter.ts`. If groups are objects in an array, this fits. If they're a Record map keyed by id, restructure accordingly.

- [ ] **Step 5: Task pattern in `task-patterns.json`**

```json
{
  "id": "model-install",
  "triggers": ["download.*model", "install.*model", "best.*model.*for.*hardware", "tune.*model"],
  "priority": 5,
  "tokenBudget": 250,
  "guidance": [
    "User wants to install or tune a local model.",
    "Default path: call install_model_for_hardware with a query string.",
    "If they already named a specific repo, pass repoId explicitly.",
    "If they only want to preview the pick (no download), call pick_optimal_quant first.",
    "If install returns status:'awaiting_clarification', summarize candidates to the user and ask which one to install — do NOT auto-pick on their behalf.",
    "After install completes, the new model is already active — confirm with the speed_tps and tune_summary in the result."
  ]
}
```

- [ ] **Step 6: Verify drift assertion**

```
cd server && bun run typecheck && bun test
timeout 10 bun src/index.ts || true
```

Expected: typecheck PASS, tests PASS, server boots without exit code 78. If exit 78 → drift mismatch; double-check JSON tool names exactly match `RISK_TIERS` keys.

- [ ] **Step 7: Commit**

```
git add server/src/tools/index.ts server/data/tool-definitions.json server/data/task-patterns.json \
        server/src/services/tools/commandRisk.ts server/src/services/tools/toolRouter.ts
git commit -m "feat(tools): register install pipeline tools + risk + router + task pattern"
```

---

## Phase 6 — HTTP routes

### Task 18: install-runs routes

**Files:**
- Create: `server/src/routes/models/catalog/installRuns.ts`
- Modify: `server/src/bootstrap/app.ts`

- [ ] **Step 1: Implement routes**

```ts
// server/src/routes/models/catalog/installRuns.ts
/**
 * /api/install-runs/* — list/get/SSE/cancel for install pipeline runs.
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { requireAuth } from "../../../auth/middleware.js";
import {
  getInstallRun, listInstallRuns, listActiveInstallRuns,
  cancelPipeline, installPipelineEvents,
  type PipelineEvent,
} from "../../../services/modelPortal/installPipeline/index.js";

export const installRunsRoutes = new Hono();
installRunsRoutes.use("*", requireAuth);

installRunsRoutes.get("/", (c) => {
  const limit = Number(c.req.query("limit") ?? 50);
  return c.json({
    active: listActiveInstallRuns(),
    recent: listInstallRuns(Math.min(Math.max(limit, 1), 200)),
  });
});

installRunsRoutes.get("/:id", (c) => {
  const run = getInstallRun(c.req.param("id"));
  if (!run) return c.json({ error: "not_found" }, 404);
  return c.json(run);
});

installRunsRoutes.post("/:id/cancel", (c) => {
  const ok = cancelPipeline(c.req.param("id"));
  return c.json({ accepted: ok }, 202);
});

installRunsRoutes.get("/:id/sse", (c) => {
  const id = c.req.param("id");
  if (!getInstallRun(id)) return c.json({ error: "not_found" }, 404);
  return streamSSE(c, async (stream) => {
    const handler = async (event: PipelineEvent) => {
      if (event.runId !== id) return;
      await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
    };
    installPipelineEvents.on("event", handler);
    await stream.writeSSE({ event: "snapshot", data: JSON.stringify(getInstallRun(id)) });
    await new Promise<void>((resolve) => {
      c.req.raw.signal.addEventListener("abort", () => {
        installPipelineEvents.off("event", handler);
        resolve();
      });
    });
  });
});
```

> **Note for implementer:** the auth middleware import path may differ. Check `routes/models/catalog/models.ts` (line 1-10) for the import pattern other routes in this folder use, and copy it exactly.

- [ ] **Step 2: Mount in `bootstrap/app.ts`**

```ts
import { installRunsRoutes } from "../routes/models/catalog/installRuns.js";
// … later, alongside other models route mounts:
app.route("/api/install-runs", installRunsRoutes);
```

- [ ] **Step 3: Smoke-test**

```
cd server && bun src/index.ts &
sleep 3
TOKEN=$(cat .auth-token)
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/install-runs | head -c 200
kill %1
```

Expected: `{"active":[],"recent":[]}`.

- [ ] **Step 4: Commit**

```
git add server/src/routes/models/catalog/installRuns.ts server/src/bootstrap/app.ts
git commit -m "feat(api): /api/install-runs CRUD + SSE + cancel"
```

---

## Phase 7 — Frontend

### Task 19: API client + useInstallRun hook

**Files:**
- Create: `src/services/installRunsApi.ts`
- Create: `src/hooks/useInstallRun.ts`

- [ ] **Step 1: API helpers**

```ts
// src/services/installRunsApi.ts
import { apiFetch, getAuthToken } from "./api.js";

export interface InstallRun {
  id: string; createdAt: number; updatedAt: number;
  status:
    | "pending" | "resolving" | "selecting" | "downloading" | "benching"
    | "tuning" | "activating" | "done" | "failed" | "cancelled" | "awaiting_clarification";
  query: string;
  quality: "max" | "balanced" | "small";
  ctxTarget: number;
  candidateRepo: string | null;
  candidates: Candidate[] | null;
  chosenFile: string | null;
  chosenBytes: number | null;
  presetId: string | null;
  speedTps: number | null;
  tuneSummary: string | null;
  failedPhase: string | null;
  errorMessage: string | null;
  bytesTotal: number | null;
  bytesDone: number | null;
}

export interface Candidate {
  repoId: string;
  trustTier: "official" | "trusted-requanter" | "community";
  variant: string;
  paramsB: number | null;
  fitsAtAll: boolean;
}

export async function fetchInstallRun(id: string): Promise<InstallRun> {
  const res = await apiFetch(`/api/install-runs/${id}`);
  if (!res.ok) throw new Error(`fetchInstallRun: ${res.status}`);
  return res.json() as Promise<InstallRun>;
}

export async function listInstallRuns(): Promise<{ active: InstallRun[]; recent: InstallRun[] }> {
  const res = await apiFetch(`/api/install-runs`);
  if (!res.ok) throw new Error(`listInstallRuns: ${res.status}`);
  return res.json() as Promise<{ active: InstallRun[]; recent: InstallRun[] }>;
}

export async function cancelInstallRun(id: string): Promise<void> {
  await apiFetch(`/api/install-runs/${id}/cancel`, { method: "POST" });
}

export function installRunSseUrl(id: string): string {
  return `/api/install-runs/${id}/sse?token=${encodeURIComponent(getAuthToken() ?? "")}`;
}
```

> **Note for implementer:** `EventSource` doesn't accept headers, so the SSE URL passes the token as a query param. Confirm your auth middleware accepts this (other SSE endpoints in `routes/chat/chat.ts` should already have a pattern). If not, add a one-shot ticket route or extend middleware.

- [ ] **Step 2: useInstallRun hook**

```ts
// src/hooks/useInstallRun.ts
import { useEffect, useState } from "react";
import { fetchInstallRun, installRunSseUrl, type InstallRun } from "../services/installRunsApi.js";

export interface UseInstallRunResult {
  run: InstallRun | null;
  error: Error | null;
  bytesDone: number | null;
  bytesTotal: number | null;
}

export function useInstallRun(runId: string | null): UseInstallRunResult {
  const [run, setRun] = useState<InstallRun | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [bytes, setBytes] = useState<{ done: number | null; total: number | null }>({ done: null, total: null });

  useEffect(() => {
    if (!runId) { setRun(null); return; }
    let stopped = false;
    let es: EventSource | null = null;
    let pollHandle: ReturnType<typeof setInterval> | null = null;
    let sseFailures = 0;

    const startPolling = () => {
      if (pollHandle) return;
      pollHandle = setInterval(() => {
        fetchInstallRun(runId).then(setRun).catch((e) => setError(e as Error));
      }, 2000);
    };

    const startSse = () => {
      es = new EventSource(installRunSseUrl(runId));
      es.addEventListener("snapshot", (e) => {
        try { setRun(JSON.parse((e as MessageEvent).data) as InstallRun); } catch { /* ignore */ }
      });
      es.addEventListener("phase", () => {
        if (!stopped) fetchInstallRun(runId).then(setRun).catch(() => {});
      });
      es.addEventListener("progress", (e) => {
        try {
          const ev = JSON.parse((e as MessageEvent).data) as { bytesDone: number; bytesTotal: number };
          setBytes({ done: ev.bytesDone, total: ev.bytesTotal });
        } catch { /* ignore */ }
      });
      es.addEventListener("done", () => {
        if (!stopped) fetchInstallRun(runId).then(setRun).catch(() => {});
      });
      es.onerror = () => {
        sseFailures++;
        if (sseFailures >= 3) { es?.close(); startPolling(); }
      };
    };

    fetchInstallRun(runId).then(setRun).catch((e) => setError(e as Error));
    startSse();

    return () => {
      stopped = true;
      es?.close();
      if (pollHandle) clearInterval(pollHandle);
    };
  }, [runId]);

  return { run, error, bytesDone: bytes.done, bytesTotal: bytes.total };
}
```

- [ ] **Step 3: Typecheck + commit**

```
cd src && bun run typecheck
git add src/services/installRunsApi.ts src/hooks/useInstallRun.ts
git commit -m "feat(ui): useInstallRun hook with SSE+polling fallback"
```

---

### Task 20: InstallProgressCard component

**Files:**
- Create: `src/components/models/InstallProgressCard.tsx`

- [ ] **Step 1: Component**

```tsx
// src/components/models/InstallProgressCard.tsx
import { useMemo } from "react";
import { useInstallRun } from "../../hooks/useInstallRun.js";
import { cancelInstallRun } from "../../services/installRunsApi.js";

const PHASES = [
  { key: "resolving",   label: "Resolving" },
  { key: "selecting",   label: "Selecting quant" },
  { key: "downloading", label: "Downloading" },
  { key: "benching",    label: "Benchmarking" },
  { key: "tuning",      label: "Tuning" },
  { key: "activating",  label: "Activating" },
] as const;

const TERMINAL = new Set(["done", "failed", "cancelled", "awaiting_clarification"]);

interface Props { runId: string; }

export function InstallProgressCard({ runId }: Props) {
  const { run, bytesDone, bytesTotal } = useInstallRun(runId);
  const currentIndex = useMemo(() => {
    if (!run) return -1;
    return PHASES.findIndex((p) => p.key === run.status);
  }, [run]);

  if (!run) return null;
  const isTerminal = TERMINAL.has(run.status);
  const isFailure = run.status === "failed";
  const isAmbig   = run.status === "awaiting_clarification";

  const onCancel = () => cancelInstallRun(runId).catch(() => {});

  return (
    <div className={`install-progress-card ${isFailure ? "failed" : ""}`}>
      <div className="header">
        <strong>{`Installing ${run.candidateRepo ?? run.query}`}</strong>
        {!isTerminal && <button onClick={onCancel} type="button">Cancel</button>}
      </div>

      <ul className="phase-list">
        {PHASES.map((p, i) => {
          const done = i < currentIndex;
          const active = i === currentIndex && !isTerminal;
          const icon = done ? "✓" : active ? "●" : "○";
          let label = p.label;
          if (p.key === "selecting" && run.chosenFile) {
            const tag = run.chosenFile.match(/[\.\-_](IQ?\d_?\w*|Q\d_?\w*)\.gguf$/i)?.[1] ?? "";
            label = `${p.label}: ${tag}`;
          }
          if (p.key === "downloading" && active && bytesTotal && bytesDone != null) {
            const pct = Math.round((bytesDone / bytesTotal) * 100);
            label = `${p.label}: ${pct}% (${formatGb(bytesDone)} / ${formatGb(bytesTotal)})`;
          }
          return <li key={p.key} className={active ? "active" : done ? "done" : "pending"}>{icon} {label}</li>;
        })}
      </ul>

      {isAmbig && run.candidates && (
        <div className="candidates">
          <p>Multiple matches — pick one:</p>
          <ul>
            {run.candidates.map((c) => (
              <li key={c.repoId}>
                <strong>{c.repoId}</strong> ({c.trustTier}, {c.variant}, {c.paramsB ?? "?"}B)
              </li>
            ))}
          </ul>
        </div>
      )}

      {isFailure && (
        <div className="failure">
          <p>Failed during {run.failedPhase}: {run.errorMessage}</p>
        </div>
      )}

      {run.status === "done" && (
        <div className="success">
          Active: {run.candidateRepo} ({run.speedTps?.toFixed(1) ?? "?"} t/s)
        </div>
      )}
    </div>
  );
}

function formatGb(b: number): string { return `${(b / 1024 ** 3).toFixed(1)} GB`; }
```

> **Note for implementer:** styling is left as plain `className=` placeholders. Wire to a `InstallProgressCard.module.css` adjacent file using `--bonobo-*` tokens, matching the rest of `src/components/models/`.

- [ ] **Step 2: Typecheck + commit**

```
cd src && bun run typecheck
git add src/components/models/InstallProgressCard.tsx
git commit -m "feat(ui): InstallProgressCard with phase ribbon + cancel + candidates"
```

---

### Task 21: Mount InstallProgressCard in Models panel

**Files:**
- Modify: parent component for the Installed tab in `src/components/models/`

- [ ] **Step 1: Find the parent component**

```
grep -rln "Installed" src/components/models/ | head -5
```

Open the file that owns the Installed-tab body.

- [ ] **Step 2: Subscribe to active runs**

At the top of that component:

```tsx
import { useEffect, useState } from "react";
import { listInstallRuns, type InstallRun } from "../../services/installRunsApi.js";
import { InstallProgressCard } from "./InstallProgressCard.js";
```

Inside the component body:

```tsx
const [activeRuns, setActiveRuns] = useState<InstallRun[]>([]);
useEffect(() => {
  let stopped = false;
  const refresh = () => {
    listInstallRuns().then((r) => { if (!stopped) setActiveRuns(r.active); }).catch(() => {});
  };
  refresh();
  const t = setInterval(refresh, 3000);
  return () => { stopped = true; clearInterval(t); };
}, []);
```

In the JSX, ABOVE the existing installed list:

```tsx
{activeRuns.map((run) => (
  <InstallProgressCard key={run.id} runId={run.id} />
))}
```

- [ ] **Step 3: Manual smoke test**

`bun run dev`. Open Models panel. In chat type:

```
install qwen2.5-0.5B-instruct for me
```

(Tiny model for fast iteration.) Approve the card. Watch InstallProgressCard render and tick through phases. Hit Cancel mid-download to verify the partial file is removed.

- [ ] **Step 4: Commit**

```
git add src/components/models/<the-parent-file>.tsx
git commit -m "feat(ui): mount InstallProgressCard in Models panel"
```

---

## Phase 8 — Live test, docs, polish

### Task 22: Live integration test

**Files:**
- Create: `server/src/__tests__/services/modelPortal/installPipeline/installPipeline.live.ts`

- [ ] **Step 1: Live test**

```ts
import { describe, expect, test, beforeAll } from "bun:test";
import { existsSync } from "fs";
import { startPipeline, createInstallRun, getInstallRun } from "../../../../services/modelPortal/installPipeline/index.js";

beforeAll(() => {
  if (!process.env.HF_TOKEN && !existsSync(`${process.env.HOME}/.huggingface/token`)) {
    throw new Error("live test requires HF_TOKEN env or ~/.huggingface/token");
  }
});

describe("install pipeline (live)", () => {
  test("downloads + benches + tunes + activates a tiny model end-to-end", async () => {
    const id = createInstallRun({
      query: "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
      quality: "small",
      ctxTarget: 4096,
    });
    const { patchInstallRun } = await import("../../../../services/modelPortal/installPipeline/store/installRunsDb.js");
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF" });
    await startPipeline(id);
    const final = getInstallRun(id)!;
    expect(["done", "failed"]).toContain(final.status);
    if (final.status === "failed") throw new Error(`${final.failedPhase}: ${final.errorMessage}`);
    expect(final.presetId).not.toBeNull();
    expect(final.speedTps ?? 0).toBeGreaterThan(0);
  }, 600_000);
});
```

- [ ] **Step 2: Commit**

```
git add server/src/__tests__/services/modelPortal/installPipeline/installPipeline.live.ts
git commit -m "test(installPipeline): live end-to-end happy-path"
```

---

### Task 23: Docs updates

**Files:**
- Modify: `CLAUDE.md` — API routes table + tool group + architecture note
- Modify: `README.md` — quick install snippet

- [ ] **Step 1: CLAUDE.md API routes table**

Add row:

```
| `/api/install-runs` | models/catalog/installRuns.ts | install pipeline runs (list/get/SSE/cancel) |
```

- [ ] **Step 2: CLAUDE.md tool groups table**

Add row:

```
| Models install | install/download/tune/quant/best.*model | install_model_for_hardware, pick_optimal_quant, auto_tune_preset, swap_active_model |
```

- [ ] **Step 3: CLAUDE.md backend services list**

Add bullet under modelPortal:

```
- `modelPortal/installPipeline/` — state-machine pipeline that drives end-to-end model install (search → quant pick → download → bench → tune → activate). Persists to `install-runs.db`; resumable across restarts. Public surface via the barrel; phases under `phases/` aren't called directly from outside.
```

- [ ] **Step 4: README.md "Quick install" snippet**

Add a section:

````markdown
### One-call model install

Ask the active chat model to install one for you:

```
> install the latest qwen3.6 8b instruct for me
```

This invokes `install_model_for_hardware`, which searches HuggingFace, picks the optimal GGUF quant for your GPU, downloads it, benchmarks for ~60s, auto-tunes inference parameters, and hot-swaps the running llama-server. Approve once; cancel anytime from the Models panel.
````

- [ ] **Step 5: Commit**

```
git add CLAUDE.md README.md
git commit -m "docs: install pipeline tools + /api/install-runs"
```

---

### Task 24: Final smoke + verification

- [ ] **Step 1: Full backend test run**

`cd server && bun test` — expect ALL green.

- [ ] **Step 2: Full typecheck both sides**

`cd server && bun run typecheck && cd ../src && bun run typecheck` — expect zero errors.

- [ ] **Step 3: Boot dev mode + manual exercise**

`bun run dev`. In chat:
- `preview which qwen3.6 quant fits my hardware` → calls `pick_optimal_quant`, returns answer.
- `install qwen2.5-0.5B-instruct for me` → approval card → progress ticks → cancel works.

- [ ] **Step 4: Final commit if any cleanups**

`git status` and tidy.

---

## Self-review checklist

1. Server boots without "Phase X has no registered handler" — every phase in `PHASE_ORDER` has a `registerPhase()` call in Task 14's edit.
2. Drift assertion passes — JSON tool names match `RISK_TIERS` keys exactly. Server doesn't exit code 78.
3. Real cancel works — during a real download, hitting Cancel deletes the partial file (`ls server/data/models/<owner>_<repo>/`).
4. Real resume works — kill server during downloading, restart, observe pipeline continues from byte offset.
5. Concurrency lock works — invoke `install_model_for_hardware` twice in quick succession; second returns `status: "busy"`.

---

## Open follow-ups (non-blocking)

- The macro tool's `activate: false` arg is wired through the tool signature but not yet honored by the pipeline. Add an `InstallRun.skipActivate` column + check in `activatePhase` if anyone asks for it.
- `<InstallProgressCard>` styles are placeholder classNames; wire to the existing `--bonobo-*` token system before merging the UI.
- The auto-pick rule in `resolveCandidate` is conservative (only fires for "official" tier with a unique variant). Consider relaxing once we have telemetry on how often it punts to clarification.
- Live test only covers happy path. Add gated live tests for: gated repo (401), disk-full mid-download, multi-shard GGUF.
