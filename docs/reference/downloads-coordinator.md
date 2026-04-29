# Download Coordinator (Phase 10)

Operator + maintainer guide for the unified download subsystem that landed
in Phase 10. Replaces the two pre-existing per-source download stacks
(custom HF `Bundle` + ad-hoc `registerCompleted` calls from yt-dlp /
gallery-dl / ik_llama updater) with one coordinator + transports + groups
abstraction.

## TL;DR

```
DownloadCoordinator
  ├── managed entries  ─┬─ EasyDL transport (chunked HTTP, default)
  │                     └─ fetch-stream transport (single stream)
  ├── external entries ── any subprocess (yt-dlp, gallery-dl, ...)
  └── groups           ── many entries + a post-processor closure
```

- One canonical source of `.part` / chunk files: `~/Downloads`
  (`process.env.DOWNLOAD_DIR` overrides).
- One SSE feed for the entire UI: `GET /api/downloads/stream`.
- Groups carry meta + a post-processor that runs after every member
  reaches `complete`. HF model installs use this to verify SHA, move
  files into `MODELS_DIR`, parse GGUF headers, mint presets, and write
  `installed_models` rows.

## Module layout

```
server/src/services/downloadCoordinator/
  ├── coordinator.ts        — DownloadCoordinator class (singleton)
  ├── types.ts              — DownloadEntry, DownloadGroup, GroupKind, ...
  ├── persistence.ts        — JSON file-backed entry persistence
  ├── progressThrottler.ts  — 500ms debounce for progress emits
  ├── orphanCleanup.ts      — startup GC for *.part / chunk artifacts
  ├── auth/authChain.ts     — provider chain (HF + GitHub) for headers
  ├── transport/
  │     ├── types.ts        — TransportProgress / Callbacks / Handle
  │     ├── easydl.ts       — chunked transport (default)
  │     └── fetchStream.ts  — single-stream transport (Bun fetch)
  ├── groups.ts             — pure helpers (evaluateMembersForCompletion)
  └── parsers/
        ├── ytDlpProgress.ts     — Task 12 line parser
        └── galleryDlProgress.ts — Task 13 line parser
```

The legacy `services/downloadManager.ts` is a 14-line re-export shim that
preserves the old `import { downloadManager } from "../downloadManager.js"`
import path. New code should import from `services/downloadCoordinator/`
directly.

## Transports

| Transport      | Picked when                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `easydl`       | Default. `startManagedDownload({ source: "easydl" })` or omitted source. Native multi-chunk parallel download with auto-resume.   |
| `fetch-stream` | Caller passes `source: "fetch-stream"`. Single-stream fetch — simpler, lighter, no resume. Used for small artifacts (release zips). |

External downloads (`yt-dlp`, `gallery-dl`, `ikllama-updater`) bypass the
transport selection entirely; the dispatcher runs the subprocess and
calls `coord.registerExternal` + `reportExternalProgress` /
`markExternalComplete` to drive entry state.

### Auth + headers

The auth chain (`auth/authChain.ts`) resolves `Authorization` and other
HTTP headers per-URL via a provider chain. Today: `HFAuthProvider`
attaches `Bearer <hf-token>` to `huggingface.co` URLs (skipping
`cdn-lfs.hf.co` since those are pre-signed) and `GitHubAuthProvider`
attaches `Bearer <gh-token>` to `api.github.com`. New providers register
once at module load.

## Groups

A `DownloadGroup` is a logical bundle of one or more entries plus an
optional `GroupPostProcessor`. Used today for:

- **HF model installs** (`kind: "hf-model"`): one member per file (split
  GGUF + mmproj). Post-processor does SHA verify, file move, GGUF parse,
  preset register, install row.
- **Gallery-dl batch runs** (`kind: "yt-dlp-playlist"`): one member per
  saved file. No post-processor — the group transitions straight to
  `"complete"` once every member is `complete`.
- **ik_llama updates** (`kind: "ikllama-update"`): a single-member group
  whose post-processor (none today) could be wired to extract the zip;
  for now the existing updater code drives extraction itself.

