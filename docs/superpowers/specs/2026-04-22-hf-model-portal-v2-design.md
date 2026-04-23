# Hugging Face Model Portal v2 — Design Spec

**Date:** 2026-04-22
**Status:** Draft (pending implementation plan)
**Owner:** bonobo-terminal
**Supersedes:** [`2026-04-16-huggingface-model-search-download-design.md`](./2026-04-16-huggingface-model-search-download-design.md)

---

## Overview

Replace the existing settings-drawer Hugging Face panel with a top-level **Models workspace** (`/models`) that covers the full lifecycle of local GGUF models: discover on Hugging Face, download with integrity verification, maintain a first-class on-disk inventory, and detect upstream updates — all while reusing `@bonobo/ui` primitives and the existing download/SSE infrastructure.

## Background — what is changing from v1

The v1 portal (shipped via the 2026-04-16 design) established the backend search proxy (`/api/hf/*`), preset persistence (`/api/hf-presets/*`), and the in-settings UI (`HuggingFaceModels.tsx`). It has significant gaps that users hit in practice:

| Gap (v1 behavior) | Impact |
|---|---|
| Downloads issued from the **browser directly to HF CDN** | No resume after closing the drawer; files land in the browser's download dir, not `~/models/`; no auth header for gated models; no SHA verification |
| No `HF_TOKEN` support (`ALLOWED_API_KEY_ENVS` omits it) | Anon rate limit (500/5min) reached in minutes of browsing; gated models (Llama 3, Gemma) unusable |
| No pinned commit SHA or per-file SHA256 persisted | Cannot reliably detect updates; cannot verify downloaded bytes |
| No GGUF metadata parsing | `contextSize`, `architecture`, `chatTemplate`, `vision` all entered manually in `HFCreatePresetModal` |
| No mmproj companion pairing | Vision models silently broken |
| No split-file handling (`*-00001-of-NNNNN.gguf`) | Picking one part produces an unloadable model |
| No disk inventory for unregistered GGUFs | Files on disk but not in `hf-presets.json` are invisible |
| No update check for model weights | Users don't know when a repo publishes a new quant |
| `HFPreset` duplicated 3 ways (`modelPresets.ts`, `hfPresets.ts`, `huggingfaceApi.ts`) | Will drift; already missing fields (`mmproj`, `vision`, `softContextBudget`) on v1 surface |
| `hfPresets.ts` uses raw `writeFileSync` | Non-atomic; crash mid-write corrupts `hf-presets.json` |
| `MAX_DOWNLOAD_SIZE_BYTES` default 2 GB | Blocks routine GGUF downloads (4–20 GB) |

v2 addresses every item above.

## Decisions captured during brainstorming

| # | Decision |
|---|---|
| 1 | **Scope:** full redesign to a top-level `/models` route with Browse / Installed / Updates tabs |
| 2 | **Formats:** GGUF only (no safetensors / no pluggable-format abstraction for now — YAGNI) |
| 3 | **HF token:** optional; lazy-prompted when a call returns 401/403 (gated) or 429 (rate-limit) |
| 4 | **Update detection:** manual + opportunistic (auto-check on portal open, 1h debounce per repo); **notify-only**, never auto-download |
| 5 | **Post-download:** auto-create preset (zero-click) from inferred GGUF metadata; user edits via existing Inference Tuning if needed |
| 6 | **Inventory model:** every installed model has an auto-created preset (`preset_id NOT NULL`); mmproj files and split parts are attributes of the parent installed_models row, not separate rows |
| 7 | **Storage:** `~/models/` default, overridable via new `MODELS_DIR` env var |
| 8 | **Split GGUF files:** detected from sibling list, downloaded atomically as one bundle |
| 9 | **mmproj:** auto-detect sibling; user opt-in (not auto-download) because of bandwidth cost; flagged as "vision needs mmproj" when missing |
| 10 | **VRAM fit:** traffic-light badge (green/yellow/red) per row, using existing `useVram` hook |
| 11 | **Gated models:** 403 → open `https://huggingface.co/<repo>` in system browser; show "I've accepted — retry" button; no attempt to automate license consent |
| 12 | **Integrity:** SHA256 verification on every download (compare to HF `X-Linked-Etag`); `.part → final` rename only on match |

