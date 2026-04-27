# Download Subsystem Unification — Design

**Date:** 2026-04-26
**Status:** Proposed
**Plan:** `docs/superpowers/plans/2026-04-26-download-subsystem-unification.md`
**Roadmap entry:** `docs/roadmap.md` Phase 10

---

## 1. Goal

Collapse every download codepath in bonobo-terminal — managed HTTP, HuggingFace model bundles, yt-dlp/gallery-dl subprocesses, ik_llama.cpp binary updater, LLM `download_file` tool — into a **single coordinator** with one source of truth for state, progress, lifecycle, and persistence. The Downloads tab should show every byte that's currently moving across the wire, regardless of which subsystem started it.

Today there are six call sites that all "download" but talk past each other: one nominal manager, two subprocess-driven dispatchers that batch-register after the fact, one updater that runs entirely off-channel, and a model-portal `Bundle` abstraction that owns its own state machine. The result is duplicated retry/throttle/cleanup logic, inconsistent UX, and an updater that's invisible to the UI.

**Non-goals:** changing the actual transports (EasyDL, fetch+stream, yt-dlp, gallery-dl all stay), changing the on-disk persistence format beyond additive fields, or extending the LLM tool API surface.

---

## 2. Current state

### 2.1 Inventory

| Path | LOC | Transport | State owner | Visible in UI? |
|---|---|---|---|---|
| `services/downloadManager.ts` | 422 | EasyDL (chunked, resumable) | `downloads.json` + in-memory Map | ✓ |
| `services/modelPortal/download.ts` | 430 | Delegates to DM, then SHA-verify + move + GGUF parse + preset mint | In-memory `bundles` Map | ✓ (per-part, not bundle) |
| `services/llama/updater/download.ts` | 87 | `fetch` + Bun writer | None — caller owns | **✗** |
| `services/llama/updater/ikLlamaUpdater.ts` | 305+ | Calls `downloadAsset`, emits `downloading` events | EventEmitter, separate channel | ✗ |
| `tools/download/downloadFile.ts` | 129 | DM via `startDownload` | DM | ✓ |
| `tools/download/youtubeDispatch.ts` | 222 | yt-dlp subprocess | After-the-fact `registerCompleted` | ✓ (only after done) |
| `tools/download/deviantartDispatch.ts` | 196 | gallery-dl subprocess | Before/after dir diff → `registerCompleted` | ✓ (only after done) |
| `routes/downloads.ts` | 196 | SSE relay over DM events | DM | n/a |
| `routes/models.ts` (lines 50–123) | ~75 | DM `update` listener → `findBundleByDownloadId` → `finalizeBundle` | DM + bundles Map | n/a |
| `src/services/downloadService.ts` | 151 | HTTP + SSE parser | n/a | n/a |
| `src/stores/downloadStore.ts` | 38 | Zustand `Map<id, DownloadItem>` | Frontend | n/a |
| `src/hooks/useDownloads.ts` | 128 | SSE per-id, fetch on mount | n/a | n/a |
| `src/components/downloads/DownloadsView.tsx` | 156 | Render via hook | n/a | n/a |

**~2,635 LOC across 13 files.**

### 2.2 What bypasses `downloadManager`

| Bypass | File:Line | Symptom |
|---|---|---|
| ikLlama binary updater fully off-channel | `services/llama/updater/download.ts:16-67` calling `fetch` directly | Updater progress invisible to Downloads tab; separate EventEmitter at `ikLlamaUpdater.ts:305` |
| HF model finalization owns its own state machine | `services/modelPortal/download.ts:42-59,193-209,247-387` | `Bundle` Map duplicates DM persistence; finalization (verify/move/preset) lives in same file as orchestration |
| yt-dlp registers only on success | `tools/download/youtubeDispatch.ts:191-204` | No live % bar; cancellation orphans `.part` files |
| gallery-dl registers via dir-diff after exit | `tools/download/deviantartDispatch.ts:120-145` | Same as yt-dlp; per-file events lost |
| `download_file` tool reimplements wait-for-complete | `tools/download/downloadFile.ts:34-121` | 100 lines of EventListener bookkeeping that should be a single `await coordinator.waitFor(id, opts)` |
| `ikLlamaUpdater` re-implements retry/backoff | `services/llama/updater/download.ts:22-65` | Duplicate of EasyDL's `maxRetry: 3, retryBackoff: 1000` |

### 2.3 Inconsistency hotspots

