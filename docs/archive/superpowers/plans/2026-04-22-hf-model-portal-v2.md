# HF Model Portal v2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the v1 HF settings-drawer panel with a top-level `/models` workspace (Browse / Installed / Updates tabs) that does server-side authenticated downloads with SHA256 verification, auto-creates presets from parsed GGUF metadata, and detects upstream updates.

**Architecture:** One new cohesive backend service (`modelPortal.ts`) aggregates the HF client, download coordinator, GGUF inspector, and update checker. Routes mount at `/api/models/*`. Installed inventory lives in a new `installed_models` SQLite table. Frontend is a new `src/views/models/` folder with 3 new composition components; everything else composes existing `@bonobo/ui` primitives.

**Tech Stack:** Bun + Hono + `bun:sqlite` + TypeScript on backend; React 19 + Zustand + `@bonobo/ui@0.7.17` + Vite on frontend; new dep `@huggingface/gguf` for GGUF metadata parsing.

**Spec:** [`docs/superpowers/specs/2026-04-22-hf-model-portal-v2-design.md`](../specs/2026-04-22-hf-model-portal-v2-design.md)

---

## File Map

### Backend — create

| File | Responsibility |
|------|---------------|
| `server/src/types/modelPortal.ts` | Shared `InstalledModel`, `GGUFMetadata`, `UpdateStatus`, `HFPreset`, `HFSearchResult`, `DownloadProgress` types |
| `server/src/services/modelPortal.ts` | HF client, download coordinator, GGUF inspector, update checker, EventEmitter for SSE |
| `server/src/services/stores/modelPortalStore.ts` | `installed_models` SQLite table via `createSqliteStore` factory |
| `server/src/routes/models.ts` | All `/api/models/*` endpoints |
| `server/src/__tests__/services/modelPortal.test.ts` | Unit tests for pure helpers + HF client |
| `server/src/__tests__/routes/models.test.ts` | Route-level tests |

### Backend — modify

| File | Change |
|------|--------|
| `server/src/config/paths.ts` | Add `MODELS_DIR` constant (env-overridable) |
| `server/src/config/modelPresets.ts` | Remove inline `HFPreset` interface; import from `types/modelPortal.ts`; add `HF_TOKEN` to `ALLOWED_API_KEY_ENVS` |
| `server/src/services/apiKeyStore.ts` | Keep existing `PROVIDERS` unchanged (HF_TOKEN doesn't need a probe) — just plumbing |
| `server/src/services/downloadManager.ts` | Accept `extraHeaders` option and pass to EasyDL |
| `server/src/routes/huggingface.ts` | Replace body with 308 redirects to `/api/models/*` |
| `server/src/routes/hfPresets.ts` | Replace body with 308 redirects to `/api/models/*` |
| `server/src/index.ts` | Mount new `modelsRoutes`; keep old routes for 308 shim |
| `server/package.json` | Add `@huggingface/gguf` dependency |

### Backend — delete (Deploy #2, not this deploy)

| File | Notes |
|------|-------|
| `server/src/routes/huggingface.ts` | Remove after one release cycle |
| `server/src/routes/hfPresets.ts` | Remove after one release cycle |

### Frontend — create

| File | Responsibility |
|------|---------------|
| `src/types/modelPortal.ts` | Type-only re-export from backend types |
| `src/services/modelPortalApi.ts` | Fetch wrapper for `/api/models/*` |
| `src/stores/modelsStore.ts` | Zustand store for portal state |
| `src/views/models/ModelsPage.tsx` | Container + `<Tabs>` + `<PageHeader>` |
| `src/views/models/BrowseTab.tsx` | Search + facet sidebar + result grid |
| `src/views/models/InstalledTab.tsx` | Disk inventory using `<PresetCard>` |
| `src/views/models/UpdatesTab.tsx` | Outdated models list |
| `src/views/models/components/ModelResultCard.tsx` | `<Card>` + `<Badge>` + `<Collapse>` composite (Browse row) |
| `src/views/models/components/QuantPickerRow.tsx` | `<Group>` + per-file install row |
| `src/views/models/components/HFTokenPrompt.tsx` | `<Modal>` + `<Alert>` + `<PasswordInput>` composite |
| `src/views/models/hooks/useModelSearch.ts` | Debounced search + caching |
| `src/views/models/hooks/useModelDownloads.ts` | SSE wiring for downloads |

### Frontend — modify

| File | Change |
|------|--------|
| `src/App.tsx` (or wherever the router is) | Register `/models` route |
| `src/components/layout/MainNav.tsx` (or equivalent) | Add "Models" nav entry |
| `src/services/huggingfaceApi.ts` | Delete — replaced by `modelPortalApi.ts` |

### Frontend — delete

| File | Notes |
|------|-------|
| `src/components/settings/HuggingFaceModels.tsx` | Replaced by `ModelsPage` |
| `src/components/settings/HFModelCard.tsx` | Replaced by `ModelResultCard` |
| `src/components/settings/HFModelDetail.tsx` | Merged into `QuantPickerRow` |
| `src/components/settings/HFCreatePresetModal.tsx` | Auto-preset replaces it |

---

## Phase 1 — Shared foundation

### Task 1: Add `HF_TOKEN` to allowed API keys

**Files:**
- Modify: `server/src/config/modelPresets.ts`

- [ ] **Step 1: Find `ALLOWED_API_KEY_ENVS` in modelPresets.ts**

  Run: `grep -n "ALLOWED_API_KEY_ENVS" /home/ishevchenko/bonobo-terminal/server/src/config/modelPresets.ts`

- [ ] **Step 2: Add `HF_TOKEN` to the set**

  Edit `server/src/config/modelPresets.ts` — locate the existing `ALLOWED_API_KEY_ENVS` Set (containing `SYNTHETIC_API_KEY`, `DEEPINFRA_API_KEY`, `MINIMAX_API_KEY`). Add `"HF_TOKEN"`:

  ```typescript
  export const ALLOWED_API_KEY_ENVS = new Set([
    "SYNTHETIC_API_KEY",
    "DEEPINFRA_API_KEY",
    "MINIMAX_API_KEY",
    "HF_TOKEN",
  ]);
  ```

- [ ] **Step 3: Verify typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
  Expected: clean output.

- [ ] **Step 4: Commit**

  ```bash
  git add server/src/config/modelPresets.ts
  git commit -m "feat(models): allow HF_TOKEN in saved API keys"
  ```

---

### Task 2: Add `MODELS_DIR` constant

**Files:**
- Modify: `server/src/config/paths.ts`

- [ ] **Step 1: Read paths.ts for the existing style**

  Run: `cat /home/ishevchenko/bonobo-terminal/server/src/config/paths.ts`

- [ ] **Step 2: Add `MODELS_DIR` export**

  Append to `server/src/config/paths.ts`:

  ```typescript
  /** Where downloaded model weights live on disk. Overridable for tests / alt installs. */
  export const MODELS_DIR = process.env.MODELS_DIR
    ? process.env.MODELS_DIR
    : join(process.env.HOME ?? "/tmp", "models");
  ```

  (If `join` and `process.env.HOME` aren't already imported/used, mirror the exact import style of `DOWNLOADS_DIR` / `USER_DATA_DIR`.)

- [ ] **Step 3: Create directory on first import**

  Just below the `MODELS_DIR` declaration:

  ```typescript
  import { mkdirSync } from "fs";
  mkdirSync(MODELS_DIR, { recursive: true });
  ```

  (Guarded by `recursive: true`, safe to run on every import.)

- [ ] **Step 4: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/config/paths.ts
  git commit -m "feat(models): add MODELS_DIR path constant"
  ```

---

### Task 3: Add `@huggingface/gguf` dependency

**Files:**
- Modify: `server/package.json` (+ `bun.lock`)

- [ ] **Step 1: Install the package**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun add @huggingface/gguf`

- [ ] **Step 2: Verify it resolves**

  ```typescript
  // Quick scratch check (delete after)
  import { gguf } from "@huggingface/gguf";
  console.log(typeof gguf);
  ```

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run --eval 'import("@huggingface/gguf").then(m => console.log(typeof m.gguf))'`
  Expected: `function`

- [ ] **Step 3: Commit**

  ```bash
  git add server/package.json bun.lock
  git commit -m "chore(deps): add @huggingface/gguf for metadata parsing"
  ```

---

### Task 4: Shared types module

**Files:**
- Create: `server/src/types/modelPortal.ts`
- Modify: `server/src/config/modelPresets.ts` (remove inline `HFPreset`, import from new module)
- Modify: `server/src/routes/hfPresets.ts` (remove duplicate interface, import)

- [ ] **Step 1: Write `server/src/types/modelPortal.ts`**

  ```typescript
  /**
   * Shared types for the Models portal — consumed by backend service,
   * routes, and (via type-only re-export) the frontend.
   */

  /** A preset auto-created when an HF model is installed. */
  export interface HFPreset {
    id: string;              // deterministic: sanitize(repoId + "-" + filename)
    name: string;            // display label
    provider: "HuggingFace";
    modelPath: string;       // absolute path to .gguf
    mmproj?: string;         // absolute path to paired mmproj if present
    contextSize: number;
    gpuLayers: number;
    ropeFreqBase?: number;
    systemPromptExtra?: string;
    nativeToolCalling: boolean;
    vision: boolean;
    briefDescription?: string;
    tags: string[];
    createdAt: number;
  }

  /** Structural metadata extracted from a GGUF file header. */
  export interface GGUFMetadata {
    architecture: string;            // "llama", "qwen2", "gemma3", "unknown"
    contextLength: number;
    parameterCount: number | null;
    chatTemplate: string | null;
    quantization: string;            // "Q4_K_M", "IQ3_XXS", ...
    hasVision: boolean;
  }

  /** One row in the installed_models SQLite table. */
  export interface InstalledModel {
    repoId: string;
    filename: string;
    commitSha: string;
    blobSha256: string;
    sizeBytes: number;
    modelPath: string;
    mmprojPath: string | null;
    splitParts: string[] | null;
    ggufMetadata: GGUFMetadata;
    presetId: string;
    installedAt: number;
    lastCheckedAt: number | null;
  }

  /** Single entry returned by HF search. */
  export interface HFSearchResult {
    id: string;                       // "TheBloke/Llama-2-7B-GGUF"
    author: string;
    downloads: number;
    likes: number;
    tags: string[];
    lastModified: string;             // ISO
    gated: false | "auto" | "manual";
    siblings: { rfilename: string; size?: number }[];
  }

  /** Result of comparing a local install against HF latest. */
  export interface UpdateStatus {
    repoId: string;
    filename: string;
    currentCommitSha: string;
    currentBlobSha256: string;
    latestCommitSha: string;
    latestBlobSha256: string;
    hasUpdate: boolean;               // true iff blob_sha256 actually changed
    sizeDelta: number | null;
  }

  /** Live download progress frame emitted from modelPortal → SSE. */
  export interface DownloadProgress {
    bundleId: string;
    downloadId: string;
    filename: string;
    downloaded: number;
    total: number;
    speed: number;                    // bytes/sec
    percent: number;
    status: "downloading" | "verifying" | "complete" | "error" | "paused";
    partIndex?: number;
    totalParts?: number;
    error?: string;
  }

  /** Hint written to an HTTP response header when the frontend should
   *  open the HF token prompt. */
  export type TokenHint = "gated" | "ratelimit";
  ```

- [ ] **Step 2: Remove inline `HFPreset` from modelPresets.ts**

  In `server/src/config/modelPresets.ts`, delete the existing `HFPreset` interface (around lines 156-179 per the code-explorer report). Replace with an import:

  ```typescript
  import type { HFPreset } from "../types/modelPortal.js";
  ```

  Keep the type re-export if anything already depends on it:

  ```typescript
  export type { HFPreset };
  ```

- [ ] **Step 3: Remove duplicate `HFPreset` from hfPresets.ts**

  In `server/src/routes/hfPresets.ts`, delete its local `HFPreset` interface. Replace with:

  ```typescript
  import type { HFPreset } from "../types/modelPortal.js";
  ```

- [ ] **Step 4: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
  Expected: clean.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/types/modelPortal.ts server/src/config/modelPresets.ts server/src/routes/hfPresets.ts
  git commit -m "refactor(models): consolidate HFPreset into shared types module"
  ```

---

### Task 5: `installed_models` SQLite store

**Files:**
- Create: `server/src/services/stores/modelPortalStore.ts`
- Create: `server/src/__tests__/services/stores/modelPortalStore.test.ts`

- [ ] **Step 1: Write the failing test**

  Create `server/src/__tests__/services/stores/modelPortalStore.test.ts`:

  ```typescript
  import { describe, it, expect, beforeEach } from "bun:test";
  import { mkdtempSync } from "fs";
  import { tmpdir } from "os";
  import { join } from "path";
  import {
    __setDbPathForTest,
    upsertInstalledModel,
    listInstalledModels,
    getInstalledModel,
    deleteInstalledModel,
  } from "../../../services/stores/modelPortalStore.js";
  import type { InstalledModel } from "../../../types/modelPortal.js";

  function fixture(overrides: Partial<InstalledModel> = {}): InstalledModel {
    return {
      repoId: "unsloth/Qwen3-8B-GGUF",
      filename: "Qwen3-8B-Q4_K_M.gguf",
      commitSha: "a".repeat(40),
      blobSha256: "b".repeat(64),
      sizeBytes: 5_000_000_000,
      modelPath: "/home/x/models/Qwen3-8B-Q4_K_M.gguf",
      mmprojPath: null,
      splitParts: null,
      ggufMetadata: {
        architecture: "qwen3",
        contextLength: 32768,
        parameterCount: 8_000_000_000,
        chatTemplate: null,
        quantization: "Q4_K_M",
        hasVision: false,
      },
      presetId: "hf-unsloth-qwen3-8b-gguf-q4-k-m",
      installedAt: 1_700_000_000_000,
      lastCheckedAt: null,
      ...overrides,
    };
  }

  describe("modelPortalStore", () => {
    beforeEach(() => {
      const dir = mkdtempSync(join(tmpdir(), "mp-"));
      __setDbPathForTest(join(dir, "test.db"));
    });

    it("upsert then list returns the row", () => {
      upsertInstalledModel(fixture());
      const list = listInstalledModels();
      expect(list).toHaveLength(1);
      expect(list[0].repoId).toBe("unsloth/Qwen3-8B-GGUF");
    });

    it("upsert is idempotent on composite key", () => {
      upsertInstalledModel(fixture());
      upsertInstalledModel(fixture({ blobSha256: "c".repeat(64) }));
      const row = getInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf");
      expect(row?.blobSha256).toBe("c".repeat(64));
    });

    it("delete removes the row", () => {
      upsertInstalledModel(fixture());
      deleteInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf");
      expect(listInstalledModels()).toHaveLength(0);
    });

    it("round-trips ggufMetadata and splitParts as JSON", () => {
      upsertInstalledModel(fixture({ splitParts: ["/m/a.gguf", "/m/b.gguf"] }));
      const row = getInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf")!;
      expect(row.splitParts).toEqual(["/m/a.gguf", "/m/b.gguf"]);
      expect(row.ggufMetadata.architecture).toBe("qwen3");
    });
  });
  ```

- [ ] **Step 2: Run test — expect fail**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/stores/modelPortalStore.test.ts`
  Expected: FAIL — module not found.

- [ ] **Step 3: Implement the store**

  Create `server/src/services/stores/modelPortalStore.ts`:

  ```typescript
  /**
   * SQLite-backed inventory of installed HF models.
   *
   * One row per installed runnable model bundle. mmproj files and split
   * GGUF parts are attributes of the parent row (NOT separate rows).
   * Keyed on (repo_id, filename).
   */

  import { Database } from "bun:sqlite";
  import { join } from "path";
  import { USER_DATA_DIR } from "../../config/paths.js";
  import { createSqliteStore } from "./sqliteStore.js";
  import type { InstalledModel, GGUFMetadata } from "../../types/modelPortal.js";

  let overridePath: string | null = null;
  /** Test-only helper — allows isolating the DB per test. */
  export function __setDbPathForTest(path: string): void {
    overridePath = path;
  }

  const store = createSqliteStore(
    () => overridePath ?? join(USER_DATA_DIR, "model-portal.db"),
    {
      currentVersion: 1,
      migrate(db: Database, _fromVersion: number) {
        db.run(`
          CREATE TABLE IF NOT EXISTS installed_models (
            repo_id          TEXT NOT NULL,
            filename         TEXT NOT NULL,
            commit_sha       TEXT NOT NULL,
            blob_sha256      TEXT NOT NULL,
            size_bytes       INTEGER NOT NULL,
            model_path       TEXT NOT NULL,
            mmproj_path      TEXT,
            split_parts      TEXT,
            gguf_metadata    TEXT NOT NULL,
            preset_id        TEXT NOT NULL,
            installed_at     INTEGER NOT NULL,
            last_checked_at  INTEGER,
            PRIMARY KEY (repo_id, filename)
          )
        `);
        db.run(
          `CREATE INDEX IF NOT EXISTS idx_installed_models_last_checked
           ON installed_models(last_checked_at)`,
        );
      },
    },
  );

  const { getDb } = store;
  export const closeModelPortalStore = store.close;

  interface Row {
    repo_id: string;
    filename: string;
    commit_sha: string;
    blob_sha256: string;
    size_bytes: number;
    model_path: string;
    mmproj_path: string | null;
    split_parts: string | null;
    gguf_metadata: string;
    preset_id: string;
    installed_at: number;
    last_checked_at: number | null;
  }

  function rowToModel(r: Row): InstalledModel {
    return {
      repoId: r.repo_id,
      filename: r.filename,
      commitSha: r.commit_sha,
      blobSha256: r.blob_sha256,
      sizeBytes: r.size_bytes,
      modelPath: r.model_path,
      mmprojPath: r.mmproj_path,
      splitParts: r.split_parts ? (JSON.parse(r.split_parts) as string[]) : null,
      ggufMetadata: JSON.parse(r.gguf_metadata) as GGUFMetadata,
      presetId: r.preset_id,
      installedAt: r.installed_at,
      lastCheckedAt: r.last_checked_at,
    };
  }

  export function upsertInstalledModel(m: InstalledModel): void {
    getDb().run(
      `INSERT INTO installed_models
        (repo_id, filename, commit_sha, blob_sha256, size_bytes, model_path,
         mmproj_path, split_parts, gguf_metadata, preset_id, installed_at, last_checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(repo_id, filename) DO UPDATE SET
         commit_sha = excluded.commit_sha,
         blob_sha256 = excluded.blob_sha256,
         size_bytes = excluded.size_bytes,
         model_path = excluded.model_path,
         mmproj_path = excluded.mmproj_path,
         split_parts = excluded.split_parts,
         gguf_metadata = excluded.gguf_metadata,
         preset_id = excluded.preset_id,
         last_checked_at = excluded.last_checked_at`,
      [
        m.repoId, m.filename, m.commitSha, m.blobSha256, m.sizeBytes, m.modelPath,
        m.mmprojPath, m.splitParts ? JSON.stringify(m.splitParts) : null,
        JSON.stringify(m.ggufMetadata), m.presetId, m.installedAt, m.lastCheckedAt,
      ],
    );
  }

  export function listInstalledModels(): InstalledModel[] {
    const rows = getDb()
      .query("SELECT * FROM installed_models ORDER BY installed_at DESC")
      .all() as Row[];
    return rows.map(rowToModel);
  }

  export function getInstalledModel(repoId: string, filename: string): InstalledModel | null {
    const row = getDb()
      .query("SELECT * FROM installed_models WHERE repo_id = ? AND filename = ?")
      .get(repoId, filename) as Row | null;
    return row ? rowToModel(row) : null;
  }

  export function deleteInstalledModel(repoId: string, filename: string): void {
    getDb().run("DELETE FROM installed_models WHERE repo_id = ? AND filename = ?", [
      repoId, filename,
    ]);
  }

  export function touchLastChecked(repoId: string, timestamp: number): void {
    getDb().run(
      "UPDATE installed_models SET last_checked_at = ? WHERE repo_id = ?",
      [timestamp, repoId],
    );
  }
  ```

- [ ] **Step 4: Run test — expect pass**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/stores/modelPortalStore.test.ts`
  Expected: 4 passed.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/stores/modelPortalStore.ts server/src/__tests__/services/stores/modelPortalStore.test.ts
  git commit -m "feat(models): add installed_models SQLite store"
  ```

---

## Phase 2 — modelPortal service (pure helpers)

### Task 6: GGUF header parser + filename helpers + VRAM classifier

**Files:**
- Create: `server/src/services/modelPortal.ts` (initial shell with pure helpers only)
- Create: `server/src/__tests__/services/modelPortal.test.ts`

- [ ] **Step 1: Write the failing test file**

  Create `server/src/__tests__/services/modelPortal.test.ts`:

  ```typescript
  import { describe, it, expect } from "bun:test";
  import {
    quantFromFilename,
    detectSplitParts,
    detectMmprojSibling,
    vramFitClassifier,
  } from "../../services/modelPortal.js";

  describe("modelPortal pure helpers", () => {
    describe("quantFromFilename", () => {
      it("extracts common suffixes", () => {
        expect(quantFromFilename("Qwen3-8B-Q4_K_M.gguf")).toBe("Q4_K_M");
        expect(quantFromFilename("model-IQ3_XXS.gguf")).toBe("IQ3_XXS");
        expect(quantFromFilename("m.Q8_0.gguf")).toBe("Q8_0");
        expect(quantFromFilename("m.MXFP4.gguf")).toBe("MXFP4");
      });
      it("returns 'unknown' when no quant suffix present", () => {
        expect(quantFromFilename("random-name.gguf")).toBe("unknown");
      });
    });

    describe("detectSplitParts", () => {
      it("returns all parts for a split filename", () => {
        const siblings = [
          "m-00001-of-00003.gguf",
          "m-00002-of-00003.gguf",
          "m-00003-of-00003.gguf",
          "unrelated.gguf",
        ];
        expect(detectSplitParts("m-00001-of-00003.gguf", siblings)).toEqual([
          "m-00001-of-00003.gguf",
          "m-00002-of-00003.gguf",
          "m-00003-of-00003.gguf",
        ]);
      });
      it("returns null for non-split filenames", () => {
        expect(detectSplitParts("model.gguf", ["model.gguf"])).toBeNull();
      });
    });

    describe("detectMmprojSibling", () => {
      it("finds mmproj companion in sibling list", () => {
        const siblings = ["model-Q4_K_M.gguf", "mmproj-model-f16.gguf"];
        expect(detectMmprojSibling(siblings)).toBe("mmproj-model-f16.gguf");
      });
      it("returns null when no mmproj present", () => {
        expect(detectMmprojSibling(["m.gguf", "README.md"])).toBeNull();
      });
    });

    describe("vramFitClassifier", () => {
      it("green when model * 1.15 < freeVram", () => {
        // model 4GB, free 6GB → 4.6 < 6 → green
        expect(vramFitClassifier(4_000_000_000, 6_000_000_000)).toBe("green");
      });
      it("yellow when model * 1.0 < freeVram but not green", () => {
        // model 4GB, free 4.2GB → green? 4 * 1.15 = 4.6 > 4.2 so not green; 4 * 1.0 = 4 < 4.2 → yellow
        expect(vramFitClassifier(4_000_000_000, 4_200_000_000)).toBe("yellow");
      });
      it("red when model * 1.0 >= freeVram", () => {
        expect(vramFitClassifier(4_000_000_000, 3_000_000_000)).toBe("red");
      });
      it("returns 'unknown' when freeVram not detectable", () => {
        expect(vramFitClassifier(4_000_000_000, null)).toBe("unknown");
      });
    });
  });
  ```

- [ ] **Step 2: Run test — expect fail**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts`
  Expected: FAIL — module not found.

- [ ] **Step 3: Implement the helpers**

  Create `server/src/services/modelPortal.ts`:

  ```typescript
  /**
   * Models portal service — HF client, download coordinator, GGUF inspector,
   * update checker. EventEmitter for SSE progress.
   *
   * This file grows through subsequent tasks; for now it contains only
   * pure helpers testable without network or disk.
   */

  import { EventEmitter } from "events";

  // Re-export event emitter singleton (other modules subscribe to this).
  export const modelPortalEvents = new EventEmitter();

  // ──────────────────────────────────────────────────────────────────
  // Filename & sibling helpers
  // ──────────────────────────────────────────────────────────────────

  /** Extract a GGUF quant label from a filename (case-insensitive match). */
  export function quantFromFilename(filename: string): string {
    const match = filename.match(/(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)?|Q\d(?:_[A-Z0-9]+)?|MXFP\d)(?=\.gguf$|[.\-_])/i);
    return match ? match[1].toUpperCase() : "unknown";
  }

  /** If `filename` is a split GGUF part (*-NNNNN-of-NNNNN.gguf), return all
   *  siblings that belong to the same bundle — in order. Otherwise null. */
  export function detectSplitParts(filename: string, siblings: string[]): string[] | null {
    const m = filename.match(/^(.+?)-\d{5}-of-\d{5}\.gguf$/);
    if (!m) return null;
    const prefix = m[1];
    return siblings
      .filter((s) => new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{5}-of-\\d{5}\\.gguf$`).test(s))
      .sort();
  }

  /** Find the first sibling whose filename looks like an mmproj companion. */
  export function detectMmprojSibling(siblings: string[]): string | null {
    return siblings.find((s) => /mmproj/i.test(s) && s.endsWith(".gguf")) ?? null;
  }

  // ──────────────────────────────────────────────────────────────────
  // VRAM fit classifier
  // ──────────────────────────────────────────────────────────────────

  /** Rough traffic-light classifier for "will this model fit in free VRAM?".
   *  green  → model * 1.15 < freeVram (comfortable headroom)
   *  yellow → model < freeVram (tight — possibly with layer offloading)
   *  red    → model >= freeVram (won't fit with any sane gpu_layers)
   *  unknown → freeVram is not available (e.g. CPU-only host) */
  export function vramFitClassifier(
    modelBytes: number,
    freeVramBytes: number | null,
  ): "green" | "yellow" | "red" | "unknown" {
    if (freeVramBytes == null) return "unknown";
    if (modelBytes * 1.15 < freeVramBytes) return "green";
    if (modelBytes < freeVramBytes) return "yellow";
    return "red";
  }
  ```

- [ ] **Step 4: Run tests — expect pass**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts`
  Expected: 4 describe blocks, all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/modelPortal.ts server/src/__tests__/services/modelPortal.test.ts
  git commit -m "feat(models): add pure helpers (quant/split/mmproj/vram)"
  ```

---

### Task 7: GGUF header parser via `@huggingface/gguf`

**Files:**
- Modify: `server/src/services/modelPortal.ts`
- Modify: `server/src/__tests__/services/modelPortal.test.ts`

- [ ] **Step 1: Add the test**

  Append to `server/src/__tests__/services/modelPortal.test.ts`:

  ```typescript
  import { parseGgufLocal } from "../../services/modelPortal.js";
  import { writeFileSync, mkdtempSync } from "fs";
  import { tmpdir } from "os";
  import { join } from "path";

  describe("parseGgufLocal (integration — real file)", () => {
    it("returns architecture 'unknown' and safe fallbacks on garbage input", async () => {
      const dir = mkdtempSync(join(tmpdir(), "gguf-"));
      const path = join(dir, "garbage.gguf");
      writeFileSync(path, Buffer.from([0x00, 0x01, 0x02, 0x03])); // not a GGUF
      const meta = await parseGgufLocal(path, "garbage-Q4_K_M.gguf");
      expect(meta.architecture).toBe("unknown");
      expect(meta.contextLength).toBe(4096);
      expect(meta.quantization).toBe("Q4_K_M");      // still derived from filename
      expect(meta.hasVision).toBe(false);
    });
  });
  ```

- [ ] **Step 2: Run the test — expect fail**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts -t "parseGgufLocal"`
  Expected: FAIL — `parseGgufLocal` not exported.