## Architecture & file layout

### New backend

```
server/src/
├── services/modelPortal.ts            NEW — cohesive service: HF client,
│                                       download coordinator, GGUF inspector,
│                                       update checker. EventEmitter for SSE.
├── routes/models.ts                   NEW — /api/models/* endpoints
├── types/modelPortal.ts               NEW — shared HFPreset + InstalledModel +
│                                       GGUFMetadata + UpdateStatus types
├── config/paths.ts                    EXTEND — add MODELS_DIR (env-overridable)
├── stores/sqliteStore.ts              EXTEND — add installed_models table +
│                                       migration block
└── services/downloadManager.ts        EXTEND — pass extraHeaders through to
                                        EasyDL (for Authorization on HF)
```

### Deleted backend

```
server/src/routes/huggingface.ts       DELETE (absorbed into routes/models.ts)
server/src/routes/hfPresets.ts         DELETE (absorbed into routes/models.ts;
                                         auto-preset creation runs inline)
server/src/config/modelPresets.ts      TRIM — remove inline HFPreset interface,
                                         import from types/modelPortal.ts;
                                         keep getAllPresetsIncludingHF()
```

### New frontend

```
src/views/models/
├── ModelsPage.tsx                     Container + tab bar
├── BrowseTab.tsx                      Search + facet sidebar + result grid
├── InstalledTab.tsx                   Disk inventory (reuses <PresetCard>)
├── UpdatesTab.tsx                     Outdated models + per-file diff
├── components/
│   ├── ModelResultCard.tsx            Wraps <Card>+<Badge>+<Collapse>+<Group>
│   ├── QuantPickerRow.tsx             Wraps <Group>+<Badge>+<Text>+<Button>
│   └── HFTokenPrompt.tsx              Wraps <Modal>+<Alert>+<PasswordInput>
└── hooks/
    ├── useModelsStore.ts              Zustand store (search, installed,
    │                                  updates, downloads, token prompt state)
    ├── useModelSearch.ts              Debounced HF search (250ms)
    └── useModelDownloads.ts           SSE wiring, reuses downloadService.ts
```

### Deleted frontend

```
src/components/settings/HuggingFaceModels.tsx       DELETE
src/components/settings/HFModelCard.tsx             DELETE
src/components/settings/HFModelDetail.tsx           DELETE
src/components/settings/HFCreatePresetModal.tsx     DELETE
```

Main nav gets a new "Models" entry.

## Data model

### New SQLite table: `installed_models`

```sql
CREATE TABLE installed_models (
  repo_id         TEXT NOT NULL,
  filename        TEXT NOT NULL,
  commit_sha      TEXT NOT NULL,
  blob_sha256     TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  model_path      TEXT NOT NULL,
  mmproj_path     TEXT,
  split_parts     TEXT,
  gguf_metadata   TEXT NOT NULL,
  preset_id       TEXT NOT NULL,
  installed_at    INTEGER NOT NULL,
  last_checked_at INTEGER,
  PRIMARY KEY (repo_id, filename)
);
CREATE INDEX idx_installed_models_last_checked
  ON installed_models(last_checked_at);
```

- `commit_sha` + `blob_sha256` are captured from `HEAD <repo>/resolve/<rev>/<file>` at download time (`X-Repo-Commit`, `X-Linked-Etag`).
- `split_parts` is a JSON array of part file paths when a multi-part GGUF is installed; NULL otherwise.
- `mmproj_path` is NULL when no vision companion exists or the user declined to download it.
- `gguf_metadata` is a JSON-serialized `GGUFMetadata`.
- `preset_id` is NOT NULL — every installed row owns exactly one auto-created preset in `hf-presets.json`.

### Shared types (`server/src/types/modelPortal.ts`)

```typescript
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

export interface GGUFMetadata {
  architecture: string;           // e.g. "llama", "qwen2", "gemma3"
  contextLength: number;          // <arch>.context_length
  parameterCount: number | null;  // general.parameter_count
  chatTemplate: string | null;    // tokenizer.chat_template (embedded)
  quantization: string;           // parsed from filename (Q4_K_M, IQ3_XXS, ...)
  hasVision: boolean;             // true when mmproj companion is paired
}

export interface HFPreset { /* same shape as today, moved here */ }

export interface UpdateStatus {
  repoId: string;
  filename: string;
  currentCommitSha: string;
  currentBlobSha256: string;
  latestCommitSha: string;
  latestBlobSha256: string;
  hasUpdate: boolean;
  sizeDelta: number | null;
}
```