- **Throttle**: 500 ms (DM) / 1000 ms (yt-dlp, gallery-dl) / 2000 ms (`download_file`).
- **Retry**: 3× exp (EasyDL), 3× exp (ikLlama), none (yt-dlp, gallery-dl).
- **Size guard**: pre-flight HEAD (DM, `download_file`); none (yt-dlp, gallery-dl); disk-space check only (ikLlama).
- **Cleanup**: chunk scrub (DM); orphaned `.part` files (yt-dlp, gallery-dl); `rmSync` on incomplete (ikLlama).
- **Auth**: `extraHeaders` (DM, modelPortal); env-only (ikLlama for `GITHUB_TOKEN`); none (others).

---

## 3. Target architecture

### 3.1 New module layout

```
server/src/services/
  downloadCoordinator/
    index.ts              # public barrel — DownloadCoordinator singleton
    coordinator.ts        # DownloadCoordinator class (~600 LOC, replaces downloadManager.ts)
    types.ts              # DownloadEntry, DownloadGroup, DownloadStatus, DownloadSource
    transport/
      easydl.ts           # managed chunked transport (~150 LOC, extracted from current DM)
      fetchStream.ts      # bun-fetch streaming transport (replaces llama/updater/download.ts)
    sources/
      external.ts         # registerExternal / report / mark API for subprocess sources
    groups.ts             # DownloadGroup logic — membership, post-processors, completion gating
    persistence.ts        # downloads.json read/write (extracted from current DM)
    progressThrottler.ts  # shared throttle util
    retryWithBackoff.ts   # shared retry util
    auth/
      authChain.ts        # AuthProvider chain (HF, GitHub)
      hfAuthProvider.ts
      githubAuthProvider.ts
  downloadManager.ts      # 14-line shim re-exporting downloadCoordinator (matches modelPortal.ts pattern)
```

The shim mirrors the `modelPortal.ts` re-export pattern (`server/src/services/modelPortal.ts` re-exports `modelPortal/index.ts`) so external imports keep working through the migration.

### 3.2 Type contracts

```typescript
// services/downloadCoordinator/types.ts

export type DownloadStatus =
  | "queued" | "downloading" | "paused" | "verifying"
  | "complete" | "error";

export type DownloadSource =
  | "easydl"           // managed chunked HTTP
  | "fetch-stream"     // managed single-stream HTTP (Bun fetch)
  | "yt-dlp"
  | "gallery-dl"
  | "ikllama-updater";

export interface DownloadEntry {
  id: string;
  groupId: string | null;
  source: DownloadSource;
  url: string;
  filename: string;
  destPath: string;
  status: DownloadStatus;
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
  startedAt: number;
  error?: string;
  /** Free-form, per-source metadata that survives persistence. */
  meta?: Record<string, unknown>;
}

export type GroupKind =
  | "hf-model"           // multi-part GGUF + optional mmproj
  | "yt-dlp-playlist"    // multiple videos from one URL
  | "ikllama-update"     // single zip + extract + activate
  | "ad-hoc";            // anything else needing post-processing

export interface DownloadGroup {
  id: string;
  kind: GroupKind;
  memberIds: string[];
  status: "downloading" | "verifying" | "complete" | "error";
  startedAt: number;
  meta: Record<string, unknown>;
  error?: string;
}

export type GroupPostProcessor = (
  group: DownloadGroup,
  members: DownloadEntry[],
) => Promise<void>;
```

### 3.3 Coordinator interface