### State machine

```
downloading → verifying → complete       (post-processor success)
            \           ↘
              → error            (member fails / cancel / processor throw)
```

Events emitted:

- `group:update` — every state transition (e.g. `downloading → verifying`)
  AND every member-add. Filter on `group.status === "verifying"` if you
  only care about the verifying transition.
- `group:complete` — one-shot, fired after a successful post-processor.
- `group:error` — one-shot, fired on any path to error.

### Writing a post-processor

```ts
import type { GroupPostProcessor } from "./types.js";

const myProcessor: GroupPostProcessor = async (group, members) => {
  // group.meta is whatever you passed to createGroup({ meta: ... })
  // members is a snapshot of every entry in the group, all status=complete.
  // Throw to fail the group; the coordinator emits group:error and the
  // route-layer relay translates it to download.error.
  await doVerifyAndInstall(group, members);
};

const group = coord.createGroup({
  kind: "hf-model",
  meta: { repoId, primaryFilename, ... },
  postProcessor: myProcessor,  // or register later via registerGroupPostProcessor
});
```

The post-processor runs AFTER `group:update(verifying)` is emitted but
BEFORE `group:complete`. Subscribers see, in order: every per-member
`update(complete)`, then `group:update(verifying)`, then (after the
processor returns) `group:complete`.

## SSE: `GET /api/downloads/stream`

Single global feed used by the frontend Downloads tab. Initial snapshot
followed by typed events:

```
event: snapshot
data: {"entries":[...], "groups":[...]}

event: entry.update
data: {"id":"...","entry":{...}}

event: entry.removed
data: {"id":"..."}

event: group.update
data: {"id":"...","group":{...}}

event: group.complete
data: {"id":"...","group":{...}}

event: group.error
data: {"id":"...","group":{...}}
```

Per-entry SSE (`/api/downloads/:id/progress`) and per-group SSE
(`/api/models/download/:bundleId/progress`) stay supported for backward
compatibility. New consumers should prefer the global stream.

## Persistence

- **Entries**: persisted as JSON to `~/.local/share/bonobo-terminal/`
  (`USER_DATA_DIR/downloads.json`). Reloaded on startup; non-terminal
  entries flip to `error` ("Server restarted") since their transport is
  gone.
- **Groups**: in-memory ONLY. Lost on restart. The HF post-processor
  closure is also lost; an in-flight group at restart looks like a set of
  errored entries with no group.

This is acceptable today because:
1. HF downloads are typically minutes, not hours.
2. The frontend treats unknown groupId as "failed" and offers retry.
3. Adding group persistence would require persisting closures, which
   means a different shape of post-processor (e.g. registering by `kind`
   only and reconstructing meta from disk) — a non-trivial scope creep.

## Orphan-file GC

`runOrphanCleanup` runs once at coordinator construction. It deletes
`*.part` and EasyDL chunk files (`foo.bin.0`, `foo.bin.1`, …) in the
download dir IFF:

1. The owning basename (`foo.bin`) is not in any live entry's `destPath`.
2. The file's `mtime` is older than 5 minutes (in-flight protection).

Tests can pass `skipOrphanCleanup: true` in `CoordinatorOptions` to
disable it; production callers leave it unset.

## Debugging

- **Set log level**: `LOG_LEVEL=debug bun run dev:server` reveals
  per-progress emits, persistence saves, and orphan-cleanup decisions.
- **List active state**: `curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/downloads | jq` for entries; same with
  `/api/system` (groups currently surface only via `/api/downloads/stream`'s
  snapshot — Task 18+ frontend will read groups via the dedicated
  `coord.listGroups()` consumer hook).
- **Orphan file leaked despite cleanup**: confirm the file is in
  `process.env.DOWNLOAD_DIR ?? ~/Downloads`, has a `.part` or `.<digit>`
  suffix, and is at least 5 minutes old. Files in subdirectories are
  ignored (the cleanup is one-level deep).