The three existing copies of `HFPreset` (`server/src/config/modelPresets.ts`, `server/src/routes/hfPresets.ts`, `src/services/huggingfaceApi.ts`) import from this module; the frontend re-exports via `src/types/modelPortal.ts`.

### Frontend store shape (`modelsStore.ts`)

```typescript
interface ModelsStore {
  searchQuery: string;
  searchFilters: {
    quant: string[];
    sizeRange: [number, number] | null;
    hasVision: boolean | null;
    architecture: string | null;
    hideGated: boolean;
  };
  searchResults: HFSearchResult[];
  searchLoading: boolean;

  installed: InstalledModel[];
  installedLoading: boolean;

  updates: UpdateStatus[];
  lastUpdateCheckAt: number | null;

  activeDownloads: Map<string, DownloadProgress>;

  tokenPromptOpen: boolean;
  tokenPromptReason: "gated" | "ratelimit" | null;

  // actions: search, installFiles, cancelDownload, checkForUpdates, ...
}
```

## Backend API surface

All routes mounted at `/api/models`.

### Search & inspection

| Method | Path | Notes |
|---|---|---|
| `GET` | `/search` | Proxy `/api/models` on HF with `search`, `filter=gguf`, `sort`, `limit`, `cursor`. Adds `Authorization` if `HF_TOKEN` stored. Server-side 5-min cache. |
| `GET` | `/repo/:repoId` | Expanded model-info: siblings, `gated`, `tags`, `lastModified`, `downloads`, `likes`. |
| `GET` | `/repo/:repoId/tree` | Recursive tree with `expand=true` → per-file `lfs.sha256` + `lfs.size`. Used for update diffs and split-file grouping. |
| `GET` | `/inspect?repoId=&filename=` | Fetch first ~4 KB of the GGUF → parse header → return `GGUFMetadata`. Used pre-download for VRAM fit preview. |

### Download lifecycle

| Method | Path | Notes |
|---|---|---|
| `POST` | `/download` | Body `{ repoId, filename, commitSha?, includeMmproj? }`. Resolves HEAD → records `X-Linked-Etag`, `X-Linked-Size`, `X-Repo-Commit` → starts `downloadManager.startDownload(...)` with `extraHeaders.Authorization`. Split-file pattern auto-enqueues all parts under one `bundleId`. Returns `{ bundleId, downloadId, mmprojPrompt? }`. |
| `GET` | `/download/:bundleId/progress` | SSE. Events: `progress`, `verifying`, `complete`, `error`. |
| `POST` | `/download/:bundleId/pause` | |
| `POST` | `/download/:bundleId/resume` | |
| `DELETE` | `/download/:bundleId` | Cancel + cleanup `.part` files. |

### Installed inventory & presets

| Method | Path | Notes |
|---|---|---|
| `GET` | `/installed` | Returns all `installed_models` rows joined with preset metadata. |
| `DELETE` | `/installed/:repoId/:filename` | Deletes file(s) from disk, SQLite row, auto-created preset. Returns 409 if the preset is currently active. |
| `POST` | `/scan` | One-off `~/models/*.gguf` scanner. For each unknown file tries fingerprint vs installed presets + HF; adopts confidently-matched files, returns remaining orphans. |

### Updates

| Method | Path | Notes |
|---|---|---|
| `GET` | `/updates` | Returns cached `UpdateStatus[]` (no network). |
| `POST` | `/updates/check` | Triggers real check. For each installed model: `GET /repo/{id}` → compare repo `sha`; on change, `GET /repo/{id}/tree` → compare per-file `lfs.sha256`; `hasUpdate=true` only when the exact file's blob changed. Server debounces per-repo to 1h. |

### HF token

| Method | Path | Notes |
|---|---|---|
| `PUT` | `/hf-token` | Body `{ token }`. Validates via `GET /api/whoami-v2`. On 200, persists via existing `saveApiKey("HF_TOKEN", ...)`; adds `"HF_TOKEN"` to `ALLOWED_API_KEY_ENVS`. |
| `DELETE` | `/hf-token` | Removes. |
| `GET` | `/hf-token/status` | `{ set, username?, tier? }` — never returns the token itself. |