```typescript
// services/downloadCoordinator/index.ts

export interface DownloadCoordinator extends EventEmitter {
  // — Managed downloads (the EasyDL / fetch-stream paths) —
  startManagedDownload(opts: {
    url: string;
    filename?: string;
    destPath?: string;          // overrides default ~/Downloads
    transport?: "easydl" | "fetch-stream";  // default "easydl"
    extraHeaders?: Record<string, string>;
    expectedSize?: number;      // for transports that don't get size from HEAD
    groupId?: string;
    meta?: Record<string, unknown>;
  }): Promise<DownloadEntry>;

  // — External (subprocess) downloads —
  registerExternal(opts: {
    url: string;
    filename: string;
    destPath: string;
    source: "yt-dlp" | "gallery-dl" | "ikllama-updater";
    totalBytes?: number;        // unknown until parsed; updated via reportProgress
    groupId?: string;
    meta?: Record<string, unknown>;
  }): DownloadEntry;
  reportExternalProgress(id: string, p: {
    downloaded: number;
    total?: number;
    speed?: number;
  }): void;
  markExternalComplete(id: string, opts?: { totalBytes?: number; destPath?: string }): void;
  markExternalError(id: string, error: string): void;

  // — Lifecycle (unchanged surface) —
  pauseDownload(id: string): DownloadEntry | null;
  resumeDownload(id: string): DownloadEntry | null;
  cancelDownload(id: string): boolean;
  cancelAll(): number;

  // — Wait helpers (replaces ad-hoc EventListener loops in tools) —
  waitForCompletion(id: string, opts?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (entry: DownloadEntry) => void;
  }): Promise<DownloadEntry>;

  // — Groups —
  createGroup(kind: GroupKind, meta?: Record<string, unknown>): DownloadGroup;
  registerGroupPostProcessor(groupId: string, processor: GroupPostProcessor): void;
  cancelGroup(groupId: string): Promise<boolean>;
  getGroup(groupId: string): DownloadGroup | null;
  findGroupByMember(downloadId: string): DownloadGroup | null;
  listGroups(): DownloadGroup[];

  // — Reads (unchanged) —
  listDownloads(): DownloadEntry[];
  getDownload(id: string): DownloadEntry | null;
}

// Events:
//   "update"        (id: string, entry: DownloadEntry)        — existing
//   "removed"       (id: string)                              — existing
//   "group:update"  (groupId: string, group: DownloadGroup)   — new
//   "group:complete"(groupId: string, group: DownloadGroup, members: DownloadEntry[]) — new
//   "group:error"   (groupId: string, group: DownloadGroup, error: string)            — new
```

`DownloadEntry`'s existing fields are preserved verbatim; `groupId`, `source`, `startedAt`, `meta` are additive. `downloads.json` schema gains those fields with safe defaults on load (`source: "easydl"`, `groupId: null`, `startedAt: Date.now()`).

### 3.4 Group post-processors

Groups gate completion: a group fires `group:complete` only when **every** member reaches `status === "complete"`. The registered post-processor runs once, in the group's lifecycle, before `group:complete` is emitted to subscribers. If the post-processor throws, the group transitions to `error`, members are not auto-deleted (the user may want to retry), and `group:error` carries the message.

```typescript
const group = coord.createGroup("hf-model", {
  repoId, primaryFilename, commitSha, blobSha256, sizeBytes,
  parts: [...], mmprojFilename, splitParts, modelsRoot,
});

for (const f of filesToDownload) {
  await coord.startManagedDownload({
    url: resolved.downloadUrl,
    filename: basename(f),
    extraHeaders: shouldAuth ? { Authorization: `Bearer ${token}` } : undefined,
    groupId: group.id,
    meta: { partFilename: f, blobSha256: resolved.blobSha256 },
  });
}

coord.registerGroupPostProcessor(group.id, async (g, members) => {
  // Verify each member's SHA, move into MODELS_DIR, parse GGUF,
  // upsert HFPreset + InstalledModel. Same body as today's finalizeBundle,
  // but reads `g.meta` instead of `bundles.get(bundleId)`.
});
```

### 3.5 Bundle retirement

`Bundle` and the `bundles: Map<string, Bundle>` in `services/modelPortal/download.ts` are deleted. Every Bundle field maps onto either a `DownloadGroup` (for orchestration metadata) or a `DownloadEntry.meta` payload (for per-part metadata):

| Bundle field | New home |
|---|---|
| `bundleId` | `DownloadGroup.id` |
| `repoId, primaryFilename, commitSha, blobSha256, sizeBytes, mmprojFilename, splitParts, modelsRoot` | `DownloadGroup.meta` (typed view via `getHfModelGroup(group)`) |
| `downloadIds` | `DownloadGroup.memberIds` |
| `parts[]` | derive from `members` + per-member `meta.partFilename` / `meta.blobSha256` |
| `status: "downloading" | "verifying" | "complete" | "error"` | `DownloadGroup.status` (same enum) |
| `startedAt` | `DownloadGroup.startedAt` |

`finalizeBundle()` becomes the post-processor body. `pauseBundle` / `resumeBundle` / `cancelBundle` collapse into thin wrappers over `coord.cancelGroup` (or new `coord.pauseGroup` / `coord.resumeGroup`, fanning out across `memberIds`). `findBundleByDownloadId` becomes `coord.findGroupByMember`.

The 75-line update handler at `routes/models.ts:50–123` that owns `bundlePartsCompleted` is **deleted**: gating moves into the coordinator. Routes only subscribe to `group:*` events for SSE relay.