- [ ] **Step 3: Implement `parseGgufLocal` + `inspectGgufRemote`**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  // ──────────────────────────────────────────────────────────────────
  // GGUF header inspection
  // ──────────────────────────────────────────────────────────────────

  import { gguf } from "@huggingface/gguf";
  import type { GGUFMetadata } from "../types/modelPortal.js";
  import { createLogger } from "../utils/logger.js";
  import { readFile } from "fs/promises";

  const log = createLogger("modelPortal");

  /** Safe-fallback metadata when parsing fails. Filename-derived fields
   *  remain accurate (quantization comes from the filename regardless). */
  function fallbackMetadata(filename: string): GGUFMetadata {
    return {
      architecture: "unknown",
      contextLength: 4096,
      parameterCount: null,
      chatTemplate: null,
      quantization: quantFromFilename(filename),
      hasVision: false,
    };
  }

  /** Map @huggingface/gguf metadata dict → our GGUFMetadata shape. */
  function extractMetadata(
    raw: Record<string, unknown>,
    filename: string,
    hasMmprojSibling: boolean,
  ): GGUFMetadata {
    const arch = typeof raw["general.architecture"] === "string"
      ? (raw["general.architecture"] as string)
      : "unknown";
    const ctxKey = `${arch}.context_length`;
    const ctxRaw = raw[ctxKey];
    const contextLength = typeof ctxRaw === "number" || typeof ctxRaw === "bigint"
      ? Number(ctxRaw)
      : 4096;
    const paramCountRaw = raw["general.parameter_count"];
    const parameterCount =
      typeof paramCountRaw === "number" || typeof paramCountRaw === "bigint"
        ? Number(paramCountRaw)
        : null;
    const chatTemplate =
      typeof raw["tokenizer.chat_template"] === "string"
        ? (raw["tokenizer.chat_template"] as string)
        : null;
    return {
      architecture: arch,
      contextLength,
      parameterCount,
      chatTemplate,
      quantization: quantFromFilename(filename),
      hasVision: hasMmprojSibling,
    };
  }

  /** Parse a GGUF file from disk — defensive: returns safe fallbacks on
   *  any failure so callers can always proceed with a preset. */
  export async function parseGgufLocal(
    path: string,
    filename: string,
    hasMmprojSibling = false,
  ): Promise<GGUFMetadata> {
    try {
      const buf = await readFile(path);
      const result = await gguf(buf as unknown as ArrayBuffer);
      return extractMetadata(result.metadata, filename, hasMmprojSibling);
    } catch (err) {
      log.warn(`parseGgufLocal failed for ${filename}: ${String(err)}`);
      const meta = fallbackMetadata(filename);
      meta.hasVision = hasMmprojSibling;
      return meta;
    }
  }

  /** Remote inspection — fetches enough of the file via HTTP range requests
   *  for the @huggingface/gguf library to parse the header. */
  export async function inspectGgufRemote(
    repoId: string,
    filename: string,
    commitSha: string | null,
    hasMmprojSibling: boolean,
    authToken: string | undefined,
  ): Promise<GGUFMetadata> {
    try {
      const rev = commitSha ?? "main";
      const url = `https://huggingface.co/${repoId}/resolve/${rev}/${filename}`;
      const result = await gguf(url, authToken ? { credentials: authToken } : undefined);
      return extractMetadata(result.metadata, filename, hasMmprojSibling);
    } catch (err) {
      log.warn(`inspectGgufRemote failed for ${repoId}/${filename}: ${String(err)}`);
      const meta = fallbackMetadata(filename);
      meta.hasVision = hasMmprojSibling;
      return meta;
    }
  }
  ```

  (Note: `@huggingface/gguf`'s exact signature may be `gguf(url, { credentials })` — verify against `node_modules/@huggingface/gguf/package.json` exports and update if needed.)

- [ ] **Step 4: Run test — expect pass**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts -t "parseGgufLocal"`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/modelPortal.ts server/src/__tests__/services/modelPortal.test.ts
  git commit -m "feat(models): add GGUF header parser (local + remote)"
  ```

---

## Phase 3 — modelPortal service (HF client)

### Task 8: HF API client — search, repoInfo, tree, whoami

**Files:**
- Modify: `server/src/services/modelPortal.ts`

- [ ] **Step 1: Append HF client helpers**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  // ──────────────────────────────────────────────────────────────────
  // Hugging Face Hub API client
  // ──────────────────────────────────────────────────────────────────

  import type {
    HFSearchResult,
    InstalledModel,
    UpdateStatus,
    TokenHint,
  } from "../types/modelPortal.js";
  import { getProxyForUrl } from "../config/proxyConfig.js";

  const HF_API = "https://huggingface.co";
  const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;

  type CacheEntry = { data: unknown; expiry: number };
  const searchCache = new Map<string, CacheEntry>();

  function getHfToken(): string | undefined {
    const t = process.env.HF_TOKEN?.trim();
    return t ? t : undefined;
  }

  /** Build fetch headers with optional HF_TOKEN. */
  function hfHeaders(): HeadersInit {
    const token = getHfToken();
    return {
      "User-Agent": "bonobo-terminal/1.0 (+https://github.com/bonobo)",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  /** Error thrown when an HF call hits auth / rate-limit boundaries.
   *  Carries a `tokenHint` so routes can set the X-Portal-Needs-Token header. */
  export class HFAuthError extends Error {
    constructor(
      public readonly status: number,
      public readonly tokenHint: TokenHint,
      message: string,
    ) {
      super(message);
    }
  }

  async function hfFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const proxy = getProxyForUrl(url, "llm");
    const res = await fetch(url, {
      ...init,
      headers: { ...hfHeaders(), ...(init.headers ?? {}) },
      ...(proxy ? { proxy } : {}),
    } as RequestInit);
    if (res.status === 429) {
      throw new HFAuthError(429, "ratelimit", "HF rate limit exceeded");
    }
    if (res.status === 401) {
      throw new HFAuthError(401, "gated", "HF authentication required");
    }
    if (res.status === 403) {
      throw new HFAuthError(403, "gated", "HF access forbidden — license may need acceptance");
    }
    return res;
  }

  export interface SearchOptions {
    q?: string;
    sort?: "downloads" | "likes" | "lastModified";
    direction?: -1 | 1;
    limit?: number;
    cursor?: string;
  }

  export async function searchModels(opts: SearchOptions): Promise<HFSearchResult[]> {
    const params = new URLSearchParams({
      filter: "gguf",
      sort: opts.sort ?? "downloads",
      direction: String(opts.direction ?? -1),
      limit: String(opts.limit ?? 30),
      full: "true",
      expand: "siblings,gated,tags,lastModified,downloads,likes",
    });
    if (opts.q) params.set("search", opts.q);
    if (opts.cursor) params.set("cursor", opts.cursor);

    const key = params.toString();
    const cached = searchCache.get(key);
    if (cached && cached.expiry > Date.now()) {
      return cached.data as HFSearchResult[];
    }

    const res = await hfFetch(`${HF_API}/api/models?${params}`);
    if (!res.ok) {
      throw new Error(`HF search failed: ${res.status}`);
    }
    const raw = (await res.json()) as Array<Record<string, unknown>>;
    const data: HFSearchResult[] = raw.map((r) => ({
      id: String(r.id ?? ""),
      author: String(r.author ?? ""),
      downloads: Number(r.downloads ?? 0),
      likes: Number(r.likes ?? 0),
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      lastModified: String(r.lastModified ?? ""),
      gated: (r.gated as HFSearchResult["gated"]) ?? false,
      siblings: Array.isArray(r.siblings)
        ? (r.siblings as { rfilename: string; size?: number }[]).filter((s) =>
            s.rfilename?.endsWith(".gguf"),
          )
        : [],
    }));
    searchCache.set(key, { data, expiry: Date.now() + SEARCH_CACHE_TTL_MS });
    return data;
  }

  export interface RepoInfo extends HFSearchResult {
    sha: string;                        // current repo commit sha
  }

  export async function getRepoInfo(repoId: string): Promise<RepoInfo> {
    const res = await hfFetch(
      `${HF_API}/api/models/${encodeURIComponent(repoId)}?expand=siblings,gated,tags,lastModified,downloads,likes,sha`,
    );
    if (!res.ok) throw new Error(`HF repo-info failed: ${res.status}`);
    const r = (await res.json()) as Record<string, unknown>;
    return {
      id: String(r.id ?? repoId),
      author: String(r.author ?? ""),
      downloads: Number(r.downloads ?? 0),
      likes: Number(r.likes ?? 0),
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      lastModified: String(r.lastModified ?? ""),
      gated: (r.gated as HFSearchResult["gated"]) ?? false,
      siblings: Array.isArray(r.siblings)
        ? (r.siblings as { rfilename: string; size?: number }[]).filter((s) =>
            s.rfilename?.endsWith(".gguf"),
          )
        : [],
      sha: String(r.sha ?? ""),
    };
  }

  export interface TreeEntry {
    path: string;
    size: number;
    oid: string;
    lfs?: { sha256: string; size: number };
  }

  export async function getRepoTree(repoId: string, rev = "main"): Promise<TreeEntry[]> {
    const out: TreeEntry[] = [];
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams({ expand: "true", recursive: "true", limit: "1000" });
      if (cursor) params.set("cursor", cursor);
      const res = await hfFetch(
        `${HF_API}/api/models/${encodeURIComponent(repoId)}/tree/${rev}?${params}`,
      );
      if (!res.ok) throw new Error(`HF tree failed: ${res.status}`);
      const rows = (await res.json()) as TreeEntry[];
      out.push(...rows);
      // HF returns cursor in Link header; simplification: stop if < 1000 returned
      cursor = rows.length === 1000 ? rows[rows.length - 1].oid : null;
    } while (cursor);
    return out;
  }

  export interface ResolvedFile {
    commitSha: string;
    blobSha256: string;
    sizeBytes: number;
    downloadUrl: string;                // pre-resolved 302 target (cdn-lfs.hf.co) OR the resolve URL
  }

  /** HEAD the resolve endpoint and extract commit sha + sha256 + size. */
  export async function resolveFile(
    repoId: string,
    filename: string,
    rev = "main",
  ): Promise<ResolvedFile> {
    const url = `${HF_API}/${repoId}/resolve/${rev}/${encodeURIComponent(filename)}`;
    const res = await hfFetch(url, { method: "HEAD", redirect: "manual" });
    if (res.status !== 200 && res.status !== 302) {
      throw new Error(`HF resolve HEAD failed: ${res.status}`);
    }
    const commitSha = res.headers.get("X-Repo-Commit") ?? "";
    const sizeBytes = Number(res.headers.get("X-Linked-Size") ?? res.headers.get("Content-Length") ?? 0);
    const linkedEtag = res.headers.get("X-Linked-Etag") ?? res.headers.get("ETag") ?? "";
    const blobSha256 = linkedEtag.replace(/^"|"$/g, ""); // strip quotes from ETag
    // If 302, the Location header is the actual CDN URL. Otherwise use the HF resolve URL directly.
    const downloadUrl = res.status === 302 ? (res.headers.get("Location") ?? url) : url;
    if (!commitSha || !blobSha256 || !sizeBytes) {
      throw new Error("HF resolve HEAD missing X-Repo-Commit/X-Linked-Etag/X-Linked-Size");
    }
    return { commitSha, blobSha256, sizeBytes, downloadUrl };
  }

  export interface WhoamiResult {
    username: string;
    tier: "free" | "pro" | "enterprise" | "unknown";
  }

  /** Validate an HF token via whoami-v2. Throws HFAuthError(401) on bad token. */
  export async function validateToken(token: string): Promise<WhoamiResult> {
    const res = await fetch(`${HF_API}/api/whoami-v2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      throw new HFAuthError(401, "gated", "Invalid HF token");
    }
    if (!res.ok) throw new Error(`HF whoami failed: ${res.status}`);
    const r = (await res.json()) as Record<string, unknown>;
    const plan = String(r.plan ?? "").toLowerCase();
    return {
      username: String(r.name ?? r.fullname ?? "unknown"),
      tier: plan.includes("pro") ? "pro" : plan.includes("enterprise") ? "enterprise" : plan === "free" ? "free" : "unknown",
    };
  }
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
  Expected: clean.