### SSE events emitted by `modelPortal`

```
download.progress   { bundleId, downloaded, total, speed, partIndex?, totalParts? }
download.verifying  { bundleId, filename }
download.complete   { bundleId, installedModel }
download.error      { bundleId, error, retriable }
updates.found       { updates: UpdateStatus[] }
```

## UI — component mapping to `@bonobo/ui`

The portal writes **three** new compositional components; everything else is existing primitives.

### Page shell
- `<PageHeader>`, `<AppShell>` sections, `<Tabs>` (Browse / Installed / Updates), `<ScrollArea>`

### Browse tab
- `<TextInput variant="terminal">` (search), `<Select>` (sort)
- `<Stack>` + `<Divider>` + `<SquareToggle>` + `<Text>` for the facet sidebar
- `<Card>` → composes into `ModelResultCard` with `<Badge>` (tri-state status), `<Group>` (metadata line), `<Collapse>` (per-file section)
- `QuantPickerRow` composes `<Group>`: `<Badge>` (quant) · `<Text>` (blurb) · `<Text>` (size) · `<Badge color="green|yellow|red">` (VRAM fit) · `<Button>` (Install)
- `<Anchor target="_blank">` for "Accept on HF" gated flow
- `<Alert color="yellow">` for in-card license warnings

### Installed tab
- **`<PresetCard>`** (already purpose-built for this) + `<Menu>` for per-model actions (Swap to, Open Inference Tuning, Check for update, Reveal, Delete)
- `<Modal>` + `<Modal.Footer>` + `<Button color="danger">` for delete confirmation
- `<ResourceBar>` for the header VRAM readout
- `<CrashHistoryPanel>` surfaced when a swap fails

### Updates tab
- `<Alert color="blue">` banner
- `<Card>` per update row with `<Code>` for sha fragments, `<Group>` layout, `<Button>` (Update)

### Active downloads drawer (cross-tab)
- `<Drawer>` + **`<DownloadItemRow>`** (existing) + `<Progress>` + `<Loader>`

### HF token prompt
- `HFTokenPrompt`: `<Modal>` + `<Alert>` (context) + `<PasswordInput>` + `<Button>` (save/cancel) + `<Anchor>` to https://huggingface.co/settings/tokens

### Toast feedback
- `notify(...)` helper from `@bonobo/ui`

**Only three genuinely new components:** `ModelResultCard`, `QuantPickerRow`, `HFTokenPrompt`. All are thin composites of existing primitives; candidates for promotion to `@bonobo/ui` if reused elsewhere.

## Key flows

### Download (happy path)

1. User clicks **Install** on a quant.
2. `POST /api/models/download` →
   1. `HEAD <repo>/resolve/main/<file>` → record `X-Linked-Etag`, `X-Linked-Size`, `X-Repo-Commit`.
   2. `GET /repo/{id}/tree` → detect split files (`*-NNNNN-of-NNNNN.gguf`) and mmproj sibling.
   3. If split: enqueue all parts under one `bundleId`. If mmproj: respond with `mmprojPrompt: true` and pause until frontend confirms include/skip.
   4. `downloadManager.startDownload(url, { extraHeaders: { Authorization } })` targeted at `MODELS_DIR/<filename>.part`.
   5. Return `{ bundleId, downloadId }`.
3. Frontend opens SSE → renders `<DownloadItemRow>` globally + inline progress on the card.
4. On byte completion: verify SHA256 == `X-Linked-Etag`. If match: rename `.part → final`, parse GGUF header, `INSERT INTO installed_models`, call the existing `hf-presets` upsert with inferred fields, emit `download.complete`.
5. Frontend: card flips to `INSTALLED`; preset appears in ModelPanel; `notify("… installed")`.

### Update check (opportunistic)

1. User opens `/models`.
2. `GET /api/models/updates` returns cached state immediately.
3. In parallel, `POST /api/models/updates/check` (debounced 1h per repo server-side).
4. For each installed model: `GET /repo/{id}` → if repo `sha` changed, `GET /repo/{id}/tree` → compare per-file `lfs.sha256` → `hasUpdate=true` only when **that specific file** changed.
5. Updates tab count badge updates; no toast unless user is on the Updates tab.

