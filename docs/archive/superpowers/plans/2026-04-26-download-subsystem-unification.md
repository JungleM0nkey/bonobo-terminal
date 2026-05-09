# Download Subsystem Unification — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse every download codepath (managed HTTP, HF model bundles, yt-dlp, gallery-dl, ik_llama updater, `download_file` LLM tool) into a single `DownloadCoordinator` with first-class group abstraction, live external-source progress, and one SSE stream feeding the Downloads tab.

**Spec:** `docs/superpowers/specs/2026-04-26-download-subsystem-unification-design.md`

**Tech stack:** Bun, Hono, TypeScript; EasyDL (chunked); `Bun.fetch` (streaming); yt-dlp + gallery-dl (subprocess); React 19 + Mantine 8 + Zustand; `@bonobo/ui` (federation viewer + types).

---

## File structure

### New files

| Path | Purpose |
|---|---|
| `server/src/services/downloadCoordinator/index.ts` | Public barrel, exports `downloadCoordinator` singleton |
| `server/src/services/downloadCoordinator/types.ts` | `DownloadEntry`, `DownloadGroup`, `DownloadStatus`, `DownloadSource`, `GroupKind`, `GroupPostProcessor` |
| `server/src/services/downloadCoordinator/coordinator.ts` | `DownloadCoordinator` class (managed + external + groups + waitFor) |
| `server/src/services/downloadCoordinator/transport/easydl.ts` | EasyDL transport (extracted from current DM) |
| `server/src/services/downloadCoordinator/transport/fetchStream.ts` | Bun-fetch streaming transport (replaces `llama/updater/download.ts`) |
| `server/src/services/downloadCoordinator/sources/external.ts` | `registerExternal` + report/mark helpers |
| `server/src/services/downloadCoordinator/groups.ts` | Group lifecycle, member completion gating, post-processors |
| `server/src/services/downloadCoordinator/persistence.ts` | `downloads.json` read/write with schema upgrade |
| `server/src/services/downloadCoordinator/progressThrottler.ts` | Shared throttle util (default 500 ms) |
| `server/src/services/downloadCoordinator/retryWithBackoff.ts` | Shared retry util |
| `server/src/services/downloadCoordinator/auth/authChain.ts` | `AuthProvider` interface + `resolveHeaders` |
| `server/src/services/downloadCoordinator/auth/hfAuthProvider.ts` | HF token provider |
| `server/src/services/downloadCoordinator/auth/githubAuthProvider.ts` | GitHub token provider |
| `server/src/services/downloadCoordinator/parsers/ytDlpProgress.ts` | Pure stdout-line → `{ downloaded, total, speed, eta, fileEvent }` |
| `server/src/services/downloadCoordinator/parsers/galleryDlProgress.ts` | Pure stdout-line → file events |
| `server/src/services/downloadCoordinator/orphanCleanup.ts` | Sweep `*.part`, `*.%part`, `*.0`/`*.1` from DOWNLOADS_DIR on startup |
| `server/src/__tests__/services/downloadCoordinator/coordinator.test.ts` | Coordinator unit tests |
| `server/src/__tests__/services/downloadCoordinator/groups.test.ts` | Group post-processor tests |
| `server/src/__tests__/services/downloadCoordinator/parsers/ytDlpProgress.test.ts` | yt-dlp parser fixtures |
| `server/src/__tests__/services/downloadCoordinator/parsers/galleryDlProgress.test.ts` | gallery-dl parser fixtures |
| `server/src/__tests__/services/downloadCoordinator/auth/authChain.test.ts` | Auth chain tests |
| `server/src/__tests__/services/downloadCoordinator/orphanCleanup.test.ts` | Cleanup tests |
| `server/src/__tests__/fixtures/yt-dlp-output.txt` | Recorded stdout from a real yt-dlp run |
| `server/src/__tests__/fixtures/gallery-dl-output.txt` | Recorded stdout from a real gallery-dl run |

### Modified files