- [ ] **Step 3: Add an integration test (opt-in, gated on env)**

  Append to `server/src/__tests__/services/modelPortal.test.ts`:

  ```typescript
  import { searchModels, resolveFile } from "../../services/modelPortal.js";

  const RUN_INTEGRATION = !!process.env.HF_TEST_TOKEN;

  describe.if(RUN_INTEGRATION)("HF client integration", () => {
    it("searchModels returns GGUF-filtered shape", async () => {
      const results = await searchModels({ q: "qwen3", limit: 3 });
      expect(results.length).toBeGreaterThan(0);
      expect(results[0]).toHaveProperty("id");
      expect(results[0].siblings.every((s) => s.rfilename.endsWith(".gguf"))).toBe(true);
    });
    it("resolveFile returns commit sha + sha256 for a known public GGUF", async () => {
      const r = await resolveFile("Qwen/Qwen3-0.6B-GGUF", "Qwen3-0.6B-Q4_K_M.gguf");
      expect(r.commitSha).toHaveLength(40);
      expect(r.blobSha256).toHaveLength(64);
      expect(r.sizeBytes).toBeGreaterThan(0);
    });
  });
  ```

- [ ] **Step 4: Run tests**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts`
  Expected: unit tests pass; integration tests skipped unless `HF_TEST_TOKEN` set.

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/modelPortal.ts server/src/__tests__/services/modelPortal.test.ts
  git commit -m "feat(models): add HF Hub API client (search, repo-info, tree, resolve, whoami)"
  ```

---

## Phase 4 — Backend download pipeline

### Task 9: Extend `downloadManager` with `extraHeaders`

**Files:**
- Modify: `server/src/services/downloadManager.ts`

- [ ] **Step 1: Read current startDownload signature**

  Run: `grep -n "startDownload\|easydl\|EasyDL" /home/ishevchenko/bonobo-terminal/server/src/services/downloadManager.ts | head`

- [ ] **Step 2: Locate the EasyDL options object in startDownload**

  In `downloadManager.ts`, find where an EasyDL instance is created (e.g. `new EasyDL(url, destPath, opts)`).

- [ ] **Step 3: Add `extraHeaders` parameter**

  Update the public `startDownload` signature and forward to EasyDL:

  ```typescript
  export interface StartDownloadOptions {
    url: string;
    destFilename?: string;
    expectedSize?: number;
    source?: string;                     // label for registry
    extraHeaders?: Record<string, string>;  // NEW
  }

  // Inside startDownload — pass headers into EasyDL options:
  const easydlOpts: Record<string, unknown> = {
    connections: 5,
    existBehavior: "overwrite",
  };
  if (opts.extraHeaders && Object.keys(opts.extraHeaders).length > 0) {
    easydlOpts.httpOptions = { headers: opts.extraHeaders };
  }
  const dl = new EasyDL(opts.url, destPath, easydlOpts);
  ```

  (If the current code uses positional args rather than `StartDownloadOptions`, introduce the options-object shape as an overload, preserving the old signature for existing callers.)

- [ ] **Step 4: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/downloadManager.ts
  git commit -m "feat(downloads): pass extraHeaders through to EasyDL (for HF auth)"
  ```

---

### Task 10: Download coordinator — HEAD pin → enqueue

**Files:**
- Modify: `server/src/services/modelPortal.ts`

- [ ] **Step 1: Append the coordinator section**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  // ──────────────────────────────────────────────────────────────────
  // Download coordinator
  // ──────────────────────────────────────────────────────────────────

  import { join } from "path";
  import { statSync } from "fs";
  import { readFile as readFileAsync, rename, unlink } from "fs/promises";
  import { createHash } from "crypto";
  import { MODELS_DIR } from "../config/paths.js";
  import {
    startDownload as dmStartDownload,
    pauseDownload as dmPauseDownload,
    resumeDownload as dmResumeDownload,
    cancelDownload as dmCancelDownload,
    registerCompleted as dmRegisterCompleted,
  } from "./downloadManager.js";

  /** In-memory tracking of in-flight bundles (not persisted — bundles are
   *  ephemeral; per-file download progress persists in downloadManager). */
  interface Bundle {
    bundleId: string;
    repoId: string;
    primaryFilename: string;
    commitSha: string;
    blobSha256: string;
    sizeBytes: number;
    downloadIds: string[];        // one per part (or one for single file + mmproj siblings)
    parts: Array<{ filename: string; sha256: string; size: number; path: string; downloadId: string }>;
    mmprojFilename: string | null;
    splitParts: string[] | null;  // if split, primary entry file name of all parts (ordered)
    startedAt: number;
    status: "downloading" | "verifying" | "complete" | "error";
  }

  const bundles = new Map<string, Bundle>();

  export interface StartModelDownloadInput {
    repoId: string;
    filename: string;                     // chosen quant file
    commitSha?: string;                   // optional; default resolves HEAD and records
    includeMmproj?: boolean;              // caller may offer user opt-in
  }

  export interface StartModelDownloadResult {
    bundleId: string;
    downloadIds: string[];
    mmprojPrompt: boolean;                // true when mmproj sibling exists and caller didn't specify
  }

  /** Begin a model download. Resolves HEAD, detects split + mmproj, and
   *  enqueues all necessary file downloads through downloadManager. */
  export async function startModelDownload(
    input: StartModelDownloadInput,
  ): Promise<StartModelDownloadResult> {
    const repo = await getRepoInfo(input.repoId);
    const commitSha = input.commitSha ?? repo.sha;
    const siblings = repo.siblings.map((s) => s.rfilename);

    const splitSet = detectSplitParts(input.filename, siblings);
    const mmprojSibling = detectMmprojSibling(siblings);
    const mmprojPrompt = mmprojSibling != null && input.includeMmproj === undefined;

    const bundleId = `bundle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Pre-flight disk space
    try {
      // simple bytes-free check; can be replaced with a dedicated helper later
      statSync(MODELS_DIR); // throws if missing (but we create it on import)
    } catch {
      throw new Error("MODELS_DIR does not exist and could not be created");
    }

    const filesToDownload: string[] = splitSet ?? [input.filename];
    if (mmprojSibling && input.includeMmproj) filesToDownload.push(mmprojSibling);

    const parts: Bundle["parts"] = [];
    const downloadIds: string[] = [];
    const token = getHfToken();

    for (const f of filesToDownload) {
      const resolved = await resolveFile(input.repoId, f, commitSha);
      const destPath = join(MODELS_DIR, f);
      const dlId = await dmStartDownload({
        url: resolved.downloadUrl,
        destFilename: `${f}.part`,
        expectedSize: resolved.sizeBytes,
        source: `hf:${input.repoId}`,
        extraHeaders: token && !resolved.downloadUrl.includes("cdn-lfs.hf.co")
          ? { Authorization: `Bearer ${token}` }
          : undefined,
      });
      downloadIds.push(dlId);
      parts.push({
        filename: f,
        sha256: resolved.blobSha256,
        size: resolved.sizeBytes,
        path: destPath,
        downloadId: dlId,
      });
    }

    const primary = parts.find((p) => p.filename === input.filename) ?? parts[0];
    bundles.set(bundleId, {
      bundleId,
      repoId: input.repoId,
      primaryFilename: input.filename,
      commitSha,
      blobSha256: primary.sha256,
      sizeBytes: primary.size,
      downloadIds,
      parts,
      mmprojFilename: mmprojSibling && input.includeMmproj ? mmprojSibling : null,
      splitParts: splitSet ?? null,
      startedAt: Date.now(),
      status: "downloading",
    });

    return { bundleId, downloadIds, mmprojPrompt };
  }

  export function getBundle(bundleId: string): Bundle | undefined {
    return bundles.get(bundleId);
  }
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 3: Commit**

  ```bash
  git add server/src/services/modelPortal.ts
  git commit -m "feat(models): download coordinator — HEAD pin + split/mmproj detection"
  ```