- **Stuck `verifying` group**: a post-processor `await` that never
  resolves. Check stderr for the processor's source-of-truth — the
  coordinator does not time out post-processors.
- **Spurious `group:error` after `group:complete`**: shouldn't happen
  with the Task 8 fix-up (cancelGroup short-circuits on terminal status,
  `_evaluateGroup` re-checks status post-await). If it does, file with
  the SSE stream tail.

## Migration notes

The pre-Phase-10 `Bundle` abstraction in `modelPortal/download.ts` is
gone. Old code:

```ts
// PRE-PHASE-10
import { startModelDownload, getBundle, finalizeBundle, cancelBundle, ... }
  from "../services/modelPortal.js";

const { bundleId } = await startModelDownload({ repoId, filename });
const bundle = getBundle(bundleId);  // returns Bundle
await cancelBundle(bundleId);        // returns boolean
```

Maps to:

```ts
// POST-PHASE-10
import { startModelDownload } from "../services/modelPortal.js";
import { downloadManager as coord } from "../services/downloadManager.js";

const { bundleId } = await startModelDownload({ repoId, filename });
const group = coord.getGroup(bundleId);  // returns DownloadGroup
await coord.cancelGroup(bundleId);       // returns boolean
coord.pauseGroup(bundleId);              // new
coord.resumeGroup(bundleId);             // new
```

The `bundleId` returned from `startModelDownload` IS the `groupId` —
they're the same id from two perspectives. Frontend SSE keys still use
`bundleId` for backwards compatibility; `groupId` and `bundleId` are
interchangeable in the new code.

## Adding a new external source

Pattern shown by `tools/download/youtubeDispatch.ts` (Task 14) and
`deviantartDispatch.ts` (Task 15):

```ts
// 1. Build a parser in services/downloadCoordinator/parsers/<source>.ts
//    that turns subprocess stdout into a discriminated event union.

// 2. In the dispatcher, register the entry as soon as you know its
//    destination, then drive progress/complete via coord methods.

const externalId = coord.registerExternal({
  url, filename, destPath,
  source: "<your-source>",       // add to DownloadSource union in types.ts
  groupId: group?.id,            // optional
}).id;

// per progress event:
coord.reportExternalProgress(externalId, { downloaded, total, speed, percent });

// on success:
coord.markExternalComplete(externalId, { totalBytes });

// on failure:
coord.markExternalError(externalId, errorMessage);
```

The coordinator handles SSE relay, persistence, group fan-out, and
listener cleanup automatically.

## Test strategy

| Layer                   | Test file                                                  |
| ----------------------- | ---------------------------------------------------------- |
| Coordinator API surface | `__tests__/services/downloadCoordinator/coordinator.test.ts` |
| Managed downloads       | `managedDownload.test.ts`                                  |
| Groups                  | `groups.test.ts`                                           |
| External entries        | `external.test.ts`                                         |
| `waitForCompletion`     | `waitForCompletion.test.ts`                                |
| Transports              | `transport/easydl.test.ts`, `transport/fetchStream.test.ts` |
| Parsers                 | `parsers/ytDlpProgress.test.ts`, `parsers/galleryDlProgress.test.ts` |
| Orphan cleanup          | `orphanCleanup.test.ts`                                    |
| Route relay             | `__tests__/routes/groupEventRelay.test.ts`                 |

Dispatcher tests (`youtubeDispatch`, `deviantartDispatch`) are NOT
covered by unit tests — they require a `runAsUser` mock that can drive
line-by-line stdout, which the project doesn't have today. Manual smoke
testing via the LLM tool is the current gate. A future task could add a
`runAsUser` test fixture to close this gap.

## See also

- `docs/superpowers/specs/2026-04-26-download-subsystem-unification-design.md` — design rationale.
- `docs/superpowers/plans/2026-04-26-download-subsystem-unification.md` — task breakdown (22 tasks).
- `CLAUDE.md` § "Tool safety guardrails" — `download_file` 2 GB limit, `download_media` site dispatch table.