### Gated model redirect

1. `HEAD` returns 403 with `{ error: "You have to accept the license..." }`.
2. Card's Install button is replaced by `<Alert color="yellow">` + `<Anchor target="_blank">` to `https://huggingface.co/<repo>` + `<Button>I've accepted — retry</Button>`.
3. On retry: access-probe TTL (1h) invalidated; HEAD re-issued; success → normal download flow.

### HF token lazy prompt

1. Any call returns 401 (gated + no token) or 429 (rate-limit).
2. `modelPortal` sets `X-Portal-Needs-Token: gated|ratelimit` header on the response.
3. Frontend store opens `HFTokenPrompt` with context copy.
4. `PUT /api/models/hf-token` validates via `whoami-v2` → `saveApiKey("HF_TOKEN", …)`.
5. Original request retried transparently.

## Error handling

| Failure | Handling |
|---|---|
| HF API 5xx | Expo backoff (1s/2s/4s/8s), max 3 retries, then `<Alert color="red">` |
| HF API 429 | Parse `RateLimit: r=<remaining>;t=<seconds>`, back off that long, surface `HFTokenPrompt` if anonymous |
| HF API 403 gated | Show gated UI; no retry until user accepts |
| Download mid-stream failure | EasyDL already handles → `.part` retained 24h for resume; retry button in `<DownloadItemRow>` |
| SHA256 mismatch | `.part` deleted; no SQLite write; `<Alert color="red">` "Checksum mismatch — repo may have force-pushed; retry" |
| Disk full | Pre-flight `fs.statfs()` vs `X-Linked-Size * 1.1`; refuse with explicit free-space message |
| GGUF header parse failure | Download still succeeds; metadata fields default to safe fallbacks (ctx=4096, arch="unknown"); preset created; `notify` warns "Review preset before use" |
| mmproj download fails, main succeeded | Install main model with `mmproj_path = NULL`; Installed tab surfaces "Vision requires mmproj — [Retry]" |
| SQLite write failure | Transaction rolls back; emit `download.error retriable: false`; downloaded file kept for re-registration via `/api/models/scan` |
| HF token `whoami-v2` 401 | Don't persist; inline "Invalid token" in `HFTokenPrompt` |
| Delete with preset active | Return 409; `<Modal>` "Swap to another preset first" |

## Testing strategy

### Backend (`server/src/__tests__/`)

Following the existing mirror-the-source-tree convention:

- `services/modelPortal.test.ts`
  - `parseGgufHeader` — synthetic 4 KB fixtures → expected `GGUFMetadata`
  - `detectSplitFiles` — `*-00001-of-00008.gguf` pattern recognition
  - `detectMmproj` — sibling list with/without `*mmproj*`
  - `quantFromFilename` — edge cases (`Q4_K_M`, `IQ3_XXS`, `MXFP4`)
  - `vramFitClassifier(modelSize, freeVram)` → green/yellow/red thresholds
  - `computeUpdate` — repo sha changed but target file's sha256 unchanged → `hasUpdate === false`
- `services/modelPortal.integration.test.ts` (gated on `HF_TEST_TOKEN`)
  - Real HF `GET /api/models` response shape
  - `HEAD` returns `X-Linked-Etag` + `X-Linked-Size` for a known public GGUF
- `routes/models.test.ts`
  - `/search` injects `filter=gguf`
  - `/download` rejects gated repo without token
  - `/installed` returns joined preset metadata
  - `/updates/check` debounces per-repo within 1h

### Frontend (Vitest + RTL)

- `src/views/models/__tests__/BrowseTab.test.tsx`
  - Tri-state badges render per install status
  - VRAM badge color derived from mocked `useVram`
  - Gated card shows Accept-on-HF anchor with `target="_blank"`
  - Quant picker expand/collapse via `<Collapse>`
- `src/views/models/__tests__/modelsStore.test.ts`
  - Token prompt opens on `X-Portal-Needs-Token` response header
  - Search debounced to 250 ms

### Manual pre-ship checklist

- Download a small (<1 GB) GGUF end-to-end — file on disk, preset, row in Installed tab
- Download a split (70B) GGUF — all parts present, atomic
- Pause/resume across browser refresh (downloadManager persistence)
- Gated flow with a real Llama 3 repo
- Force SHA256 mismatch (edit `.part`) → cleanup verified
- Kill server mid-download → restart → resume state intact
- Delete active preset → expect 409
- `POST /updates/check` against a repo known to rebuild frequently (e.g. `bartowski/*`)

## Migration & rollout

The v2 portal **ships in a single deploy**, with no feature flag. v1 API routes get one-deploy deprecation: the v2 deploy serves 308 redirects from the old paths; the subsequent deploy deletes them.

### Deploy #1 (this design)

1. Add `installed_models` table via `sqliteStore.ts` migration block (follows `benchmarkResultStore` pattern).
2. First-boot seed migration: scan `~/models/*.gguf` vs `hf-presets.json`; for each match, insert `installed_models` row with `last_checked_at = NULL` (forces a first-time update check on next portal open). Orphan files (no matching preset) are not adopted here — user can surface them via Installed tab's "Scan disk".
3. `/api/huggingface/*` and `/api/hf-presets/*` return 308 redirects to `/api/models/*` equivalents (keeps old frontend paths working if anything still calls them mid-rollout).
4. Add "Models" nav entry pointing to `/models`.
5. Delete `HuggingFaceModelsPanel` and children from `src/components/settings/`.
6. Consolidate `HFPreset` in `server/src/types/modelPortal.ts`.

### Deploy #2 (follow-up, next release cycle)

- Remove the 308 redirect shims (`routes/huggingface.ts` and `routes/hfPresets.ts` files deleted).

### Logical build order (rollout sequence, not a schedule)

1. Shared types + `MODELS_DIR` constant + SQLite migration
2. Backend `modelPortal.ts` service + `routes/models.ts` (search, inspect, installed)
3. Backend download path (SHA verify, GGUF parse, preset auto-create)
4. Backend update checker
5. Frontend `ModelsPage` shell + `BrowseTab`
6. `InstalledTab` (reuses `<PresetCard>`)
7. `UpdatesTab`
8. `HFTokenPrompt` + gated flow
9. Deprecation and deletion of v1 surface

## Non-goals (explicit out-of-scope)

- Safetensors / transformers support (no runtime can consume them today)
- Silent / scheduled / background auto-updates (research: universal user pushback)
- License-acceptance automation (ToS-sensitive; varies per repo)
- In-app GGUF re-quantization
- Multi-source registries beyond Hugging Face
- Portal-driven Ollama integration

## Open questions

None at spec sign-off. Minor details resolved by defaults during implementation:

- Exact VRAM thresholds for green/yellow/red (start with: green if `model * 1.15 < freeVram`, yellow if `model * 1.0 < freeVram`, else red — tunable constant)
- Server-side search cache TTL (start at 5 min, matches v1)
- `.part` GC window (start at 24 h, matches established pattern)

## Appendix — Hugging Face API cheat sheet

Base: `https://huggingface.co`. Rate limits (5-min windows): Anonymous 500 API / 3k Resolver; Free+token 1k / 5k; PRO 2.5k / 12k.

| Call | Purpose |
|---|---|
| `GET /api/models?search=&filter=gguf&sort=downloads&limit=30&expand=siblings,gated,tags,lastModified,downloads,likes` | Search |
| `GET /api/models/{repo_id}` | Model info (`sha`, `gated`, `siblings[]`, `lastModified`) |
| `GET /api/models/{repo_id}/tree/{rev}?expand=true&recursive=true` | Per-file `lfs.sha256`, `lfs.size` |
| `GET /{repo_id}/resolve/{rev}/{path}` | Download (302 → `cdn-lfs.hf.co`; `Range: bytes=` supported) |
| `HEAD` same URL | Returns `X-Repo-Commit`, `X-Linked-Etag`, `X-Linked-Size` |
| `GET /api/whoami-v2` | Token validation |

Auth on redirect: `cdn-lfs.hf.co` presigned URLs carry auth in the query string; do **not** re-send the `Authorization` header — some CDNs reject double-auth. Use `fetch` with `redirect: "manual"`, then re-issue without the header.