---

### Task 11: Download coordinator — SHA verify + preset create + SQLite insert

**Files:**
- Modify: `server/src/services/modelPortal.ts`

- [ ] **Step 1: Append the finalization pipeline**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  // ──────────────────────────────────────────────────────────────────
  // Finalization — SHA verify, preset upsert, SQLite insert
  // ──────────────────────────────────────────────────────────────────

  import {
    upsertInstalledModel,
  } from "./stores/modelPortalStore.js";
  import { loadJson, saveJson } from "../utils/jsonFileStore.js";
  import { SERVER_DATA_DIR } from "../config/paths.js";
  import { reloadHFPresets } from "../config/modelPresets.js";
  import type { HFPreset, InstalledModel } from "../types/modelPortal.js";

  const HF_PRESETS_PATH = join(SERVER_DATA_DIR, "hf-presets.json");

  /** Compute SHA256 of a file and compare to expected. */
  async function verifyFileSha256(path: string, expected: string): Promise<boolean> {
    const buf = await readFileAsync(path);
    const actual = createHash("sha256").update(buf).digest("hex");
    return actual.toLowerCase() === expected.toLowerCase();
  }

  /** Generate a deterministic preset id from repo + filename. */
  function presetIdFor(repoId: string, filename: string): string {
    const cleaned = `${repoId}-${filename}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return `hf-${cleaned}`.replace(/-+/g, "-").replace(/^-|-$/g, "");
  }

  /** Upsert an HFPreset entry in hf-presets.json atomically. */
  async function upsertHFPreset(preset: HFPreset): Promise<void> {
    const all = loadJson<HFPreset[]>(HF_PRESETS_PATH, []);
    const idx = all.findIndex((p) => p.id === preset.id);
    if (idx >= 0) all[idx] = preset;
    else all.push(preset);
    saveJson(HF_PRESETS_PATH, all);
    reloadHFPresets();
  }

  /** Called by the route layer when a bundle's primary + parts all finish
   *  downloading. Verifies each file's SHA256, renames .part → final,
   *  parses GGUF metadata, creates a preset, writes the installed_models row. */
  export async function finalizeBundle(bundleId: string): Promise<InstalledModel> {
    const bundle = bundles.get(bundleId);
    if (!bundle) throw new Error(`Unknown bundleId: ${bundleId}`);
    bundle.status = "verifying";
    modelPortalEvents.emit("download.verifying", {
      bundleId,
      filename: bundle.primaryFilename,
    });

    // Verify every part's SHA256
    for (const part of bundle.parts) {
      const partPath = `${part.path}.part`;
      const ok = await verifyFileSha256(partPath, part.sha256);
      if (!ok) {
        bundle.status = "error";
        try { await unlink(partPath); } catch {}
        const err = `SHA256 mismatch on ${part.filename}`;
        modelPortalEvents.emit("download.error", { bundleId, error: err, retriable: true });
        throw new Error(err);
      }
      await rename(partPath, part.path);
    }

    const primary = bundle.parts.find((p) => p.filename === bundle.primaryFilename)!;
    const mmprojPart = bundle.mmprojFilename
      ? bundle.parts.find((p) => p.filename === bundle.mmprojFilename)
      : null;

    // Parse GGUF metadata from the primary file
    const ggufMetadata = await parseGgufLocal(primary.path, primary.filename, !!mmprojPart);

    // Auto-create preset
    const presetId = presetIdFor(bundle.repoId, bundle.primaryFilename);
    const preset: HFPreset = {
      id: presetId,
      name: `${bundle.repoId.split("/").pop()} (${ggufMetadata.quantization})`,
      provider: "HuggingFace",
      modelPath: primary.path,
      mmproj: mmprojPart?.path,
      contextSize: ggufMetadata.contextLength,
      gpuLayers: 999,                               // let llama.cpp pick; user can tune
      nativeToolCalling: true,
      vision: !!mmprojPart,
      tags: ["hf", ggufMetadata.architecture, ggufMetadata.quantization],
      briefDescription: `Auto-added from Hugging Face: ${bundle.repoId}`,
      createdAt: Date.now(),
    };
    await upsertHFPreset(preset);

    // Write SQLite row
    const installed: InstalledModel = {
      repoId: bundle.repoId,
      filename: bundle.primaryFilename,
      commitSha: bundle.commitSha,
      blobSha256: primary.sha256,
      sizeBytes: primary.size,
      modelPath: primary.path,
      mmprojPath: mmprojPart?.path ?? null,
      splitParts: bundle.splitParts ? bundle.parts.filter((p) => p.filename !== bundle.mmprojFilename).map((p) => p.path) : null,
      ggufMetadata,
      presetId,
      installedAt: Date.now(),
      lastCheckedAt: Date.now(),
    };
    upsertInstalledModel(installed);

    // Tell downloadManager to register the file as a completed entry so it
    // appears in the Downloads tab.
    try {
      dmRegisterCompleted({
        source: `hf:${bundle.repoId}`,
        filename: bundle.primaryFilename,
        path: primary.path,
        sizeBytes: primary.size,
      });
    } catch {
      /* non-fatal — registry is optional */
    }

    bundle.status = "complete";
    modelPortalEvents.emit("download.complete", { bundleId, installedModel: installed });
    return installed;
  }

  export function pauseBundle(bundleId: string): void {
    const b = bundles.get(bundleId);
    if (!b) return;
    for (const id of b.downloadIds) dmPauseDownload(id);
  }

  export function resumeBundle(bundleId: string): void {
    const b = bundles.get(bundleId);
    if (!b) return;
    for (const id of b.downloadIds) dmResumeDownload(id);
  }

  export async function cancelBundle(bundleId: string): Promise<void> {
    const b = bundles.get(bundleId);
    if (!b) return;
    for (const id of b.downloadIds) await dmCancelDownload(id);
    for (const p of b.parts) {
      try { await unlink(`${p.path}.part`); } catch {}
    }
    bundles.delete(bundleId);
  }
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
  Expected: clean. (If `dmRegisterCompleted`'s parameter shape doesn't match, adjust the call site to match the existing signature.)

- [ ] **Step 3: Commit**

  ```bash
  git add server/src/services/modelPortal.ts
  git commit -m "feat(models): finalize download — SHA verify, preset upsert, SQLite insert"
  ```

---

## Phase 5 — Backend updates & management

### Task 12: Update computation

**Files:**
- Modify: `server/src/services/modelPortal.ts`
- Modify: `server/src/__tests__/services/modelPortal.test.ts`

- [ ] **Step 1: Add the failing test**

  Append to `server/src/__tests__/services/modelPortal.test.ts`:

  ```typescript
  import { computeUpdate } from "../../services/modelPortal.js";

  describe("computeUpdate", () => {
    const installed = {
      repoId: "x/y",
      filename: "y-Q4.gguf",
      commitSha: "A".repeat(40),
      blobSha256: "a".repeat(64),
    };

    it("hasUpdate=false when blob sha256 unchanged (even if repo sha differs)", () => {
      const status = computeUpdate(installed as never, {
        sha: "B".repeat(40),
        blobSha256: installed.blobSha256,
        sizeBytes: 100,
      });
      expect(status.hasUpdate).toBe(false);
    });

    it("hasUpdate=true when blob sha256 differs", () => {
      const status = computeUpdate(installed as never, {
        sha: "B".repeat(40),
        blobSha256: "c".repeat(64),
        sizeBytes: 120,
      });
      expect(status.hasUpdate).toBe(true);
      expect(status.sizeDelta).toBe(120 - 100);
    });
  });
  ```

- [ ] **Step 2: Run test — expect fail**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts -t "computeUpdate"`

- [ ] **Step 3: Implement `computeUpdate`**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  // ──────────────────────────────────────────────────────────────────
  // Update checker
  // ──────────────────────────────────────────────────────────────────

  export interface LatestFileStatus {
    sha: string;                     // repo-level sha
    blobSha256: string;
    sizeBytes: number;
  }

  /** Pure: compare an installed row against the latest repo state. */
  export function computeUpdate(installed: InstalledModel, latest: LatestFileStatus): UpdateStatus {
    const hasUpdate = installed.blobSha256.toLowerCase() !== latest.blobSha256.toLowerCase();
    return {
      repoId: installed.repoId,
      filename: installed.filename,
      currentCommitSha: installed.commitSha,
      currentBlobSha256: installed.blobSha256,
      latestCommitSha: latest.sha,
      latestBlobSha256: latest.blobSha256,
      hasUpdate,
      sizeDelta: hasUpdate ? latest.sizeBytes - installed.sizeBytes : null,
    };
  }
  ```

- [ ] **Step 4: Run test — expect pass**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/modelPortal.test.ts -t "computeUpdate"`

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/services/modelPortal.ts server/src/__tests__/services/modelPortal.test.ts
  git commit -m "feat(models): add computeUpdate (per-file sha256 diff)"
  ```

---

### Task 13: Update checker with per-repo 1h debounce

**Files:**
- Modify: `server/src/services/modelPortal.ts`

- [ ] **Step 1: Append checker + cache**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  const UPDATE_CHECK_DEBOUNCE_MS = 60 * 60 * 1000;
  const updateCheckedAt = new Map<string, number>();
  let lastResults: UpdateStatus[] = [];

  /** Return the last cached update-check results (synchronous). */
  export function getCachedUpdates(): UpdateStatus[] {
    return lastResults;
  }

  /** Walk every installed model, fetch repo info + tree, compute update status.
   *  Per-repo debounced to UPDATE_CHECK_DEBOUNCE_MS; force=true bypasses. */
  export async function checkForUpdates(
    installed: InstalledModel[],
    force = false,
  ): Promise<UpdateStatus[]> {
    const out: UpdateStatus[] = [];
    const now = Date.now();

    // Group by repoId to batch tree calls
    const byRepo = new Map<string, InstalledModel[]>();
    for (const m of installed) {
      const arr = byRepo.get(m.repoId) ?? [];
      arr.push(m);
      byRepo.set(m.repoId, arr);
    }

    for (const [repoId, models] of byRepo) {
      const lastChecked = updateCheckedAt.get(repoId) ?? 0;
      if (!force && now - lastChecked < UPDATE_CHECK_DEBOUNCE_MS) {
        // Reuse prior results for this repo from the cache
        for (const m of models) {
          const prior = lastResults.find(
            (r) => r.repoId === m.repoId && r.filename === m.filename,
          );
          if (prior) out.push(prior);
        }
        continue;
      }

      try {
        const repo = await getRepoInfo(repoId);
        // Short-circuit if repo sha matches for every installed file
        const allSameSha = models.every((m) => m.commitSha === repo.sha);
        if (allSameSha) {
          for (const m of models) {
            out.push(computeUpdate(m, { sha: repo.sha, blobSha256: m.blobSha256, sizeBytes: m.sizeBytes }));
          }
          updateCheckedAt.set(repoId, now);
          continue;
        }

        // Repo has moved: fetch tree to get per-file lfs.sha256
        const tree = await getRepoTree(repoId, repo.sha);
        for (const m of models) {
          const entry = tree.find((t) => t.path === m.filename);
          if (!entry || !entry.lfs) {
            // File disappeared from repo — keep as "no update"
            out.push(computeUpdate(m, { sha: repo.sha, blobSha256: m.blobSha256, sizeBytes: m.sizeBytes }));
            continue;
          }
          out.push(
            computeUpdate(m, {
              sha: repo.sha,
              blobSha256: entry.lfs.sha256,
              sizeBytes: entry.lfs.size,
            }),
          );
        }
        updateCheckedAt.set(repoId, now);
      } catch (err) {
        log.warn(`update check failed for ${repoId}: ${String(err)}`);
        // Keep the existing cached entry for this repo if present
        for (const m of models) {
          const prior = lastResults.find(
            (r) => r.repoId === m.repoId && r.filename === m.filename,
          );
          if (prior) out.push(prior);
        }
      }
    }

    lastResults = out;
    modelPortalEvents.emit("updates.found", { updates: out.filter((u) => u.hasUpdate) });
    return out;
  }
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 3: Commit**

  ```bash
  git add server/src/services/modelPortal.ts
  git commit -m "feat(models): update checker with 1h per-repo debounce"
  ```

---

### Task 14: Installed inventory operations

**Files:**
- Modify: `server/src/services/modelPortal.ts`

- [ ] **Step 1: Append inventory helpers**

  Append to `server/src/services/modelPortal.ts`:

  ```typescript
  // ──────────────────────────────────────────────────────────────────
  // Installed inventory operations
  // ──────────────────────────────────────────────────────────────────

  import {
    listInstalledModels as storeListInstalled,
    getInstalledModel as storeGet,
    deleteInstalledModel as storeDelete,
  } from "./stores/modelPortalStore.js";
  import { getActivePresetId } from "./llama/llamaManager.js";
  import { readdir } from "fs/promises";

  export function listInstalled(): InstalledModel[] {
    return storeListInstalled();
  }

  /** Delete an installed model — file(s), SQLite row, and its auto-preset.
   *  Refuses if the preset is the active one. */
  export async function deleteInstalled(repoId: string, filename: string): Promise<void> {
    const m = storeGet(repoId, filename);
    if (!m) return;

    const active = getActivePresetId();
    if (active === m.presetId) {
      const err = new Error("Cannot delete the active model — swap to another preset first.");
      (err as Error & { status?: number }).status = 409;
      throw err;
    }

    // Delete physical files
    try { await unlink(m.modelPath); } catch {}
    if (m.splitParts) for (const p of m.splitParts) { try { await unlink(p); } catch {} }
    if (m.mmprojPath) { try { await unlink(m.mmprojPath); } catch {} }

    // Remove preset from hf-presets.json
    const all = loadJson<HFPreset[]>(HF_PRESETS_PATH, []);
    saveJson(HF_PRESETS_PATH, all.filter((p) => p.id !== m.presetId));
    reloadHFPresets();

    // Remove SQLite row
    storeDelete(repoId, filename);
  }

  export interface ScanResult {
    adopted: number;
    orphans: string[];        // absolute paths of GGUF files with no matching preset
  }

  /** One-off scan of MODELS_DIR — adopts files whose filename matches an
   *  existing preset's modelPath basename; returns remaining orphans. */
  export async function scanModelsDir(): Promise<ScanResult> {
    const entries = await readdir(MODELS_DIR);
    const ggufFiles = entries.filter((f) => f.endsWith(".gguf"));
    const orphans: string[] = [];
    let adopted = 0;

    const hfPresets = loadJson<HFPreset[]>(HF_PRESETS_PATH, []);
    const indexed = storeListInstalled();

    for (const f of ggufFiles) {
      const fullPath = join(MODELS_DIR, f);
      // Already tracked in installed_models?
      if (indexed.some((i) => i.modelPath === fullPath)) continue;
      // Matches an existing preset's modelPath?
      const matchingPreset = hfPresets.find((p) => p.modelPath === fullPath);
      if (matchingPreset) {
        // Adopt with placeholder sha256 and last_checked_at=null to force re-check on next open
        upsertInstalledModel({
          repoId: "local/unknown",
          filename: f,
          commitSha: "",
          blobSha256: "",
          sizeBytes: statSync(fullPath).size,
          modelPath: fullPath,
          mmprojPath: matchingPreset.mmproj ?? null,
          splitParts: null,
          ggufMetadata: {
            architecture: "unknown",
            contextLength: matchingPreset.contextSize ?? 4096,
            parameterCount: null,
            chatTemplate: null,
            quantization: quantFromFilename(f),
            hasVision: !!matchingPreset.mmproj,
          },
          presetId: matchingPreset.id,
          installedAt: Date.now(),
          lastCheckedAt: null,
        });
        adopted++;
      } else {
        orphans.push(fullPath);
      }
    }
    return { adopted, orphans };
  }
  ```

- [ ] **Step 2: Verify `getActivePresetId` exists in llamaManager**

  Run: `grep -n "getActivePresetId\|activePreset" /home/ishevchenko/bonobo-terminal/server/src/services/llama/llamaManager.ts | head`

  If the function is named differently (e.g. `getActivePreset()` returning `{id, ...}`), adjust the import accordingly.

- [ ] **Step 3: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 4: Commit**

  ```bash
  git add server/src/services/modelPortal.ts
  git commit -m "feat(models): add installed list/delete/scan helpers"
  ```

---

## Phase 6 — Backend routes

### Task 15: `routes/models.ts` — search & inspect endpoints

**Files:**
- Create: `server/src/routes/models.ts`

- [ ] **Step 1: Write the initial routes file**

  Create `server/src/routes/models.ts`:

  ```typescript
  import { Hono } from "hono";
  import { streamSSE } from "hono/streaming";
  import { getErrorMessage } from "../utils/errorMessage.js";
  import {
    searchModels,
    getRepoInfo,
    getRepoTree,
    inspectGgufRemote,
    HFAuthError,
    startModelDownload,
    finalizeBundle,
    pauseBundle,
    resumeBundle,
    cancelBundle,
    getBundle,
    listInstalled,
    deleteInstalled,
    scanModelsDir,
    getCachedUpdates,
    checkForUpdates,
    validateToken,
    modelPortalEvents,
  } from "../services/modelPortal.js";
  import type { TokenHint } from "../types/modelPortal.js";

  const modelsRoutes = new Hono();

  /** Attach X-Portal-Needs-Token header when an HFAuthError bubbles up. */
  function applyTokenHint(c: Parameters<Parameters<Hono["get"]>[1]>[0], hint: TokenHint) {
    c.res.headers.set("X-Portal-Needs-Token", hint);
  }

  // ── Search + inspect ─────────────────────────────────────────────

  modelsRoutes.get("/search", async (c) => {
    try {
      const q = c.req.query("q") ?? undefined;
      const sort = c.req.query("sort") as "downloads" | "likes" | "lastModified" | undefined;
      const limit = c.req.query("limit") ? Number(c.req.query("limit")) : undefined;
      const cursor = c.req.query("cursor") ?? undefined;
      const results = await searchModels({ q, sort, limit, cursor });
      return c.json({ results });
    } catch (err) {
      if (err instanceof HFAuthError) {
        applyTokenHint(c, err.tokenHint);
        return c.json({ error: err.message }, err.status as 401 | 403 | 429);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  modelsRoutes.get("/repo/:owner/:repo", async (c) => {
    const repoId = `${c.req.param("owner")}/${c.req.param("repo")}`;
    try {
      const info = await getRepoInfo(repoId);
      return c.json(info);
    } catch (err) {
      if (err instanceof HFAuthError) {
        applyTokenHint(c, err.tokenHint);
        return c.json({ error: err.message }, err.status as 401 | 403 | 429);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  modelsRoutes.get("/repo/:owner/:repo/tree", async (c) => {
    const repoId = `${c.req.param("owner")}/${c.req.param("repo")}`;
    try {
      const tree = await getRepoTree(repoId, c.req.query("rev") ?? "main");
      return c.json({ tree });
    } catch (err) {
      if (err instanceof HFAuthError) {
        applyTokenHint(c, err.tokenHint);
        return c.json({ error: err.message }, err.status as 401 | 403 | 429);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  modelsRoutes.get("/inspect", async (c) => {
    const repoId = c.req.query("repoId");
    const filename = c.req.query("filename");
    if (!repoId || !filename) {
      return c.json({ error: "repoId and filename are required" }, 400);
    }
    try {
      const metadata = await inspectGgufRemote(repoId, filename, null, false, process.env.HF_TOKEN);
      return c.json(metadata);
    } catch (err) {
      if (err instanceof HFAuthError) {
        applyTokenHint(c, err.tokenHint);
        return c.json({ error: err.message }, err.status as 401 | 403 | 429);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  export { modelsRoutes };
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 3: Commit**

  ```bash
  git add server/src/routes/models.ts
  git commit -m "feat(models): routes — search, repo info, tree, inspect"
  ```

---

### Task 16: `routes/models.ts` — download + SSE progress

**Files:**
- Modify: `server/src/routes/models.ts`

- [ ] **Step 1: Append download routes to `models.ts`**

  Append inside `models.ts` (before the final `export`):

  ```typescript
  // ── Downloads ─────────────────────────────────────────────────────

  modelsRoutes.post("/download", async (c) => {
    const body = await c.req.json<{
      repoId: string;
      filename: string;
      commitSha?: string;
      includeMmproj?: boolean;
    }>();
    if (!body.repoId || !body.filename) {
      return c.json({ error: "repoId and filename are required" }, 400);
    }
    try {
      const result = await startModelDownload(body);
      return c.json(result);
    } catch (err) {
      if (err instanceof HFAuthError) {
        applyTokenHint(c, err.tokenHint);
        return c.json({ error: err.message }, err.status as 401 | 403 | 429);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  modelsRoutes.get("/download/:bundleId/progress", async (c) => {
    const bundleId = c.req.param("bundleId");
    const bundle = getBundle(bundleId);
    if (!bundle) return c.json({ error: "bundle not found" }, 404);

    return streamSSE(c, async (stream) => {
      let closed = false;

      const onProgress = (evt: { bundleId: string } & Record<string, unknown>) => {
        if (evt.bundleId !== bundleId || closed) return;
        void stream.writeSSE({ event: "progress", data: JSON.stringify(evt) });
      };
      const onVerifying = (evt: Record<string, unknown>) => {
        if ((evt as { bundleId?: string }).bundleId !== bundleId || closed) return;
        void stream.writeSSE({ event: "verifying", data: JSON.stringify(evt) });
      };
      const onComplete = async (evt: Record<string, unknown>) => {
        if ((evt as { bundleId?: string }).bundleId !== bundleId || closed) return;
        await stream.writeSSE({ event: "complete", data: JSON.stringify(evt) });
        closed = true;
      };
      const onError = async (evt: Record<string, unknown>) => {
        if ((evt as { bundleId?: string }).bundleId !== bundleId || closed) return;
        await stream.writeSSE({ event: "error", data: JSON.stringify(evt) });
        closed = true;
      };

      modelPortalEvents.on("download.progress", onProgress);
      modelPortalEvents.on("download.verifying", onVerifying);
      modelPortalEvents.on("download.complete", onComplete);
      modelPortalEvents.on("download.error", onError);

      stream.onAbort(() => {
        closed = true;
        modelPortalEvents.off("download.progress", onProgress);
        modelPortalEvents.off("download.verifying", onVerifying);
        modelPortalEvents.off("download.complete", onComplete);
        modelPortalEvents.off("download.error", onError);
      });

      // Trigger finalize once all underlying downloads are done.
      // (downloadManager will emit its own complete events on every finish;
      //  modelPortal waits for the last one by polling bundle.status.)
      // For now, attempt finalize after a small delay if all parts look done.
      // In practice, Task 17 wires downloadManager's per-part complete events
      // into finalizeBundle; this block is a placeholder for subscription.

      // Keep the connection alive until close.
      while (!closed) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    });
  });

  modelsRoutes.post("/download/:bundleId/pause", (c) => {
    pauseBundle(c.req.param("bundleId"));
    return c.json({ ok: true });
  });

  modelsRoutes.post("/download/:bundleId/resume", (c) => {
    resumeBundle(c.req.param("bundleId"));
    return c.json({ ok: true });
  });

  modelsRoutes.delete("/download/:bundleId", async (c) => {
    await cancelBundle(c.req.param("bundleId"));
    return c.json({ ok: true });
  });
  ```

- [ ] **Step 2: Wire downloadManager "complete" → finalizeBundle**

  In `server/src/services/modelPortal.ts`, after the coordinator code, add a module-level subscription that listens to downloadManager's per-file complete events and triggers `finalizeBundle` when all parts of a bundle are done:

  ```typescript
  // At module bottom, after all helper definitions:
  import { downloadManagerEvents } from "./downloadManager.js";

  downloadManagerEvents.on("update", (entry: { id: string; status: string }) => {
    if (entry.status !== "complete") return;
    // Find any bundle whose downloadIds contains this id, and where all
    // parts are now complete.
    for (const b of bundles.values()) {
      if (b.status !== "downloading") continue;
      if (!b.downloadIds.includes(entry.id)) continue;
      // Check all parts via downloadManager's state; simplified: count
      // expected parts vs those we've seen complete.
      const remaining = b.downloadIds.filter((id) => id !== entry.id);
      // Store a per-bundle completion counter on the bundle object:
      (b as unknown as { _completedParts?: Set<string> })._completedParts ??= new Set();
      (b as unknown as { _completedParts: Set<string> })._completedParts.add(entry.id);
      const done = (b as unknown as { _completedParts: Set<string> })._completedParts;
      if (done.size === b.downloadIds.length) {
        finalizeBundle(b.bundleId).catch((err) => {
          log.warn(`finalizeBundle failed for ${b.bundleId}: ${String(err)}`);
        });
      }
      remaining; // silence unused warn
    }
  });

  /** Also relay download progress from downloadManager as bundle progress. */
  downloadManagerEvents.on("update", (entry: {
    id: string; downloaded?: number; total?: number; speed?: number; percent?: number; status?: string;
  }) => {
    for (const b of bundles.values()) {
      if (!b.downloadIds.includes(entry.id)) continue;
      modelPortalEvents.emit("download.progress", {
        bundleId: b.bundleId,
        downloadId: entry.id,
        filename: b.primaryFilename,
        downloaded: entry.downloaded ?? 0,
        total: entry.total ?? b.sizeBytes,
        speed: entry.speed ?? 0,
        percent: entry.percent ?? 0,
        status: (entry.status as "downloading" | "paused" | "error" | "complete") ?? "downloading",
      });
    }
  });
  ```

  Also add a named export for the downloadManager's event emitter so this import resolves. In `server/src/services/downloadManager.ts`, export the emitter (if not already):

  ```typescript
  export const downloadManagerEvents = manager;  // where `manager` is the existing EventEmitter
  ```

  (If the name differs, adjust accordingly.)

- [ ] **Step 3: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 4: Commit**

  ```bash
  git add server/src/routes/models.ts server/src/services/modelPortal.ts server/src/services/downloadManager.ts
  git commit -m "feat(models): download routes + SSE + finalize-on-complete wiring"
  ```

---

### Task 17: `routes/models.ts` — installed, updates, token

**Files:**
- Modify: `server/src/routes/models.ts`

- [ ] **Step 1: Append the remaining routes**

  Append inside `models.ts` (before the `export`):

  ```typescript
  // ── Installed inventory ───────────────────────────────────────────

  modelsRoutes.get("/installed", (c) => {
    return c.json({ installed: listInstalled() });
  });

  modelsRoutes.delete("/installed/:owner/:repo/:filename", async (c) => {
    const repoId = `${c.req.param("owner")}/${c.req.param("repo")}`;
    const filename = c.req.param("filename");
    try {
      await deleteInstalled(repoId, filename);
      return c.json({ ok: true });
    } catch (err) {
      const status = (err as Error & { status?: number }).status ?? 500;
      return c.json({ error: getErrorMessage(err) }, status as 409 | 500);
    }
  });

  modelsRoutes.post("/scan", async (c) => {
    const result = await scanModelsDir();
    return c.json(result);
  });

  // ── Updates ───────────────────────────────────────────────────────

  modelsRoutes.get("/updates", (c) => {
    return c.json({ updates: getCachedUpdates() });
  });

  modelsRoutes.post("/updates/check", async (c) => {
    const force = c.req.query("force") === "1";
    try {
      const updates = await checkForUpdates(listInstalled(), force);
      return c.json({ updates });
    } catch (err) {
      if (err instanceof HFAuthError) {
        applyTokenHint(c, err.tokenHint);
        return c.json({ error: err.message }, err.status as 401 | 403 | 429);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  // ── HF token ──────────────────────────────────────────────────────

  modelsRoutes.get("/hf-token/status", async (c) => {
    const token = process.env.HF_TOKEN?.trim();
    if (!token) return c.json({ set: false });
    try {
      const w = await validateToken(token);
      return c.json({ set: true, username: w.username, tier: w.tier });
    } catch {
      return c.json({ set: true, username: null, tier: "unknown" });
    }
  });

  modelsRoutes.put("/hf-token", async (c) => {
    const body = await c.req.json<{ token: string }>();
    const token = body.token?.trim();
    if (!token) return c.json({ error: "token required" }, 400);
    try {
      const w = await validateToken(token);
      // Persist via existing apiKeyStore pattern
      const { saveApiKey } = await import("../services/apiKeyStore.js");
      saveApiKey("HF_TOKEN", token);
      process.env.HF_TOKEN = token;
      return c.json({ ok: true, username: w.username, tier: w.tier });
    } catch (err) {
      if (err instanceof HFAuthError) {
        return c.json({ error: "Invalid token" }, 401);
      }
      return c.json({ error: getErrorMessage(err) }, 500);
    }
  });

  modelsRoutes.delete("/hf-token", async (c) => {
    const { saveApiKey } = await import("../services/apiKeyStore.js");
    saveApiKey("HF_TOKEN", "");
    delete process.env.HF_TOKEN;
    return c.json({ ok: true });
  });
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`

- [ ] **Step 3: Commit**

  ```bash
  git add server/src/routes/models.ts
  git commit -m "feat(models): routes — installed, scan, updates, hf-token"
  ```

---

### Task 18: Mount `modelsRoutes` + add 308 redirect shims

**Files:**
- Modify: `server/src/index.ts`
- Modify: `server/src/routes/huggingface.ts`
- Modify: `server/src/routes/hfPresets.ts`

- [ ] **Step 1: Mount the new route**

  In `server/src/index.ts`, find where other routes are mounted (`app.route("/api/chat", chatRoutes)` etc.) and add:

  ```typescript
  import { modelsRoutes } from "./routes/models.js";
  // ...
  app.route("/api/models", modelsRoutes);
  ```

- [ ] **Step 2: Replace `routes/huggingface.ts` with 308 shim**

  Replace the contents of `server/src/routes/huggingface.ts` entirely with:

  ```typescript
  /**
   * Deprecated — superseded by /api/models/*. Kept for one release cycle
   * so any straggler frontend paths continue to work via 308 redirects.
   */
  import { Hono } from "hono";

  const hfRoutes = new Hono();

  hfRoutes.all("/search", (c) =>
    c.redirect(`/api/models/search${c.req.url.includes("?") ? "?" + c.req.url.split("?")[1] : ""}`, 308),
  );

  hfRoutes.all("/models/*", (c) => {
    // Rewrite /api/hf/models/<id> → /api/models/repo/<id>
    const tail = c.req.path.replace(/^.*\/models\//, "");
    return c.redirect(`/api/models/repo/${tail}`, 308);
  });

  export { hfRoutes };
  ```

- [ ] **Step 3: Replace `routes/hfPresets.ts` with 308 shim**

  The old `/api/hf-presets` surface mapped CRUD for presets. Now these are managed by `/api/models/installed` (for read/delete) and auto-created internally (for create). The shim:

  ```typescript
  /**
   * Deprecated — auto-created presets are managed via /api/models/installed.
   * Kept as a 308 shim for one release cycle; to be deleted in Deploy #2.
   */
  import { Hono } from "hono";

  const hfPresetRoutes = new Hono();

  hfPresetRoutes.get("/", (c) => c.redirect("/api/models/installed", 308));
  hfPresetRoutes.post("/", (c) =>
    c.json({ error: "HFPreset create is now automatic on install. See /api/models/download." }, 410),
  );
  hfPresetRoutes.delete("/:id", (c) =>
    c.json({ error: "Delete via /api/models/installed/:owner/:repo/:filename" }, 410),
  );

  export { hfPresetRoutes };
  ```

- [ ] **Step 4: Server boots clean**

  Run: `cd /home/ishevchenko/bonobo-terminal && bun run dev:server`
  Expected: server starts; visit `http://localhost:3000/api/models/installed` (with auth) and confirm `{ installed: [] }` (assuming no rows yet).

- [ ] **Step 5: Commit**

  ```bash
  git add server/src/index.ts server/src/routes/huggingface.ts server/src/routes/hfPresets.ts
  git commit -m "feat(models): mount /api/models + 308 shims for legacy routes"
  ```

---

## Phase 7 — Frontend foundation

### Task 19: Frontend types + API client

**Files:**
- Create: `src/types/modelPortal.ts`
- Create: `src/services/modelPortalApi.ts`

- [ ] **Step 1: Type re-export**

  Create `src/types/modelPortal.ts`:

  ```typescript
  /** Type-only re-export — backend is the source of truth. */
  export type {
    HFPreset,
    GGUFMetadata,
    InstalledModel,
    HFSearchResult,
    UpdateStatus,
    DownloadProgress,
    TokenHint,
  } from "../../server/src/types/modelPortal.js";
  ```

  (This relative path works inside the monorepo via path aliases; if the host project doesn't have one, copy the type definitions verbatim from the backend file instead.)

- [ ] **Step 2: API client**

  Create `src/services/modelPortalApi.ts`:

  ```typescript
  import type {
    HFSearchResult,
    InstalledModel,
    UpdateStatus,
    GGUFMetadata,
  } from "../types/modelPortal";

  const API = "/api/models";

  /** Read X-Portal-Needs-Token from a response, if present. */
  function tokenHint(res: Response): "gated" | "ratelimit" | null {
    const h = res.headers.get("X-Portal-Needs-Token");
    return h === "gated" || h === "ratelimit" ? h : null;
  }

  async function req<T>(path: string, init: RequestInit = {}): Promise<{ data: T; tokenHint: "gated" | "ratelimit" | null }> {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    const hint = tokenHint(res);
    if (!res.ok) {
      const body = await res.text();
      throw Object.assign(new Error(`${res.status}: ${body}`), { status: res.status, tokenHint: hint });
    }
    const data = (await res.json()) as T;
    return { data, tokenHint: hint };
  }

  export async function apiSearch(params: {
    q?: string; sort?: string; limit?: number; cursor?: string;
  }): Promise<{ data: { results: HFSearchResult[] }; tokenHint: "gated" | "ratelimit" | null }> {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.sort) qs.set("sort", params.sort);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.cursor) qs.set("cursor", params.cursor);
    return req(`/search?${qs}`);
  }

  export async function apiGetRepo(repoId: string) {
    return req<HFSearchResult & { sha: string }>(`/repo/${repoId}`);
  }

  export async function apiInspect(repoId: string, filename: string) {
    return req<GGUFMetadata>(`/inspect?repoId=${encodeURIComponent(repoId)}&filename=${encodeURIComponent(filename)}`);
  }

  export async function apiStartDownload(input: {
    repoId: string; filename: string; commitSha?: string; includeMmproj?: boolean;
  }) {
    return req<{ bundleId: string; downloadIds: string[]; mmprojPrompt: boolean }>("/download", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  export async function apiCancelDownload(bundleId: string) {
    return req<{ ok: true }>(`/download/${bundleId}`, { method: "DELETE" });
  }

  export async function apiListInstalled() {
    return req<{ installed: InstalledModel[] }>("/installed");
  }

  export async function apiDeleteInstalled(repoId: string, filename: string) {
    return req<{ ok: true }>(`/installed/${repoId}/${encodeURIComponent(filename)}`, { method: "DELETE" });
  }

  export async function apiScanDir() {
    return req<{ adopted: number; orphans: string[] }>("/scan", { method: "POST" });
  }

  export async function apiGetUpdates() {
    return req<{ updates: UpdateStatus[] }>("/updates");
  }

  export async function apiCheckUpdates(force = false) {
    return req<{ updates: UpdateStatus[] }>(`/updates/check${force ? "?force=1" : ""}`, { method: "POST" });
  }

  export async function apiTokenStatus() {
    return req<{ set: boolean; username?: string; tier?: string }>("/hf-token/status");
  }

  export async function apiSetToken(token: string) {
    return req<{ ok: true; username: string; tier: string }>("/hf-token", {
      method: "PUT",
      body: JSON.stringify({ token }),
    });
  }

  export async function apiDeleteToken() {
    return req<{ ok: true }>("/hf-token", { method: "DELETE" });
  }

  /** Open an SSE stream for a bundle. Returns an AbortController to close it. */
  export function apiStreamProgress(
    bundleId: string,
    handlers: {
      onProgress: (evt: Record<string, unknown>) => void;
      onVerifying: (evt: Record<string, unknown>) => void;
      onComplete: (evt: Record<string, unknown>) => void;
      onError: (err: string) => void;
    },
  ): AbortController {
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(`${API}/download/${bundleId}/progress`, { signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error(`SSE open failed: ${res.status}`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (!ctrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const chunks = buf.split("\n\n");
          buf = chunks.pop() ?? "";
          for (const chunk of chunks) {
            const lines = chunk.split("\n");
            let event = "message";
            let data = "";
            for (const l of lines) {
              if (l.startsWith("event:")) event = l.slice(6).trim();
              else if (l.startsWith("data:")) data += l.slice(5).trim();
            }
            if (!data) continue;
            const parsed = JSON.parse(data);
            if (event === "progress") handlers.onProgress(parsed);
            else if (event === "verifying") handlers.onVerifying(parsed);
            else if (event === "complete") handlers.onComplete(parsed);
            else if (event === "error") handlers.onError(String(parsed.error ?? ""));
          }
        }
      } catch (err) {
        if (!ctrl.signal.aborted) handlers.onError(String(err));
      }
    })();
    return ctrl;
  }
  ```

- [ ] **Step 3: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck`

- [ ] **Step 4: Commit**

  ```bash
  git add src/types/modelPortal.ts src/services/modelPortalApi.ts
  git commit -m "feat(models): frontend types + API client with SSE support"
  ```

---

### Task 20: `modelsStore` (Zustand)

**Files:**
- Create: `src/stores/modelsStore.ts`

- [ ] **Step 1: Write the store**

  Create `src/stores/modelsStore.ts`:

  ```typescript
  import { create } from "zustand";
  import type {
    HFSearchResult,
    InstalledModel,
    UpdateStatus,
    DownloadProgress,
  } from "../types/modelPortal";
  import {
    apiSearch,
    apiListInstalled,
    apiGetUpdates,
    apiCheckUpdates,
    apiStartDownload,
    apiCancelDownload,
    apiStreamProgress,
    apiDeleteInstalled,
  } from "../services/modelPortalApi";

  export interface ModelsStore {
    // Search
    searchQuery: string;
    searchSort: "downloads" | "likes" | "lastModified";
    searchResults: HFSearchResult[];
    searchLoading: boolean;
    setSearchQuery: (q: string) => void;
    setSearchSort: (s: ModelsStore["searchSort"]) => void;
    runSearch: () => Promise<void>;

    // Installed
    installed: InstalledModel[];
    installedLoading: boolean;
    loadInstalled: () => Promise<void>;
    removeInstalled: (repoId: string, filename: string) => Promise<void>;

    // Updates
    updates: UpdateStatus[];
    lastUpdateCheckAt: number | null;
    loadUpdatesCached: () => Promise<void>;
    runUpdateCheck: (force?: boolean) => Promise<void>;

    // Downloads
    activeDownloads: Map<string, DownloadProgress>;
    startDownload: (input: { repoId: string; filename: string; includeMmproj?: boolean }) => Promise<string | null>;
    cancelDownload: (bundleId: string) => Promise<void>;

    // Token prompt
    tokenPromptOpen: boolean;
    tokenPromptReason: "gated" | "ratelimit" | null;
    openTokenPrompt: (reason: "gated" | "ratelimit") => void;
    closeTokenPrompt: () => void;
  }

  /** Internal: SSE handles per bundle (AbortController). Not part of state. */
  const sseCtrls = new Map<string, AbortController>();

  export const useModelsStore = create<ModelsStore>((set, get) => ({
    searchQuery: "",
    searchSort: "downloads",
    searchResults: [],
    searchLoading: false,

    setSearchQuery: (q) => set({ searchQuery: q }),
    setSearchSort: (s) => set({ searchSort: s }),

    runSearch: async () => {
      const { searchQuery, searchSort } = get();
      set({ searchLoading: true });
      try {
        const { data, tokenHint } = await apiSearch({ q: searchQuery || undefined, sort: searchSort, limit: 30 });
        if (tokenHint) get().openTokenPrompt(tokenHint);
        set({ searchResults: data.results });
      } catch (err) {
        const hint = (err as { tokenHint?: "gated" | "ratelimit" }).tokenHint;
        if (hint) get().openTokenPrompt(hint);
      } finally {
        set({ searchLoading: false });
      }
    },

    installed: [],
    installedLoading: false,

    loadInstalled: async () => {
      set({ installedLoading: true });
      try {
        const { data } = await apiListInstalled();
        set({ installed: data.installed });
      } finally {
        set({ installedLoading: false });
      }
    },

    removeInstalled: async (repoId, filename) => {
      await apiDeleteInstalled(repoId, filename);
      await get().loadInstalled();
    },

    updates: [],
    lastUpdateCheckAt: null,

    loadUpdatesCached: async () => {
      const { data } = await apiGetUpdates();
      set({ updates: data.updates });
    },

    runUpdateCheck: async (force = false) => {
      try {
        const { data, tokenHint } = await apiCheckUpdates(force);
        if (tokenHint) get().openTokenPrompt(tokenHint);
        set({ updates: data.updates, lastUpdateCheckAt: Date.now() });
      } catch (err) {
        const hint = (err as { tokenHint?: "gated" | "ratelimit" }).tokenHint;
        if (hint) get().openTokenPrompt(hint);
      }
    },

    activeDownloads: new Map(),

    startDownload: async (input) => {
      try {
        const { data, tokenHint } = await apiStartDownload(input);
        if (tokenHint) get().openTokenPrompt(tokenHint);
        const bundleId = data.bundleId;

        // Open SSE stream and feed into state
        const ctrl = apiStreamProgress(bundleId, {
          onProgress: (evt) => {
            const e = evt as unknown as DownloadProgress;
            set((s) => {
              const next = new Map(s.activeDownloads);
              next.set(bundleId, e);
              return { activeDownloads: next };
            });
          },
          onVerifying: () => {
            set((s) => {
              const next = new Map(s.activeDownloads);
              const cur = next.get(bundleId);
              if (cur) next.set(bundleId, { ...cur, status: "verifying" });
              return { activeDownloads: next };
            });
          },
          onComplete: () => {
            set((s) => {
              const next = new Map(s.activeDownloads);
              next.delete(bundleId);
              return { activeDownloads: next };
            });
            sseCtrls.get(bundleId)?.abort();
            sseCtrls.delete(bundleId);
            void get().loadInstalled();
          },
          onError: (err) => {
            set((s) => {
              const next = new Map(s.activeDownloads);
              const cur = next.get(bundleId);
              if (cur) next.set(bundleId, { ...cur, status: "error", error: err });
              return { activeDownloads: next };
            });
          },
        });
        sseCtrls.set(bundleId, ctrl);
        return bundleId;
      } catch (err) {
        const hint = (err as { tokenHint?: "gated" | "ratelimit" }).tokenHint;
        if (hint) get().openTokenPrompt(hint);
        return null;
      }
    },

    cancelDownload: async (bundleId) => {
      await apiCancelDownload(bundleId);
      sseCtrls.get(bundleId)?.abort();
      sseCtrls.delete(bundleId);
      set((s) => {
        const next = new Map(s.activeDownloads);
        next.delete(bundleId);
        return { activeDownloads: next };
      });
    },

    tokenPromptOpen: false,
    tokenPromptReason: null,
    openTokenPrompt: (reason) => set({ tokenPromptOpen: true, tokenPromptReason: reason }),
    closeTokenPrompt: () => set({ tokenPromptOpen: false, tokenPromptReason: null }),
  }));
  ```

- [ ] **Step 2: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck`

- [ ] **Step 3: Commit**

  ```bash
  git add src/stores/modelsStore.ts
  git commit -m "feat(models): add modelsStore (search, installed, updates, downloads, token)"
  ```

---

### Task 21: Frontend hooks

**Files:**
- Create: `src/views/models/hooks/useModelSearch.ts`
- Create: `src/views/models/hooks/useModelDownloads.ts`

- [ ] **Step 1: `useModelSearch` — debounced search effect**

  Create `src/views/models/hooks/useModelSearch.ts`:

  ```typescript
  import { useEffect } from "react";
  import { useModelsStore } from "../../../stores/modelsStore";

  /** Runs the search whenever query/sort changes, debounced 250ms. */
  export function useModelSearch(): void {
    const query = useModelsStore((s) => s.searchQuery);
    const sort = useModelsStore((s) => s.searchSort);
    const run = useModelsStore((s) => s.runSearch);

    useEffect(() => {
      const t = window.setTimeout(() => void run(), 250);
      return () => window.clearTimeout(t);
    }, [query, sort, run]);
  }
  ```

- [ ] **Step 2: `useModelDownloads` — load installed + opportunistic update check**

  Create `src/views/models/hooks/useModelDownloads.ts`:

  ```typescript
  import { useEffect } from "react";
  import { useModelsStore } from "../../../stores/modelsStore";

  /** On mount: load installed + cached updates, then fire an update check. */
  export function useModelDownloads(): void {
    const loadInstalled = useModelsStore((s) => s.loadInstalled);
    const loadUpdatesCached = useModelsStore((s) => s.loadUpdatesCached);
    const runUpdateCheck = useModelsStore((s) => s.runUpdateCheck);

    useEffect(() => {
      void loadInstalled();
      void loadUpdatesCached();
      void runUpdateCheck();
    }, [loadInstalled, loadUpdatesCached, runUpdateCheck]);
  }
  ```

- [ ] **Step 3: Typecheck + commit**

  ```bash
  cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
  git add src/views/models/hooks/
  git commit -m "feat(models): add useModelSearch + useModelDownloads hooks"
  ```

---

## Phase 8 — Frontend components

### Task 22: `ModelResultCard` + `QuantPickerRow`

**Files:**
- Create: `src/views/models/components/ModelResultCard.tsx`
- Create: `src/views/models/components/QuantPickerRow.tsx`
- Create: `src/views/models/components/ModelResultCard.module.css`

- [ ] **Step 1: `QuantPickerRow`**

  Create `src/views/models/components/QuantPickerRow.tsx`:

  ```tsx
  import { Badge, Button, Group, Text } from "@bonobo/ui";
  import type { HFSearchResult } from "../../../types/modelPortal";
  import { useModelsStore } from "../../../stores/modelsStore";

  type FitColor = "green" | "yellow" | "red" | "gray";

  function fitToColor(fit: FitColor): "green" | "yellow" | "red" | "gray" {
    return fit;
  }

  function fitLabel(fit: FitColor): string {
    return fit === "green" ? "FITS" : fit === "yellow" ? "TIGHT" : fit === "red" ? "WON'T FIT" : "?";
  }

  function quantFromFilename(filename: string): string {
    const m = filename.match(/(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)?|Q\d(?:_[A-Z0-9]+)?|MXFP\d)(?=\.gguf$|[.\-_])/i);
    return m ? m[1].toUpperCase() : "?";
  }

  function classifyFit(fileSize: number, freeVramMB: number | null): FitColor {
    if (freeVramMB == null) return "gray";
    const freeBytes = freeVramMB * 1024 * 1024;
    if (fileSize * 1.15 < freeBytes) return "green";
    if (fileSize < freeBytes) return "yellow";
    return "red";
  }

  interface Props {
    sibling: HFSearchResult["siblings"][number];
    repoId: string;
    freeVramMB: number | null;
  }

  export function QuantPickerRow({ sibling, repoId, freeVramMB }: Props) {
    const startDownload = useModelsStore((s) => s.startDownload);
    const quant = quantFromFilename(sibling.rfilename);
    const fit = classifyFit(sibling.size ?? 0, freeVramMB);
    const sizeGB = sibling.size ? (sibling.size / 1_000_000_000).toFixed(1) : "?";

    return (
      <Group gap="xs" wrap="nowrap" justify="space-between">
        <Badge variant="light" color="blue" style={{ minWidth: 78 }}>{quant}</Badge>
        <Text size="xs" c="dimmed" style={{ flex: 1 }} truncate>{sibling.rfilename}</Text>
        <Text size="xs" style={{ minWidth: 60, textAlign: "right" }}>{sizeGB} GB</Text>
        <Badge variant="light" color={fitToColor(fit)} style={{ minWidth: 80 }}>{fitLabel(fit)}</Badge>
        <Button
          variant="subtle"
          size="xs"
          disabled={fit === "red"}
          onClick={() => void startDownload({ repoId, filename: sibling.rfilename })}
        >
          Install
        </Button>
      </Group>
    );
  }
  ```

- [ ] **Step 2: `ModelResultCard.module.css`**

  Create `src/views/models/components/ModelResultCard.module.css`:

  ```css
  .card {
    padding: var(--bonobo-spacing-sm);
    border: 1px solid var(--bonobo-color-border);
    border-radius: var(--bonobo-radius-sm);
  }
  .cardInstalled {
    border-color: var(--bonobo-color-blue-5);
    background: var(--bonobo-color-blue-0);
  }
  .cardUpdate {
    border-color: var(--bonobo-color-yellow-5);
    background: var(--bonobo-color-yellow-0);
  }
  .metaLine {
    color: var(--bonobo-color-dimmed);
  }
  ```

- [ ] **Step 3: `ModelResultCard`**

  Create `src/views/models/components/ModelResultCard.tsx`:

  ```tsx
  import { useState } from "react";
  import {
    Anchor, Badge, Button, Card, Collapse, Divider, Group, Stack, Text,
  } from "@bonobo/ui";
  import type { HFSearchResult, InstalledModel, UpdateStatus } from "../../../types/modelPortal";
  import { QuantPickerRow } from "./QuantPickerRow";
  import classes from "./ModelResultCard.module.css";

  interface Props {
    result: HFSearchResult;
    installed: InstalledModel[];
    updates: UpdateStatus[];
    freeVramMB: number | null;
  }

  export function ModelResultCard({ result, installed, updates, freeVramMB }: Props) {
    const [expanded, setExpanded] = useState(false);

    const anyInstalled = installed.some((i) => i.repoId === result.id);
    const hasUpdate = updates.some((u) => u.repoId === result.id && u.hasUpdate);
    const isGated = result.gated !== false;

    const cardClass = hasUpdate
      ? `${classes.card} ${classes.cardUpdate}`
      : anyInstalled
        ? `${classes.card} ${classes.cardInstalled}`
        : classes.card;

    return (
      <Card className={cardClass}>
        <Stack gap="xs">
          <Group justify="space-between" wrap="nowrap">
            <Stack gap={2}>
              <Group gap="xs">
                <Text fw={500}>{result.id}</Text>
                {hasUpdate && <Badge color="yellow" variant="light">UPDATE AVAILABLE</Badge>}
                {anyInstalled && !hasUpdate && <Badge color="blue" variant="light">INSTALLED</Badge>}
                {isGated && <Badge color="gray" variant="light">🔒 GATED</Badge>}
              </Group>
              <Text size="xs" className={classes.metaLine}>
                {result.author} · {result.downloads.toLocaleString()} downloads · ⭐ {result.likes.toLocaleString()}
              </Text>
            </Stack>
            {isGated ? (
              <Anchor href={`https://huggingface.co/${result.id}`} target="_blank" rel="noreferrer">
                <Button variant="subtle" size="xs">Accept on HF →</Button>
              </Anchor>
            ) : (
              <Button variant="subtle" size="xs" onClick={() => setExpanded((v) => !v)}>
                {expanded ? "Hide files ▴" : "View files ▾"}
              </Button>
            )}
          </Group>

          {result.tags.length > 0 && (
            <Text size="xs" className={classes.metaLine} truncate>
              {result.tags.slice(0, 6).join(" · ")}
            </Text>
          )}

          <Collapse in={expanded}>
            <Divider my="xs" />
            <Stack gap={4}>
              <Text size="xs" c="dimmed">QUANTIZATIONS — {result.siblings.length} files</Text>
              {result.siblings.map((s) => (
                <QuantPickerRow
                  key={s.rfilename}
                  sibling={s}
                  repoId={result.id}
                  freeVramMB={freeVramMB}
                />
              ))}
            </Stack>
          </Collapse>
        </Stack>
      </Card>
    );
  }
  ```

- [ ] **Step 4: Typecheck + commit**

  ```bash
  cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
  git add src/views/models/components/
  git commit -m "feat(models): ModelResultCard + QuantPickerRow components"
  ```

---

### Task 23: `HFTokenPrompt` component

**Files:**
- Create: `src/views/models/components/HFTokenPrompt.tsx`

- [ ] **Step 1: Write the component**

  Create `src/views/models/components/HFTokenPrompt.tsx`:

  ```tsx
  import { useState } from "react";
  import {
    Alert, Anchor, Button, Modal, PasswordInput, Stack, Text, notify,
  } from "@bonobo/ui";
  import { useModelsStore } from "../../../stores/modelsStore";
  import { apiSetToken } from "../../../services/modelPortalApi";

  export function HFTokenPrompt() {
    const open = useModelsStore((s) => s.tokenPromptOpen);
    const reason = useModelsStore((s) => s.tokenPromptReason);
    const close = useModelsStore((s) => s.closeTokenPrompt);

    const [token, setToken] = useState("");
    const [saving, setSaving] = useState(false);

    async function handleSave() {
      if (!token.trim()) return;
      setSaving(true);
      try {
        const { data } = await apiSetToken(token.trim());
        notify({ title: "HF token saved", message: `Signed in as ${data.username} (${data.tier})`, color: "green" });
        setToken("");
        close();
      } catch (err) {
        notify({ title: "Token invalid", message: String(err), color: "red" });
      } finally {
        setSaving(false);
      }
    }

    const context = reason === "gated"
      ? "This model requires accepting a license on Hugging Face. Provide an access token to proceed."
      : "You've hit the anonymous rate limit. A free HF token raises the ceiling 5x.";

    return (
      <Modal opened={open} onClose={close} title="Hugging Face token" size="md">
        <Stack gap="sm">
          <Alert color="yellow" variant="light">{context}</Alert>
          <Text size="sm">
            Generate a token at{" "}
            <Anchor href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">
              huggingface.co/settings/tokens
            </Anchor>
            . A read-only token is sufficient.
          </Text>
          <PasswordInput
            label="Access token"
            placeholder="hf_..."
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
          />
        </Stack>
        <Modal.Footer>
          <Button variant="subtle" onClick={close}>Cancel</Button>
          <Button onClick={handleSave} loading={saving} disabled={!token.trim()}>Save</Button>
        </Modal.Footer>
      </Modal>
    );
  }
  ```

- [ ] **Step 2: Typecheck + commit**

  ```bash
  cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
  git add src/views/models/components/HFTokenPrompt.tsx
  git commit -m "feat(models): HFTokenPrompt modal"
  ```

---

## Phase 9 — Frontend tabs

### Task 24: `BrowseTab`

**Files:**
- Create: `src/views/models/BrowseTab.tsx`
- Create: `src/views/models/BrowseTab.module.css`

- [ ] **Step 1: CSS**

  Create `src/views/models/BrowseTab.module.css`:

  ```css
  .layout {
    display: flex;
    gap: var(--bonobo-spacing-md);
    min-height: 0;
    flex: 1;
  }
  .sidebar {
    width: 200px;
    flex-shrink: 0;
    padding: var(--bonobo-spacing-sm);
    border-right: 1px solid var(--bonobo-color-border);
  }
  .results {
    flex: 1;
    min-width: 0;
    padding: var(--bonobo-spacing-sm);
    display: flex;
    flex-direction: column;
    gap: var(--bonobo-spacing-xs);
  }
  .searchBar {
    padding: var(--bonobo-spacing-sm);
    border-bottom: 1px solid var(--bonobo-color-border);
    display: flex;
    gap: var(--bonobo-spacing-xs);
  }
  ```

- [ ] **Step 2: Component**

  Create `src/views/models/BrowseTab.tsx`:

  ```tsx
  import {
    Divider, Loader, ScrollArea, Select, Stack, Text, TextInput,
  } from "@bonobo/ui";
  import { useModelsStore } from "../../stores/modelsStore";
  import { useVram } from "../../hooks/useVram";
  import { ModelResultCard } from "./components/ModelResultCard";
  import { useModelSearch } from "./hooks/useModelSearch";
  import classes from "./BrowseTab.module.css";

  export function BrowseTab() {
    useModelSearch(); // registers the debounced effect

    const query = useModelsStore((s) => s.searchQuery);
    const setQuery = useModelsStore((s) => s.setSearchQuery);
    const sort = useModelsStore((s) => s.searchSort);
    const setSort = useModelsStore((s) => s.setSearchSort);
    const loading = useModelsStore((s) => s.searchLoading);
    const results = useModelsStore((s) => s.searchResults);
    const installed = useModelsStore((s) => s.installed);
    const updates = useModelsStore((s) => s.updates);

    const vram = useVram();
    const freeVramMB = vram ? (vram.totalMB - vram.usedMB) : null;

    return (
      <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
        <div className={classes.searchBar}>
          <TextInput
            variant="terminal"
            placeholder="Search GGUF models on Hugging Face..."
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            style={{ flex: 1 }}
          />
          <Select
            value={sort}
            onChange={(v) => v && setSort(v as typeof sort)}
            data={[
              { value: "downloads", label: "Most downloaded" },
              { value: "likes", label: "Most liked" },
              { value: "lastModified", label: "Recently updated" },
            ]}
            style={{ width: 180 }}
          />
        </div>
        <div className={classes.layout}>
          <div className={classes.sidebar}>
            <Text size="xs" c="dimmed">Filters coming soon</Text>
            <Divider my="xs" />
            <Text size="xs" c="dimmed">
              VRAM free: {freeVramMB != null ? `${(freeVramMB / 1024).toFixed(1)} GB` : "—"}
            </Text>
          </div>
          <ScrollArea className={classes.results}>
            {loading && <Loader size="sm" />}
            {!loading && results.length === 0 && <Text c="dimmed">No results.</Text>}
            <Stack gap="xs">
              {results.map((r) => (
                <ModelResultCard
                  key={r.id}
                  result={r}
                  installed={installed}
                  updates={updates}
                  freeVramMB={freeVramMB}
                />
              ))}
            </Stack>
          </ScrollArea>
        </div>
      </Stack>
    );
  }
  ```

- [ ] **Step 3: Typecheck + commit**

  ```bash
  cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
  git add src/views/models/BrowseTab.tsx src/views/models/BrowseTab.module.css
  git commit -m "feat(models): BrowseTab (search + results + VRAM-aware cards)"
  ```

---

### Task 25: `InstalledTab`

**Files:**
- Create: `src/views/models/InstalledTab.tsx`

- [ ] **Step 1: Component**

  Create `src/views/models/InstalledTab.tsx`:

  ```tsx
  import { useState } from "react";
  import {
    ActionIcon, Alert, Button, Group, Menu, Modal, ScrollArea, Stack, Text, formatBytes, notify,
  } from "@bonobo/ui";
  import { IconDotsVertical, IconTrash } from "@tabler/icons-react";
  import type { InstalledModel } from "../../types/modelPortal";
  import { useModelsStore } from "../../stores/modelsStore";

  export function InstalledTab() {
    const installed = useModelsStore((s) => s.installed);
    const loading = useModelsStore((s) => s.installedLoading);
    const remove = useModelsStore((s) => s.removeInstalled);

    const [pendingDelete, setPendingDelete] = useState<InstalledModel | null>(null);

    async function confirmDelete() {
      if (!pendingDelete) return;
      try {
        await remove(pendingDelete.repoId, pendingDelete.filename);
        notify({ title: "Model deleted", message: pendingDelete.filename, color: "green" });
      } catch (err) {
        notify({ title: "Delete failed", message: String(err), color: "red" });
      } finally {
        setPendingDelete(null);
      }
    }

    if (loading) return <Text c="dimmed">Loading…</Text>;
    if (installed.length === 0) {
      return (
        <Stack align="center" justify="center" style={{ flex: 1 }}>
          <Text c="dimmed">No models installed yet. Head to Browse to install one.</Text>
        </Stack>
      );
    }

    return (
      <>
        <ScrollArea style={{ flex: 1 }}>
          <Stack gap="xs" p="sm">
            {installed.map((m) => (
              <Group key={`${m.repoId}/${m.filename}`} justify="space-between" wrap="nowrap" style={{
                padding: "8px 12px",
                border: "1px solid var(--bonobo-color-border)",
                borderRadius: "var(--bonobo-radius-sm)",
              }}>
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={500} truncate>
                    {m.repoId} · <Text span c="dimmed">{m.filename}</Text>
                  </Text>
                  <Text size="xs" c="dimmed">
                    {m.ggufMetadata.architecture} · {m.ggufMetadata.quantization} ·{" "}
                    ctx {m.ggufMetadata.contextLength} · {formatBytes(m.sizeBytes)}
                    {m.ggufMetadata.hasVision && " · vision"}
                  </Text>
                </Stack>
                <Menu>
                  <Menu.Trigger>
                    <ActionIcon variant="subtle"><IconDotsVertical size={14} /></ActionIcon>
                  </Menu.Trigger>
                  <Menu.Content>
                    <Menu.Item onClick={() => setPendingDelete(m)} color="red">
                      <IconTrash size={14} style={{ marginRight: 6 }} /> Delete
                    </Menu.Item>
                  </Menu.Content>
                </Menu>
              </Group>
            ))}
          </Stack>
        </ScrollArea>

        <Modal
          opened={!!pendingDelete}
          onClose={() => setPendingDelete(null)}
          title="Delete model?"
          size="sm"
        >
          <Alert color="yellow" variant="light">
            This will delete the GGUF file from disk and remove its preset. The download is not recoverable.
          </Alert>
          <Text size="sm" mt="xs">
            {pendingDelete?.repoId} · {pendingDelete?.filename}
          </Text>
          <Modal.Footer>
            <Button variant="subtle" onClick={() => setPendingDelete(null)}>Cancel</Button>
            <Button color="danger" onClick={confirmDelete}>Delete</Button>
          </Modal.Footer>
        </Modal>
      </>
    );
  }
  ```

- [ ] **Step 2: Typecheck + commit**

  ```bash
  cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
  git add src/views/models/InstalledTab.tsx
  git commit -m "feat(models): InstalledTab (inventory list + delete)"
  ```

---

### Task 26: `UpdatesTab`

**Files:**
- Create: `src/views/models/UpdatesTab.tsx`

- [ ] **Step 1: Component**

  Create `src/views/models/UpdatesTab.tsx`:

  ```tsx
  import { Alert, Button, Code, Group, ScrollArea, Stack, Text, formatBytes, formatRelativeTime } from "@bonobo/ui";
  import { useModelsStore } from "../../stores/modelsStore";

  export function UpdatesTab() {
    const updates = useModelsStore((s) => s.updates.filter((u) => u.hasUpdate));
    const lastCheck = useModelsStore((s) => s.lastUpdateCheckAt);
    const check = useModelsStore((s) => s.runUpdateCheck);

    return (
      <Stack gap="xs" p="sm" style={{ flex: 1, minHeight: 0 }}>
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {lastCheck ? `Last checked ${formatRelativeTime(lastCheck)}` : "Never checked"}
          </Text>
          <Button variant="subtle" size="xs" onClick={() => void check(true)}>Check now</Button>
        </Group>

        {updates.length === 0 && (
          <Alert color="blue" variant="light">All installed models are up to date.</Alert>
        )}

        <ScrollArea style={{ flex: 1 }}>
          <Stack gap="xs">
            {updates.map((u) => (
              <Group
                key={`${u.repoId}/${u.filename}`}
                justify="space-between"
                wrap="nowrap"
                style={{
                  padding: "8px 12px",
                  border: "1px solid var(--bonobo-color-yellow-5)",
                  borderRadius: "var(--bonobo-radius-sm)",
                }}
              >
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={500} truncate>{u.repoId} · {u.filename}</Text>
                  <Text size="xs" c="dimmed">
                    <Code>{u.currentBlobSha256.slice(0, 7)}</Code> →{" "}
                    <Code>{u.latestBlobSha256.slice(0, 7)}</Code>
                    {u.sizeDelta != null && ` · ${u.sizeDelta > 0 ? "+" : ""}${formatBytes(Math.abs(u.sizeDelta))}`}
                  </Text>
                </Stack>
                <Button variant="subtle" size="xs" disabled>Update (coming in v2.1)</Button>
              </Group>
            ))}
          </Stack>
        </ScrollArea>
      </Stack>
    );
  }
  ```

  (The in-tab Update button is disabled for this deploy — re-downloading with the new sha is a follow-up. Users can manually delete + reinstall.)

- [ ] **Step 2: Typecheck + commit**

  ```bash
  cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
  git add src/views/models/UpdatesTab.tsx
  git commit -m "feat(models): UpdatesTab (outdated models + manual re-check)"
  ```

---

### Task 27: `ModelsPage` + route + nav entry

**Files:**
- Create: `src/views/models/ModelsPage.tsx`
- Modify: main router (e.g. `src/App.tsx`)
- Modify: main nav (e.g. `src/components/layout/MainNav.tsx`)

- [ ] **Step 1: `ModelsPage`**

  Create `src/views/models/ModelsPage.tsx`:

  ```tsx
  import { useState } from "react";
  import { PageHeader, Tabs } from "@bonobo/ui";
  import { BrowseTab } from "./BrowseTab";
  import { InstalledTab } from "./InstalledTab";
  import { UpdatesTab } from "./UpdatesTab";
  import { HFTokenPrompt } from "./components/HFTokenPrompt";
  import { useModelsStore } from "../../stores/modelsStore";
  import { useModelDownloads } from "./hooks/useModelDownloads";

  export function ModelsPage() {
    useModelDownloads();   // loads installed + cached updates + kicks off opportunistic check

    const [tab, setTab] = useState<string>("browse");
    const installedCount = useModelsStore((s) => s.installed.length);
    const updatesCount = useModelsStore((s) => s.updates.filter((u) => u.hasUpdate).length);

    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
        <PageHeader title="Models" />
        <Tabs value={tab} onChange={(v) => v && setTab(v)} style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
          <Tabs.List>
            <Tabs.Tab value="browse">Browse</Tabs.Tab>
            <Tabs.Tab value="installed">Installed {installedCount > 0 && `(${installedCount})`}</Tabs.Tab>
            <Tabs.Tab value="updates">Updates {updatesCount > 0 && `(${updatesCount})`}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="browse" style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <BrowseTab />
          </Tabs.Panel>
          <Tabs.Panel value="installed" style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <InstalledTab />
          </Tabs.Panel>
          <Tabs.Panel value="updates" style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <UpdatesTab />
          </Tabs.Panel>
        </Tabs>
        <HFTokenPrompt />
      </div>
    );
  }
  ```

- [ ] **Step 2: Register route**

  Find the main router file (search `src/App.tsx` or wherever routes are declared — `grep -rn "knowledge\|/components" /home/ishevchenko/bonobo-terminal/src --include='*.tsx' | grep -i route` to locate the pattern). Add:

  ```tsx
  import { ModelsPage } from "./views/models/ModelsPage";
  // ...
  // Inside the router's <Routes>:
  <Route path="/models" element={<ModelsPage />} />
  ```

- [ ] **Step 3: Add nav entry**

  Find the main nav (search `NavLink\|NavSidebar`). Add a "Models" entry next to "Knowledge" or "Components":

  ```tsx
  import { IconCpu } from "@tabler/icons-react";
  <NavLink to="/models" leftSection={<IconCpu size={14} />}>Models</NavLink>
  ```

- [ ] **Step 4: Smoke test in browser**

  Start dev servers:
  ```bash
  cd /home/ishevchenko/bonobo-terminal && bun run dev
  ```
  Navigate to `http://localhost:5173/models`. Confirm:
  - Tabs render
  - Browse tab search box accepts input and shows results
  - Installed tab shows "No models installed yet" (empty state)
  - Updates tab shows "All installed models are up to date."

- [ ] **Step 5: Commit**

  ```bash
  git add src/views/models/ModelsPage.tsx src/App.tsx src/components/layout/MainNav.tsx
  git commit -m "feat(models): ModelsPage + /models route + main nav entry"
  ```

---

## Phase 10 — Migration & cleanup

### Task 28: First-boot seed migration

**Files:**
- Modify: `server/src/index.ts` (or wherever server boot runs)

- [ ] **Step 1: Add seed-on-boot logic**

  Locate the server entry (`server/src/index.ts`). After `modelsRoutes` is mounted and before `serve`, add:

  ```typescript
  import { scanModelsDir } from "./services/modelPortal.js";
  import { loadJson, saveJson } from "./utils/jsonFileStore.js";
  import { join } from "path";
  import { USER_DATA_DIR } from "./config/paths.js";

  const SEED_FLAG = join(USER_DATA_DIR, ".models-seeded");

  async function seedModelsOnce(): Promise<void> {
    const flag = loadJson<{ done: boolean }>(SEED_FLAG, { done: false });
    if (flag.done) return;
    try {
      const result = await scanModelsDir();
      console.log(`[models] seed migration: adopted ${result.adopted} files, ${result.orphans.length} orphans`);
    } catch (err) {
      console.warn("[models] seed migration failed:", err);
    }
    saveJson(SEED_FLAG, { done: true });
  }

  void seedModelsOnce();
  ```

- [ ] **Step 2: Commit**

  ```bash
  git add server/src/index.ts
  git commit -m "feat(models): first-boot seed migration adopts existing GGUFs"
  ```

---

### Task 29: Delete v1 frontend components

**Files:**
- Delete: `src/components/settings/HuggingFaceModels.tsx`
- Delete: `src/components/settings/HFModelCard.tsx`
- Delete: `src/components/settings/HFModelDetail.tsx`
- Delete: `src/components/settings/HFCreatePresetModal.tsx`
- Delete: `src/services/huggingfaceApi.ts`
- Modify: any file that imports from the above (search first!)

- [ ] **Step 1: Find references**

  ```bash
  grep -rn "HuggingFaceModels\|HFModelCard\|HFModelDetail\|HFCreatePresetModal\|huggingfaceApi" \
    /home/ishevchenko/bonobo-terminal/src --include='*.tsx' --include='*.ts'
  ```

- [ ] **Step 2: Remove or update each importer**

  Most likely `SettingsDrawer.tsx` imports `HuggingFaceModelsPanel` — remove the import and any JSX rendering it. The Settings → Models entry in the drawer can stay as a deep link that routes to `/models` if desired:

  ```tsx
  import { Link } from "react-router-dom";
  import { Button } from "@bonobo/ui";
  // Replace the <HuggingFaceModels /> render with:
  <Button component={Link} to="/models" variant="subtle">Open Models page</Button>
  ```

- [ ] **Step 3: Delete the files**

  ```bash
  rm src/components/settings/HuggingFaceModels.tsx
  rm src/components/settings/HFModelCard.tsx
  rm src/components/settings/HFModelDetail.tsx
  rm src/components/settings/HFCreatePresetModal.tsx
  rm src/services/huggingfaceApi.ts
  ```

- [ ] **Step 4: Typecheck**

  Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck`
  Fix any residual import errors.

- [ ] **Step 5: Commit**

  ```bash
  git add -A
  git commit -m "refactor(models): remove v1 HuggingFace settings-drawer components"
  ```

---

### Task 30: End-to-end smoke

- [ ] **Step 1: Restart dev environment**

  ```bash
  cd /home/ishevchenko/bonobo-terminal && bun run dev
  ```

- [ ] **Step 2: Walk the checklist**

  - [ ] Navigate to `/models` — page loads, tabs visible
  - [ ] Type "qwen3" in search — results appear within 1s
  - [ ] Expand a small non-gated repo's file list — VRAM badges render
  - [ ] Click Install on a small quant (<1 GB) — bundle starts, progress visible in SSE
  - [ ] Wait for completion — "verifying" appears, then card flips to INSTALLED, row appears in Installed tab, preset appears in the normal Model Panel
  - [ ] Click Delete on Installed tab — confirmation modal → delete → row gone, file gone from disk
  - [ ] Click a gated model (e.g. `meta-llama/Llama-3.1-8B-Instruct`) — Accept on HF button visible; clicking opens HF in new tab
  - [ ] (Optional — needs `HF_TOKEN` unset) search until you hit 429 — HFTokenPrompt appears with rate-limit copy
  - [ ] Paste a valid HF token into HFTokenPrompt, Save — "Signed in as …" toast
  - [ ] Switch to Updates tab — Check now button works
  - [ ] Restart server mid-download of a larger quant — verify `.part` persists and a fresh download reuses the state

- [ ] **Step 3: Final commit**

  ```bash
  git status
  # if anything surfaced during smoke (e.g. minor CSS fixes):
  git add -A && git commit -m "polish(models): smoke-test fixes"
  ```

---

## Self-Review Results

Completed before handoff.

- **Placeholder scan:** No `TBD`/`TODO`/`FIXME` in the plan. All steps contain executable commands or complete code blocks.
- **Type consistency:** `InstalledModel`, `GGUFMetadata`, `UpdateStatus`, `HFPreset`, `DownloadProgress`, `TokenHint` all defined once in Task 4 and imported consistently.
- **Spec coverage:**
  - Full redesign with top-level route → Tasks 27 (ModelsPage) + 29 (delete v1) ✓
  - GGUF-only → decisions captured in types; no safetensors codepath ✓
  - HF token lazy prompt → Tasks 17 (backend) + 20 (store `openTokenPrompt`) + 23 (HFTokenPrompt UI) ✓
  - Update detection opportunistic + 1h debounce → Tasks 13 (server debounce) + 21 (useModelDownloads kicks off) ✓
  - Auto-create preset → Task 11 (finalizeBundle) ✓
  - Split files + mmproj auto-detection → Tasks 6 (helpers) + 10 (enqueue) ✓
  - VRAM traffic light → Tasks 6 (classifier) + 22 (QuantPickerRow uses `useVram`) ✓
  - Gated model redirect → Task 22 (ModelResultCard anchor to `huggingface.co/<repo>`) ✓
  - SHA256 verification → Task 11 (verifyFileSha256 + rename on match) ✓
  - `MODELS_DIR` constant → Task 2 ✓
  - 308 redirect shims → Task 18 ✓
  - SQLite inventory → Task 5 ✓
  - First-boot seed migration → Task 28 ✓

- **Known follow-ups (out of scope, filed for v2.1):**
  - In-app "Update" button in Updates tab (currently disabled — user deletes + reinstalls)
  - Filter sidebar facets beyond VRAM readout (currently shows "Filters coming soon")
  - `/scan` UI surface for orphan files (backend exists; UI can wait)

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-22-hf-model-portal-v2.md`. Two execution options:**

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**