| Path | Change |
|---|---|
| `server/src/services/downloadManager.ts` | Reduce to a 14-line shim re-exporting `downloadCoordinator` (matches `services/modelPortal.ts` pattern) |
| `server/src/services/modelPortal/download.ts` | Delete `Bundle`, `bundles` Map, `findBundleByDownloadId`; rewrite `startModelDownload` to create a group; delete `pauseBundle`/`resumeBundle`/`cancelBundle` (replaced by group methods); migrate `finalizeBundle` body into a post-processor builder |
| `server/src/services/llama/updater/download.ts` | Delete entire file (`downloadAsset` replaced by `fetch-stream` transport; `checkDiskSpace` + `chmodBinaries` move to `services/llama/updater/diskOps.ts`) |
| `server/src/services/llama/updater/ikLlamaUpdater.ts` | Replace `downloadAsset(...)` call with `coord.startManagedDownload({transport:"fetch-stream"})` + `coord.waitForCompletion(...)`; forward coord events to existing `downloading` EventEmitter API |
| `server/src/tools/download/downloadFile.ts` | Replace 90-line wait-for-complete block with `coord.waitForCompletion` |
| `server/src/tools/download/youtubeDispatch.ts` | Stream live progress via `coord.registerExternal` + `coord.reportExternalProgress` instead of `registerCompleted` after the fact |
| `server/src/tools/download/deviantartDispatch.ts` | Same pattern; create one group, register one external entry per saved file |
| `server/src/routes/downloads.ts` | Add `GET /api/downloads/stream` (global SSE); preserve `/api/downloads/:id/progress` |
| `server/src/routes/models.ts` | Delete the 75-line `bundlePartsCompleted` update handler (lines 50–123); rewrite remaining bundle ops to use group APIs |
| `server/src/services/modelPortal/index.ts` | Re-export updated download API |
| `src/services/downloadService.ts` | Add `streamGlobal()` for new SSE endpoint; map new `groupId`/`source` fields |
| `src/types/downloads.ts` | Re-export new `DownloadSource`, `DownloadGroupItem` from `@bonobo/ui` |
| `src/stores/downloadStore.ts` | Add `groups` Map, `upsertGroup`, `removeGroup` |
| `src/hooks/useDownloads.ts` | Switch to single global stream, fan out entry/group events |
| `src/components/downloads/DownloadsView.tsx` | Render groups as collapsible parents with nested members |
| `src/components/downloads/DownloadItem.tsx` | Show source icon (yt-dlp/gallery-dl/ikllama/easydl) |
| `~/bonobo-ui/src/components/downloads/types.ts` | Add `DownloadSource`, `DownloadGroupItem`, optional `groupId`/`source` on `DownloadItem` |
| `CLAUDE.md` | Update "Backend services" section, add `downloadCoordinator/` to import-via-barrel rule |

### Deleted files

| Path | Reason |
|---|---|
| `server/src/services/llama/updater/download.ts` | Replaced by coordinator transport |

(`Bundle`/`bundles` are deletions inside `modelPortal/download.ts`, not whole-file removals.)

---

## Sequencing

- **Phase A — utilities & coordinator skeleton (Tasks 1–4)**: ship the shared throttle/retry/auth utilities and a coordinator that wraps current `downloadManager` 1:1. No call-site changes. Bisectable, zero behaviour change.
- **Phase B — managed transports + waitFor (Tasks 5–7)**: lift EasyDL into a transport, add `fetch-stream`, add `waitForCompletion`. Migrate `download_file` and the downloads route. Still no behaviour change for users.
- **Phase C — Groups + Bundle retirement (Tasks 8–11)**: introduce `DownloadGroup` + post-processors, migrate HF model downloads, retire `Bundle`. The 75-line update handler in `routes/models.ts` deletes here.
- **Phase D — External sources & ikLlama (Tasks 12–16)**: stdout parsers + `registerExternal` integration in yt-dlp/gallery-dl/ikLlama. First user-visible behaviour change (live external progress).
- **Phase E — Frontend & SSE (Tasks 17–20)**: global `/api/downloads/stream`, group rendering, `@bonobo/ui` type bump, `useDownloads` rewrite.
- **Phase F — Cleanup & docs (Tasks 21–22)**: orphan-file GC pass, CLAUDE.md/roadmap updates.

Each task ends with its own commit so the branch stays bisectable.

---

## Phase A — Utilities & coordinator skeleton

### Task 1 — `progressThrottler` + `retryWithBackoff` (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/progressThrottler.ts`
- Create: `server/src/services/downloadCoordinator/retryWithBackoff.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/progressThrottler.test.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/retryWithBackoff.test.ts`