### 3.6 External source live progress

yt-dlp and gallery-dl gain real-time progress by parsing their stdout as it streams (full option (c) from clarifying-questions, accepting fragility):

**yt-dlp** (`youtubeDispatch.ts`): existing `parseYtdlpProgress` already extracts `[download]  45.2% of 15.84MiB at 2.34MiB/s ETA 00:05`. New work:
1. Parse the size token (`15.84MiB` → 16,609,935 bytes via existing helpers).
2. Parse percentage, derive `downloaded = total * pct / 100`.
3. Detect `Destination: <path>` to learn the actual filename early, register the entry then, and report progress as it streams.
4. Detect `Merging formats into "<path>"` to update `destPath` post-merge.
5. On exit code 0, `markExternalComplete(id, { totalBytes: stat(destPath).size })`.
6. On non-zero exit, `markExternalError(id, errorLines)`.

**gallery-dl** (`deviantartDispatch.ts`): output is one absolute path per saved file. New work:
1. For each `Saved <path>` line, register a fresh external entry under one playlist-style group, `markExternalComplete` with `stat()` size on the next stdout line (which might be the next file or a control line).
2. Group post-processor is a no-op (gallery-dl doesn't need finalization), but the group exists so the UI shows "DeviantArt: 7 of 50 files" instead of 50 isolated rows.

Stdout-format fragility is mitigated by:
- A regex-only parser layer that returns `null` for unrecognized lines (already the pattern). Unknown lines become aggregate "still working" pulses, not crashes.
- A test fixture per source (`__tests__/fixtures/yt-dlp-output.txt`, `gallery-dl-output.txt`) recorded from a real run; the parser is tested against it.
- A version assertion at startup (`yt-dlp --version`, `gallery-dl --version`) logged once so future regressions can be matched against tool versions.

### 3.7 ikLlama updater integration

`services/llama/updater/download.ts:downloadAsset` is **deleted**. The fetch+stream loop becomes coordinator transport `fetch-stream` (lives at `downloadCoordinator/transport/fetchStream.ts`). `ikLlamaUpdater._prepareBuild` switches from:

```typescript
await downloadAsset(asset.url, zipPath, asset.size, (p) => this.emit("downloading", p));
```

to:

```typescript
const group = coord.createGroup("ikllama-update", { build: releaseInfo.build, commit: releaseInfo.commit });
const entry = await coord.startManagedDownload({
  url: asset.url,
  destPath: zipPath,
  transport: "fetch-stream",
  expectedSize: asset.size,
  groupId: group.id,
  meta: { kind: "release-zip", asset: asset.name },
});
coord.registerGroupPostProcessor(group.id, async (_, members) => {
  await extractAndVerifyZip(/* ... */);
  // _activateBuild stays in IkLlamaUpdater — still needs llamaManager coordination.
});
const final = await coord.waitForCompletion(entry.id);
```

The `IkLlamaUpdater extends EventEmitter` API is **preserved** for callers (frontend `LlamaUpdatesPanel`); internally it forwards `coord.on("update", ...)` filtered to its group's members → `this.emit("downloading", ...)`. The Downloads tab gains visibility automatically.

### 3.8 LLM `download_file` tool

The 90-line wait-for-complete machinery in `tools/download/downloadFile.ts:34-121` collapses to ~15 lines:

```typescript
const entry = await coord.startManagedDownload({ url, filename });
const final = await coord.waitForCompletion(entry.id, {
  timeoutMs: 5 * 60_000,
  signal: ctx.signal,
  onProgress: (e) => {
    if (e.status === "downloading" && e.total > 0) {
      const pct = e.percent.toFixed(0);
      const sizeMB = (e.total / 1024 / 1024).toFixed(1);
      ctx.onProgress?.(`Downloading ${pct}% of ${sizeMB} MB`);
    }
  },
});
return `Downloaded: ${final.filename} (${(final.total / 1024 / 1024).toFixed(1)} MB)\nDestination: ${final.destPath}`;
```

`waitForCompletion` internally uses the same throttle utility, so the 2 s tool-level throttle is no longer special.

### 3.9 Auth header chain

```typescript
// services/downloadCoordinator/auth/authChain.ts
export interface AuthProvider {
  /** Return headers for `url`, or null if not applicable. */
  headersFor(url: string): Record<string, string> | null;
}

export class HFAuthProvider implements AuthProvider {
  headersFor(url: string) {
    if (url.includes("cdn-lfs.hf.co")) return null;          // pre-signed
    if (!url.includes("huggingface.co")) return null;
    const token = getHfToken();
    return token ? { Authorization: `Bearer ${token}` } : null;
  }
}

export class GitHubAuthProvider implements AuthProvider {
  headersFor(url: string) {
    if (!url.includes("api.github.com") && !url.includes("github.com/")) return null;
    const token = process.env.GITHUB_TOKEN;
    return token ? { Authorization: `Bearer ${token}` } : null;
  }
}

export const authChain: AuthProvider[] = [new HFAuthProvider(), new GitHubAuthProvider()];

export function resolveHeaders(url: string, override?: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const p of authChain) {
    const h = p.headersFor(url);
    if (h) Object.assign(merged, h);
  }
  if (override) Object.assign(merged, override);  // explicit override wins
  return merged;
}
```

Coordinator transports call `resolveHeaders(url, opts.extraHeaders)` instead of reading `extraHeaders` raw. Behavior equivalence: today's HF call sites pass `Authorization` explicitly, which still wins via `override`. New benefit: any future GitHub-API download (e.g. private release assets) automatically picks up `GITHUB_TOKEN` without per-call plumbing.

### 3.10 Frontend changes

#### SSE event shape (additive only)

Existing event:
```json
{ "type": "progress", "id": "...", "downloaded": ..., "total": ..., "speed": ..., "percent": ..., "status": "downloading" }
```

New fields:
```json
{
  "type": "progress",
  "id": "...",
  "groupId": "<uuid>" | null,
  "source": "easydl" | "yt-dlp" | "gallery-dl" | "ikllama-updater" | "fetch-stream",
  "downloaded": ..., "total": ..., "speed": ..., "percent": ...,
  "status": "downloading"
}
```

No removed fields. Existing frontend keeps working before its update.

#### New SSE endpoint: global stream

```
GET /api/downloads/stream
```

Multi-event SSE that emits one event per coordinator state change (entry or group). Keeps the per-download `/api/downloads/:id/progress` endpoint for the existing tool flow, but the Downloads tab moves to the global stream so it learns about new external entries (yt-dlp starting from a chat tool call, ikLlama updater kicking off, etc.) without polling.

Event types: `entry.update`, `entry.removed`, `group.update`, `group.complete`, `group.error`.

#### Frontend store + hook

`src/types/downloads.ts`: extend `DownloadItem` (in `@bonobo/ui`) with `groupId?: string | null`, `source?: DownloadSource`. Add a sibling `DownloadGroupItem` type.

`src/stores/downloadStore.ts`: add `groups: Map<string, DownloadGroupItem>` alongside `downloads`, plus `upsertGroup`, `removeGroup`.

`src/hooks/useDownloads.ts`: replace per-id SSE setup with a single global-stream subscription that fans out `entry.update` → `updateDownload`, `group.update` → `upsertGroup`, etc. Per-id streams stay available for callers like the upload modal that just want one specific download.

`src/components/downloads/DownloadsView.tsx`: render groups as collapsible parents (e.g. "HuggingFace: bartowski/Qwen3-9B-GGUF (3 parts)") with member rows nested. Standalone (`groupId === null`) entries render flat as today.

#### `@bonobo/ui` library

`DownloadItem` type extension is additive; ship as `0.7.27` (or whatever the next available version is). The viewer remote consumes the same type, so no Federation surface change beyond a re-published bundle.

---

## 4. Migration map

| Current call site | After |
|---|---|
| `downloadManager.startDownload(url, filename, opts)` | `coord.startManagedDownload({ url, filename, extraHeaders: opts?.extraHeaders })` |
| `downloadManager.registerCompleted({ url, filename, destPath, totalBytes })` | `const e = coord.registerExternal({ source: "...", url, filename, destPath, totalBytes }); coord.markExternalComplete(e.id, { totalBytes })` |
| `downloadManager.pauseDownload / resumeDownload / cancelDownload / cancelAll / listDownloads / getDownload` | identical signatures on `coord` |
| `bundles.get(bundleId)` | `coord.getGroup(bundleId)` (kind === `"hf-model"`) |
| `findBundleByDownloadId(id)` | `coord.findGroupByMember(id)` |
| `finalizeBundle(bundleId)` | post-processor body; runs automatically |
| `pauseBundle / resumeBundle / cancelBundle` | `coord.cancelGroup(id)` (+ `pauseGroup` / `resumeGroup` if needed) |
| `downloadAsset(url, dest, size, onProgress)` | `coord.startManagedDownload({ url, destPath, transport: "fetch-stream", expectedSize: size }); coord.waitForCompletion(...)` |
| `downloadManager.on("update", handler)` in `routes/models.ts:58` | **deleted** — gating moves into coordinator |

---

## 5. Acceptance criteria

### 5.1 Functional

- [ ] `coord.startManagedDownload` produces identical bytes-on-disk + persistence behaviour to today's `downloadManager.startDownload` for a 100 MB test fixture (golden-file test).
- [ ] HF model download (single-file, 4-part split, mmproj) produces identical `installed_models` row + `HFPreset` to today, byte-for-byte.
- [ ] yt-dlp single-video download shows live `%` updates in the Downloads tab during execution (verified via Playwright e2e `e2e/models-browse.spec.ts` extension).
- [ ] yt-dlp playlist creates one group with N members; cancelling the group cancels all in-flight subprocesses and removes partials.
- [ ] gallery-dl download with `limit: 10` registers exactly 10 group members.
- [ ] ikLlama updater download appears in the Downloads tab during the build phase; reaches 100% before extract phase begins.
- [ ] `download_file` LLM tool produces same chat-stream output as today for a 5 MB test URL (token-by-token diff against fixture).
- [ ] Cancellation of an in-flight HF model bundle deletes all part files (existing test from `__tests__/services/modelPortal/download.test.ts` continues passing).
- [ ] Server restart mid-yt-dlp: the orphaned `.part` files are cleaned up by the new GC pass on next coordinator init.

### 5.2 Non-functional

- [ ] Single-flight concurrency limit (currently 5) preserved.
- [ ] `downloads.json` round-trips through coordinator with old-schema entries (no `source`/`groupId`/`startedAt`) without crashing.
- [ ] No new dependencies added; transports use existing `easydl` + `Bun.fetch`.
- [ ] All existing `.test.ts` files continue passing (132/132).
- [ ] Typecheck clean in both workspaces.
- [ ] CSS lint unchanged.
- [ ] No SSE event field removed (backward compat for older frontend builds).

### 5.3 Observability

- [ ] One log line per group transition (`download.group <id> hf-model: downloading → verifying → complete`).
- [ ] One log line per external source registration with the parsed tool version.
- [ ] Drift assertion in `coordinator.ts` startup: every `DownloadSource` enum value has a corresponding transport or external-source path.

---

## 6. Risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Stdout parsing breaks on yt-dlp/gallery-dl version bump | Medium | Test fixtures recorded against current `yt-dlp 2025.x` + `gallery-dl 1.x`; on parse failure, drop to coarse "still working" pulse — no crash. Version assertion logged at startup. |
| Bundle retirement breaks live HF downloads in flight at deploy time | Low (single-user dev) | Migration script in coordinator init: any `bundles.json` (none today) is ignored; `downloads.json` schema upgrade is additive. |
| `routes/models.ts:50-123` deletion changes SSE event order | Medium | Keep `modelPortalEvents` for now; the new gating still emits `download.progress`/`download.verifying`/`download.complete`/`download.error` in identical order. SSE schema unchanged for `/api/downloads/:id/progress`. |
| Frontend regression on Downloads tab during phased rollout | Medium | Phases 6–8 in plan land in one PR with the SSE-stream switch behind `VITE_DOWNLOAD_GROUPS=1` for one cycle, default-on after manual smoke test. |
| `waitForCompletion` leaks listeners on early abort | Medium | Implement once with a single `try/finally` that always removes the listener; covered by a deterministic test using injected timers (per the project's `bun:test` no-`useFakeTimers` workaround). |
| ikLlama updater visible in Downloads tab confuses users | Low | Render with a distinct icon (wrench) and group label "ik_llama.cpp update b6921" so it's clearly a maintenance op. |
| `gallery-dl` registering 50+ entries floods SSE | Low | Group abstraction means UI sees one collapsed row by default; raw entry events are fine. Coordinator-level throttle stays at 500 ms. |

---

## 7. Out of scope

- Replacing EasyDL with a different chunked transport.
- Persisting groups across server restart (today bundles are ephemeral; same trade-off).
- Resuming external (subprocess) downloads — yt-dlp/gallery-dl don't support our resume primitive.
- Adding a new download source (e.g. torrents).
- Frontend redesign of the Downloads tab beyond group nesting.
- Authenticated `download_file` tool calls — would require an LLM-visible auth-context surface and is its own design.