- [ ] **Step 1: Write failing tests.** Cover (a) `ProgressThrottler.shouldReport` returns true on first call, false within window, true after window — with injected `now` parameter to avoid `useFakeTimers`. (b) `retryWithBackoff` succeeds on attempt 1, retries on failure with exponential backoff, throws after `maxAttempts`, respects `signal`.
- [ ] **Step 2: Verify tests fail** (`bun test src/__tests__/services/downloadCoordinator/`).
- [ ] **Step 3: Implement.** ~25 LOC each. `ProgressThrottler` takes `intervalMs` constructor; exposes `shouldReport(now = Date.now()): boolean`. `retryWithBackoff(fn, { maxAttempts, initialDelayMs, backoffMultiplier, signal })`.
- [ ] **Step 4: Verify all pass.**
- [ ] **Step 5: Commit** — `feat(downloads): extract ProgressThrottler + retryWithBackoff utils`.

### Task 2 — Auth chain (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/auth/{authChain,hfAuthProvider,githubAuthProvider}.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/auth/authChain.test.ts`

- [ ] **Step 1: Write failing tests.** (a) HF provider returns `Authorization: Bearer <token>` for `huggingface.co` URLs when token is set. (b) HF provider returns null for `cdn-lfs.hf.co` (pre-signed). (c) HF provider returns null when token is missing. (d) GitHub provider matches `github.com` and `api.github.com`. (e) `resolveHeaders` merges providers and lets `override` win.
- [ ] **Step 2–4: TDD loop.**
- [ ] **Step 5: Commit** — `feat(downloads): add auth provider chain (HF + GitHub)`.

### Task 3 — Coordinator types + skeleton (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/types.ts`
- Create: `server/src/services/downloadCoordinator/persistence.ts`
- Create: `server/src/services/downloadCoordinator/coordinator.ts`
- Create: `server/src/services/downloadCoordinator/index.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/coordinator.test.ts`

- [ ] **Step 1: Write failing tests.** Mirror existing `downloadManager.test.ts` (if present) or write fresh: `listDownloads`, `getDownload`, `cancelDownload`, persistence round-trip with old-schema entry (no `source`, no `groupId`, no `startedAt` — must default).
- [ ] **Step 2–4: TDD loop.** `coordinator.ts` keeps a `Map<id, DownloadEntry>`; mounts `EventEmitter`; `persistence.ts` implements `loadPersistedEntries` (with schema upgrade) + `saveEntries`. **No transports yet** — `startManagedDownload` throws `not implemented`.
- [ ] **Step 5: Commit** — `feat(downloads): scaffold DownloadCoordinator + persistence`.

### Task 4 — `downloadManager.ts` shim

**Files:**
- Modify: `server/src/services/downloadManager.ts` (replace contents with re-exports)

- [ ] **Step 1.** Replace 422 LOC with a 14-line shim:

  ```typescript
  /**
   * Backward-compat re-export of downloadCoordinator.
   * Kept so existing `import { downloadManager } from "../downloadManager.js"`
   * sites continue to work while the migration lands phase-by-phase.
   * New code should import from "../downloadCoordinator/index.js".
   */
  export {
    downloadCoordinator as downloadManager,
  } from "./downloadCoordinator/index.js";
  export type {
    DownloadEntry,
    DownloadStatus,
    StartDownloadOptions,
  } from "./downloadCoordinator/types.js";
  ```

- [ ] **Step 2.** Run `bun test` in `server/` and `bun run typecheck` in `server/` and `src/`. Coordinator must implement enough of the legacy surface (`startDownload`, `pauseDownload`, `resumeDownload`, `cancelDownload`, `cancelAll`, `listDownloads`, `getDownload`, `registerCompleted`, `on`/`off`/`emit`, `destroy`) for callers to keep compiling.
- [ ] **Step 3.** Commit — `refactor(downloads): replace downloadManager.ts with coordinator shim`.

---

## Phase B — Managed transports + waitFor

### Task 5 — Extract EasyDL transport

**Files:**
- Create: `server/src/services/downloadCoordinator/transport/easydl.ts`
- Modify: `server/src/services/downloadCoordinator/coordinator.ts` (use the transport)

- [ ] **Step 1: Write failing tests** in `coordinator.test.ts`: starting a download via `startManagedDownload({ url, filename })` produces a `queued` entry, transitions through `downloading` → `complete` (mocked EasyDL via dependency injection — same pattern as the project's existing pattern of injecting timers).
- [ ] **Step 2–4: TDD loop.** Move EasyDL setup, event wiring, chunk cleanup, and size-limit guard from current `downloadManager.ts` into `transport/easydl.ts`. Transport exposes `start(entry, opts, callbacks): TransportHandle` where `TransportHandle = { cancel(): void }`. Coordinator owns the `Map<id, TransportHandle>`.
- [ ] **Step 5: Commit** — `refactor(downloads): extract EasyDL into coordinator transport`.

### Task 6 — Add `fetch-stream` transport (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/transport/fetchStream.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/transport/fetchStream.test.ts`
- Move: `services/llama/updater/download.ts` → `services/llama/updater/diskOps.ts` (only `checkDiskSpace` + `chmodBinaries` survive)

- [ ] **Step 1: Write failing tests.** Mock `fetch` to return a chunked body; assert progress callbacks fire on MiB boundaries (matching current `downloadAsset` granularity); assert `Content-Length` mismatch → throw + cleanup; assert `retryWithBackoff` integration.
- [ ] **Step 2–4: TDD loop.** Port `downloadAsset`'s body into `fetchStream.start(entry, opts, callbacks)`. Use `retryWithBackoff` from Task 1 for retry logic.
- [ ] **Step 5.** Move `checkDiskSpace`/`chmodBinaries` to `diskOps.ts`; delete `services/llama/updater/download.ts`.
- [ ] **Step 6: Commit** — `feat(downloads): add fetch-stream transport, retire llama/updater/download.ts`.

### Task 7 — `waitForCompletion` + migrate `download_file`

**Files:**
- Modify: `server/src/services/downloadCoordinator/coordinator.ts` (add `waitForCompletion`)
- Modify: `server/src/tools/download/downloadFile.ts` (use waitForCompletion)
- Modify: `server/src/__tests__/services/downloadCoordinator/coordinator.test.ts`
- Modify: `server/src/__tests__/tools/download/downloadFile.test.ts` (or create)

- [ ] **Step 1: Write failing tests.** `waitForCompletion` resolves on `complete`, rejects on `error`, rejects on `timeoutMs` elapsed (use injected `now`/timer constants), aborts on `signal.aborted`, removes listeners in `finally`.
- [ ] **Step 2–4: TDD loop.** Implementation ~30 LOC, single `try/finally` listener-cleanup pattern.
- [ ] **Step 5.** Refactor `downloadFile.ts` to the ~15-line form in spec §3.8. Remove the old polling `check()` closure, completion handler, and timeout setTimeout.
- [ ] **Step 6.** Verify token-stream output of `download_file` matches a captured fixture (snapshot test against pre-refactor stdout).
- [ ] **Step 7: Commit** — `refactor(downloads): use waitForCompletion in download_file tool`.

---

## Phase C — Groups + Bundle retirement

### Task 8 — Group abstraction (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/groups.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/groups.test.ts`
- Modify: `server/src/services/downloadCoordinator/coordinator.ts` (wire groups)
- Modify: `server/src/services/downloadCoordinator/types.ts` (add `DownloadGroup`)

- [ ] **Step 1: Write failing tests.**
  - `createGroup` returns a group with `status: "downloading"`, empty members.
  - `startManagedDownload({ groupId })` adds the entry to `group.memberIds`; emits `group:update`.
  - When all members reach `complete`, group transitions `downloading` → `verifying` → runs post-processor → `complete`; emits `group:complete`.
  - Post-processor throw → group `error`; emits `group:error`.
  - `cancelGroup` cancels all members + emits `group:error` with cancel reason.
  - `findGroupByMember(memberId)` returns the group; null otherwise.
- [ ] **Step 2–4: TDD loop.** Members and their post-processor fire **before** `group:complete` is emitted to subscribers. Coordinator owns `Map<groupId, DownloadGroup>` + `Map<groupId, GroupPostProcessor>`. Wire entry-`update` → group state machine in coordinator's existing emit pipeline.
- [ ] **Step 5: Commit** — `feat(downloads): add DownloadGroup with post-processor support`.

### Task 9 — Refactor `routes/models.ts` update handler to group events

**Files:**
- Modify: `server/src/routes/models.ts` (lines 50–123)
- Update tests in `server/src/__tests__/routes/models.test.ts` (or wherever bundle-completion is tested)

- [ ] **Step 1: Write failing tests.** Assert that `modelPortalEvents.emit("download.progress" | "download.verifying" | "download.complete" | "download.error")` fires in the same order and shape as before, when wired off `coord.on("group:update" | "group:complete" | "group:error")` instead of the old `bundlePartsCompleted` Set.
- [ ] **Step 2–4: TDD loop.** Delete the 75-line update handler. Replace with a smaller block that only relays group-level events (and per-member entry events for the existing `download.progress` granularity).
- [ ] **Step 5.** Verify HF-model-download integration test still passes.
- [ ] **Step 6: Commit** — `refactor(models): relay group events instead of part-counting`.

### Task 10 — Migrate HF model download to groups (TDD)

**Files:**
- Modify: `server/src/services/modelPortal/download.ts` (rewrite)
- Modify: `server/src/services/modelPortal/index.ts` (re-exports)
- Modify: `server/src/__tests__/services/modelPortal/download.test.ts`

- [ ] **Step 1: Write failing tests.** Add tests that:
  - `startModelDownload` returns a `bundleId` (group id), `downloadIds` (member ids), `mmprojPrompt`. Identical surface.
  - The created group's `meta` carries `repoId`, `commitSha`, `blobSha256`, `parts`, `mmprojFilename`, `splitParts`, `modelsRoot`.
  - Post-processor body verifies SHAs, moves files, parses GGUF, mints `HFPreset`, upserts `InstalledModel` — same byte-for-byte output as the old `finalizeBundle`.
- [ ] **Step 2–4: TDD loop.** Rewrite `startModelDownload` to:
  1. `coord.createGroup("hf-model", { ...meta })`.
  2. For each part: `coord.startManagedDownload({ url, filename, extraHeaders, groupId, meta: { partFilename, blobSha256 } })`.
  3. `coord.registerGroupPostProcessor(group.id, makeHfPostProcessor(group.id))` where `makeHfPostProcessor` returns a closure with the body of today's `finalizeBundle`.
  4. Return `{ bundleId: group.id, downloadIds, mmprojPrompt }`.
- [ ] **Step 5.** Delete `Bundle` interface, `bundles` Map, `getBundle`, `findBundleByDownloadId`, `pauseBundle`, `resumeBundle`, `cancelBundle`, `finalizeBundle`. Replace consumer call sites:
  - `getBundle(id)` → `coord.getGroup(id)`
  - `pauseBundle(id)` → `coord.pauseGroup(id)` (add to coord; fans out `pauseDownload` per member — small Task 8 follow-on)
  - `resumeBundle(id)` → `coord.resumeGroup(id)`
  - `cancelBundle(id)` → `coord.cancelGroup(id)`
- [ ] **Step 6.** Verify the existing single-file + 4-part-split + mmproj integration tests pass without modification. If not, fix the post-processor — don't loosen the test.
- [ ] **Step 7: Commit** — `refactor(models): retire Bundle, use coordinator groups`.

### Task 11 — Pause/resume group fan-out

**Files:**
- Modify: `server/src/services/downloadCoordinator/coordinator.ts`
- Modify: `server/src/__tests__/services/downloadCoordinator/groups.test.ts`

- [ ] **Step 1.** Add tests for `pauseGroup` / `resumeGroup`: a group's members all pause/resume in lockstep; group status reflects the paused-ness ("paused" if all paused; "downloading" if any active).
- [ ] **Step 2–3.** Implement; commit — `feat(downloads): pauseGroup / resumeGroup fan-out`.

---

## Phase D — External sources & ikLlama

### Task 12 — yt-dlp progress parser (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/parsers/ytDlpProgress.ts`
- Create: `server/src/__tests__/fixtures/yt-dlp-output.txt` (record from a real run)
- Create: `server/src/__tests__/services/downloadCoordinator/parsers/ytDlpProgress.test.ts`

- [ ] **Step 1: Record fixture.** Run a real download of a short Creative Commons video with `yt-dlp --newline -o "%(title)s.%(ext)s" <url> 2>&1 | head -200 > server/src/__tests__/fixtures/yt-dlp-output.txt`. Anonymize any `/home/<user>` paths.
- [ ] **Step 2: Write failing tests.** Parser is pure: `parseLine(line) → ProgressEvent | null`. Events:
  - `{ kind: "destination", path }` from `[download] Destination: <path>`
  - `{ kind: "progress", percent, totalBytes, speedBps, etaSeconds }` from `[download]  45.2% of 15.84MiB at  2.34MiB/s ETA 00:05`
  - `{ kind: "merge", path }` from `[Merger] Merging formats into "<path>"`
  - `{ kind: "complete" }` from `[download] 100% of …`
  - `{ kind: "alreadyDone", path }` from `<path> has already been downloaded`
  - Unknown lines → `null`.
- [ ] **Step 3–4: TDD loop.**
- [ ] **Step 5.** Run the parser against the fixture; assert all expected event kinds appear at least once.
- [ ] **Step 6: Commit** — `feat(downloads): add yt-dlp progress parser with fixture`.

### Task 13 — gallery-dl progress parser (TDD)

**Files:**
- Create: `server/src/services/downloadCoordinator/parsers/galleryDlProgress.ts`
- Create: `server/src/__tests__/fixtures/gallery-dl-output.txt`
- Create: `server/src/__tests__/services/downloadCoordinator/parsers/galleryDlProgress.test.ts`

- [ ] **Step 1: Record fixture** from `gallery-dl https://www.deviantart.com/<some-public-gallery> --range 1-3 -d /tmp/gd 2>&1`.
- [ ] **Step 2–4: TDD loop.** Parser events: `{ kind: "fileSaved", path }` from absolute-path lines; `{ kind: "info", message }` from `[<source>][info] …`; `null` otherwise.
- [ ] **Step 5: Commit** — `feat(downloads): add gallery-dl progress parser with fixture`.

### Task 14 — Migrate `youtubeDispatch` to live external progress

**Files:**
- Modify: `server/src/tools/download/youtubeDispatch.ts`
- Modify: `server/src/__tests__/tools/download/youtubeDispatch.test.ts` (or create)

- [ ] **Step 1: Write failing test.** Replay the fixture through the dispatcher (with `runAsUser` mocked to feed the fixture line-by-line via `onStdout`); assert:
  - One external entry registered as soon as `Destination:` line is seen.
  - `reportExternalProgress` called repeatedly with monotonically increasing `downloaded`.
  - On exit code 0, `markExternalComplete` called with the final `stat()` size.
  - For playlist URL, one group is created with one member per video; `markExternalComplete` per member.
- [ ] **Step 2–4: TDD loop.** Replace `registerCompleted` post-success with `registerExternal` pre-stream + `reportExternalProgress` per parser event + `markExternalComplete` on exit.
- [ ] **Step 5.** Manually verify in dev: open Downloads tab, start a download via the LLM tool → live progress visible.
- [ ] **Step 6: Commit** — `feat(downloads): live yt-dlp progress via coordinator`.

### Task 15 — Migrate `deviantartDispatch` to live external progress

**Files:**
- Modify: `server/src/tools/download/deviantartDispatch.ts`
- Modify: `server/src/__tests__/tools/download/deviantartDispatch.test.ts` (or create)

- [ ] **Step 1–4: TDD loop.** Same shape as Task 14. Create one group `"yt-dlp-playlist"` (rename to `"external-batch"` if user later wants more sources sharing it — see Phase F docs). Per `fileSaved` event: register an external entry under the group + `markExternalComplete`. Drop the before/after dir-diff snapshot logic.
- [ ] **Step 5: Commit** — `feat(downloads): live gallery-dl progress via coordinator`.

### Task 16 — Migrate `ikLlamaUpdater` to coordinator

**Files:**
- Modify: `server/src/services/llama/updater/ikLlamaUpdater.ts`
- Modify: `server/src/__tests__/services/llama/updater/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write failing tests.** (a) `_prepareBuild` calls `coord.startManagedDownload({ transport: "fetch-stream" })`. (b) The `IkLlamaUpdater extends EventEmitter` API still emits `downloading` events to legacy listeners; payload matches today's shape (`{ asset, size }` initial, `{ downloaded, total, percent }` thereafter). (c) Frontend `LlamaUpdatesPanel` continues working unchanged (snapshot test on the SSE relay if applicable).
- [ ] **Step 2–4: TDD loop.** Replace `downloadAsset(...)` call with:

  ```typescript
  const group = coord.createGroup("ikllama-update", {
    build: releaseInfo.build, commit: releaseInfo.commit, tag: releaseInfo.tag,
  });
  const entry = await coord.startManagedDownload({
    url: asset.url,
    destPath: zipPath,
    transport: "fetch-stream",
    expectedSize: asset.size,
    groupId: group.id,
    meta: { kind: "release-zip", asset: asset.name },
  });
  // Bridge coord events back to legacy EventEmitter API
  const onUpdate = (id: string, e: DownloadEntry) => {
    if (id !== entry.id) return;
    this.emit("downloading", { downloaded: e.downloaded, total: e.total, percent: e.percent });
  };
  coord.on("update", onUpdate);
  try {
    await coord.waitForCompletion(entry.id);
  } finally {
    coord.off("update", onUpdate);
  }
  ```

- [ ] **Step 5: Commit** — `refactor(llama): updater downloads via coordinator`.

---

## Phase E — Frontend & SSE

### Task 17 — Add `GET /api/downloads/stream` global SSE

**Files:**
- Modify: `server/src/routes/downloads.ts`
- Modify: `server/src/__tests__/routes/downloads.test.ts`

- [ ] **Step 1: Write failing tests.** `GET /api/downloads/stream` (with auth) emits `entry.update`/`entry.removed`/`group.update`/`group.complete`/`group.error` events. Initial replay sends current state for all entries + groups before live tail.
- [ ] **Step 2–4: TDD loop.** Reuse the `streamSSE` pattern from `/api/downloads/:id/progress`. Per-id endpoint stays untouched.
- [ ] **Step 5: Commit** — `feat(downloads): add global /api/downloads/stream SSE`.

### Task 18 — Bump `@bonobo/ui` types (separate repo PR)

**Files (in `~/bonobo-ui`):**
- Modify: `src/components/downloads/types.ts` — add `DownloadSource` enum, optional `groupId?: string | null`, optional `source?: DownloadSource`, new `DownloadGroupItem` type.
- Modify: `package.json` — bump version (next available patch/minor; check current pin in `src/package.json`).

- [ ] **Step 1.** In the `~/bonobo-ui` worktree, add additive types. Build (`bun run build`).
- [ ] **Step 2.** Commit + tag + push to Gitea (per project's standard release flow). Wait for Verdaccio publish via Gitea Actions.
- [ ] **Step 3.** In `bonobo-terminal`, bump pin in `src/package.json` and `bun install`.
- [ ] **Step 4.** Verify host `bun run typecheck` clean.
- [ ] **Step 5.** Commit `bonobo-terminal` side — `chore(ui): bump @bonobo/ui for download types`.

### Task 19 — Frontend store + hook + service

**Files:**
- Modify: `src/stores/downloadStore.ts`
- Modify: `src/services/downloadService.ts`
- Modify: `src/hooks/useDownloads.ts`
- Modify: `src/types/downloads.ts`

- [ ] **Step 1: Write failing tests.** Vitest tests for `downloadStore`: `upsertGroup`, `removeGroup`. Hook tests via `@testing-library/react` for `useDownloads` consuming a mocked global stream.
- [ ] **Step 2–4: TDD loop.**
  - `downloadService.streamGlobal(callbacks)`: returns `AbortController`; parses event-typed SSE.
  - `useDownloads`: replace per-id `connectSSE` with one call to `streamGlobal` on mount. Per-id stream stays available for `start()` callers that want a focused subscription.
  - Store gains `groups: Map<string, DownloadGroupItem>` and corresponding actions.
- [ ] **Step 5: Commit** — `feat(downloads): subscribe to global SSE stream + groups`.

### Task 20 — Render groups in DownloadsView

**Files:**
- Modify: `src/components/downloads/DownloadsView.tsx`
- Modify: `src/components/downloads/DownloadItem.tsx`
- Modify: `src/components/downloads/DownloadsView.module.css`

- [ ] **Step 1.** Render `DownloadsView`:
  - Top-level list = groups (sorted by `startedAt desc`) + standalone entries (`groupId === null`) interleaved.
  - Group renders as a collapsible row with kind label (`"HuggingFace · bartowski/Qwen3-9B-GGUF"`, `"yt-dlp playlist · 7 of 50"`, `"ik_llama.cpp update · b6921"`).
  - Members render nested with the existing `DownloadItem` UI, just smaller padding.
- [ ] **Step 2.** Add source-icon mapping to `DownloadItem`: `easydl` (cloud), `fetch-stream` (cloud), `yt-dlp` (video icon), `gallery-dl` (image icon), `ikllama-updater` (wrench).
- [ ] **Step 3.** Open Downloads tab in dev (`bun run dev:hot`); verify:
  - Standalone entries render flat as today.
  - HF model download collapses into one group row with parts nested.
  - yt-dlp playlist groups members.
  - ikLlama updater appears with wrench icon.
- [ ] **Step 4: Commit** — `feat(downloads): render groups in Downloads tab`.

---

## Phase F — Cleanup & docs

### Task 21 — Orphan-file GC pass

**Files:**
- Create: `server/src/services/downloadCoordinator/orphanCleanup.ts`
- Create: `server/src/__tests__/services/downloadCoordinator/orphanCleanup.test.ts`
- Modify: `server/src/services/downloadCoordinator/coordinator.ts` (call on init)

- [ ] **Step 1: Write failing tests.** In a tmp dir:
  - Create `~/Downloads/foo.mp4.part`, `~/Downloads/bar.0`, `~/Downloads/bar.1` with no matching coordinator entries.
  - `runOrphanCleanup({ root, knownPaths })` deletes them.
  - Files matching a known coordinator entry's `destPath` (still in `downloading` or `paused`) are NOT deleted.
  - Files newer than 5 minutes are NOT deleted (in-flight protection).
- [ ] **Step 2–4: TDD loop.**
- [ ] **Step 5.** Wire into `coordinator.ts` constructor: run cleanup once at startup (after `_loadFromDisk`).
- [ ] **Step 6: Commit** — `feat(downloads): GC orphaned .part / chunk files at startup`.

### Task 22 — Documentation

**Files:**
- Modify: `CLAUDE.md` (Backend services section, barrel rule, tool safety guardrails if relevant)
- Modify: `docs/roadmap.md` (mark Phase 10 complete; archive completed phases per repo convention)
- Create: `docs/downloads-coordinator.md` (operator-facing notes — not user docs)

- [ ] **Step 1.** Update `CLAUDE.md`:
  - Add to **Services** section: `downloadCoordinator/` description matching the `modelPortal/` style (barrel at `services/downloadCoordinator/index.ts`, deep imports tests-only).
  - Update the request-flow diagram if downloads were referenced.
  - In **Tool safety guardrails**: replace the `download_file` 2 GB note's allusion to `downloadManager` with `downloadCoordinator`.
- [ ] **Step 2.** Update `docs/roadmap.md` Phase 10 section: mark each task as completed, link to PR.
- [ ] **Step 3.** Create `docs/downloads-coordinator.md`: operator guide — directory layout, transport pick rules, group post-processor pattern, debugging tips (e.g. `log.level=debug downloads`).
- [ ] **Step 4: Commit** — `docs(downloads): record coordinator architecture and roadmap completion`.

---

## Validation gates per phase

| After phase | Run |
|---|---|
| A | `cd server && bun test src/__tests__/services/downloadCoordinator/`; `cd server && bun run typecheck`; `cd src && bun run typecheck` |
| B | Above + manual: hit `POST /api/downloads` with a known URL, observe SSE in `/components` viewer; LLM `download_file` test conversation |
| C | Above + HF model download (single GGUF, split GGUF, GGUF + mmproj) end-to-end; verify `installed_models` row + `HFPreset` written |
| D | Above + manual yt-dlp single video, yt-dlp playlist (3 items), gallery-dl 5-item gallery, ikLlama update (or fakeable equivalent) |
| E | Above + Playwright `e2e/models-browse.spec.ts` extension; manual Downloads tab smoke test (groups expand/collapse, source icons render) |
| F | Above + leave a `.part` file in `~/Downloads`, restart server, verify GC sweep |

Final gate before merge:
```bash
cd server && bun test                  # 132+ pass
cd shared && bun test                  # all pass
cd server && bun run typecheck         # clean
cd src && bun run typecheck            # clean
cd src && bun run lint:css             # warn baseline preserved
bun run test:e2e                       # Downloads + models-browse pass
```

---

## Estimated effort

| Phase | Effort | Risk |
|---|---|---|
| A | ~3 h | Low |
| B | ~5 h | Low |
| C | ~8 h | High (Bundle retirement + finalize semantics) |
| D | ~6 h | Medium-high (stdout parsing fragility) |
| E | ~5 h | Medium |
| F | ~2 h | Low |
| **Total** | **~29 h** | — |

Best landed across 3–4 PRs along phase boundaries:
- **PR 1**: Phase A + B (foundation, no behaviour change for users).
- **PR 2**: Phase C (Bundle retirement; HF model integration test is the gate).
- **PR 3**: Phase D + first half of E (live external progress, global SSE).
- **PR 4**: Rest of E + F (UI groups, GC, docs).

Phase C is the riskiest; isolate into its own worktree per `superpowers:using-git-worktrees`, gate merge on a manual end-to-end HF download.
