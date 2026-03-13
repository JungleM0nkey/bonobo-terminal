# ik_llama.cpp Binary Updater — Design Spec

## Goal

Add an automatic update system for the ik_llama.cpp binary (llama-server) that checks GitHub releases for prebuilt binaries, downloads and installs them with rollback support, and exposes the capability to both the UI and the LLM agent.

## Context

The application manages an ik_llama.cpp subprocess via `llamaManager.ts`. Currently the binary is built from source at `~/ik_llama.cpp/build/bin/llama-server`. Thireus/ik_llama.cpp publishes prebuilt Linux binaries daily as GitHub release assets with naming convention:

```
ik_llama-main-b{BUILD}-{COMMIT}-bin-ubuntu-cuda-{VER}-x64-{AVX}.zip
ik_llama-cudart-main-b{BUILD}-{COMMIT}-bin-ubuntu-cuda-{VER}-x64-{AVX}.zip  (bundles CUDA runtime)
ik_llama-main-b{BUILD}-{COMMIT}-bin-ubuntu-vulkan-x64-{AVX}.zip
ik_llama-main-b{BUILD}-{COMMIT}-bin-ubuntu-x64-{AVX}.zip                    (CPU-only)
```

AVX variants: `avx2`, `avx512`, `avx512_vnni`, `avx512_vnni_bf16`, `avx512_vnni_vbmi`, `avx512_vnni_vbmi_bf16`.

The `cudart` builds bundle the CUDA runtime (~2x larger, ~1.2 GB) but do not require a system CUDA installation. Non-cudart builds (~670 MB) require a compatible CUDA toolkit on the host. Asset sizes range from 39 MB (CPU-only) to 1.2 GB (cudart CUDA).

The existing `downloadManager` service handles HTTP downloads with SSE progress, pause/resume, and multi-connection support.

## Decisions

| Decision | Choice |
|---|---|
| Binary source | Prebuilt only; manual source builds remain outside the app |
| Trigger model | Auto-check on startup + `check_llama_updates` agent tool |
| Binary location | `~/.bonobo/binaries/ik_llama/` (configurable via `LLAMA_BINARIES_DIR`) |
| Download strategy | Custom `fetch`-based download in updater service (streaming to disk) with extraction step |
| Rollback depth | Keep 1 previous version (`LLAMA_BINARY` env var as emergency escape hatch) |
| Asset selection | Auto-detect GPU backend + CUDA version + AVX level with `LLAMA_BINARY_VARIANT` override |
| CUDA runtime | Prefer non-cudart builds (smaller); fall back to cudart if no system CUDA detected |
| Architecture | Standalone `ikLlamaUpdater` service, separate from `llamaManager` |

---

## 1. Directory Structure & Version Management

### Binary directory layout

```
~/.bonobo/binaries/ik_llama/
├── current -> b4300-abc1234/          # symlink to active version
├── b4257-a903409a/                    # previous version (rollback target)
│   └── llama-server
│   └── ...
├── b4300-abc1234/                     # current version
│   └── llama-server
│   └── ...
└── version.json                       # metadata
```

### version.json schema

```typescript
interface VersionInfo {
  build: number;        // e.g. 4300
  commit: string;       // e.g. "abc1234"
  tag: string;          // full GitHub release tag
  installedAt: string;  // ISO date
  asset: string;        // asset filename that was downloaded
}

interface VersionMetadata {
  current: VersionInfo | null;
  previous: VersionInfo | null;
  lastCheckAt: string | null;  // ISO date — persisted to avoid redundant GitHub API calls across restarts
}
```

### Binary path resolution in llamaManager

Priority chain (first match wins):

1. `LLAMA_BINARY` env var (explicit override — existing behavior, **prevents managed updates**)
2. `~/.bonobo/binaries/ik_llama/current/llama-server` (managed prebuilt)
3. `~/ik_llama.cpp/build/bin/llama-server` (source build fallback)

Existing setups keep working with zero config changes.

### llamaManager interface changes

Currently, `llamaManager` resolves the binary path once in its constructor. The updater needs to change this at runtime after a binary swap. Required additions to `llamaManager`:

```typescript
// New public method on LlamaManagerImpl
updateBinaryPath(newPath: string): void
// Updates this.config.binary. Called by the updater after symlink rotation.
// Only takes effect on next start/restart (does not affect a running process).

// New property
get draining(): boolean
// When true, chatOrchestrator rejects new /api/chat requests with 503 + Retry-After: 60.

setDraining(value: boolean): void
// Called by the updater before stopping the server for a binary swap.
```

**Constraint**: When `LLAMA_BINARY` env var is set, the updater detects this and refuses to operate, logging: `"Managed updates disabled: LLAMA_BINARY is set. Unset it to use managed binary updates."` This prevents conflicts between the explicit override and the managed symlink.

---

## 2. Updater Service (`ikLlamaUpdater.ts`)

### Responsibilities

- Query GitHub Releases API for latest version
- Compare against installed version from `version.json`
- Auto-detect system capabilities (CUDA version, AVX level)
- Orchestrate download, extract, install, cleanup
- Rollback to previous version on failure or user request

### Public interface

```typescript
interface BinaryVariant {
  backend: "cuda" | "vulkan" | "cpu";  // GPU backend
  cudaVersion?: string;                // e.g. "12.8" (only for cuda backend)
  cudart: boolean;                     // bundle CUDA runtime? (only for cuda backend)
  avx: string;                        // e.g. "avx512_vnni_vbmi_bf16"
}

class IkLlamaUpdater extends EventEmitter {
  // Version checking
  async checkForUpdates(): Promise<UpdateCheckResult>
  // { available: boolean, current: VersionInfo | null, latest: VersionInfo, asset: AssetInfo }

  // Installation — mutex-guarded (only one install/rollback at a time)
  async install(tag?: string): Promise<void>
  // 1. Acquire install lock (reject if already running)
  // 2. Check LLAMA_BINARY env — refuse if set
  // 3. Download ZIP via streaming fetch to binaries dir
  // 4. Verify downloaded bytes match Content-Length header
  // 5. Verify ZIP integrity (unzip -t)
  // 6. Drain active requests:
  //    a. Set llamaManager.draining = true (new /api/chat returns 503 + Retry-After: 60)
  //    b. Wait up to 60s for active chat streams to complete
  //    c. If streams don't drain in time, proceed anyway (user accepted the update)
  // 7. Stop llamaManager if running
  // 8. Extract to temp version dir, locate llama-server binary (up to 3 levels deep)
  // 9. chmod 755 on all extracted binaries
  // 10. Rotate versions (current -> previous, delete old previous)
  // 11. Rename temp dir to final, update symlink + version.json
  // 12. Update llamaManager binary path via updateBinaryPath()
  // 13. Restart llamaManager if it was running, clear draining flag
  // 14. On restart failure: auto-rollback to previous, restart, emit error

  // Rollback — mutex-guarded
  async rollback(): Promise<void>
  // Swap symlink back to previous, restart llamaManager

  // System detection
  detectVariant(): Promise<BinaryVariant>
  // 1. Check LLAMA_BINARY_VARIANT env override first
  // 2. GPU backend: nvidia-smi presence → cuda, vulkaninfo → vulkan, else cpu
  // 3. CUDA version: parse nvidia-smi output for driver-supported CUDA version
  // 4. cudart: check if nvcc exists on PATH; if not, prefer cudart builds
  // 5. AVX: parse /proc/cpuinfo flags in priority order:
  //    avx512_vnni_vbmi_bf16 > avx512_vnni_vbmi > avx512_vnni_bf16
  //    > avx512_vnni > avx512 > avx2
  //    Maps cpuinfo flags: avx512f, avx512_vnni, avx512_vbmi2, avx512_bf16 || avx_ne_convert (bf16)

  // Current state
  getVersionMetadata(): VersionMetadata | null
}
```

### Concurrency

An async mutex guards `install()` and `rollback()`. Concurrent calls return an error immediately ("Update already in progress"). This mirrors `llamaManager`'s `_opLock` pattern.

### Events (for SSE progress)

- `checking` — querying GitHub
- `update-available` — newer version found
- `downloading` — download in progress
- `extracting` — unzipping
- `installing` — swapping symlink
- `complete` — done
- `error` — failure at any stage

### Startup behavior

The update check runs as a fire-and-forget call during Hono server startup in `index.ts`. It:

1. **Never blocks** the server from accepting requests
2. **Respects the persistent cache**: reads `lastCheckAt` from `version.json`; skips the GitHub API call if the last check was less than 1 hour ago (even across process restarts)
3. **Times out after 10 seconds** and proceeds silently if GitHub is unreachable
4. If an update is available, stores the result in memory for the API/tool/toast to surface

Cache TTL is 1 hour (hardcoded constant, not configurable — this is not a user-facing setting).

---

## 3. API Routes

New route file `server/src/routes/llamaUpdate.ts`, mounted under `/api/llama/updates`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/llama/updates/check` | Check for updates (returns current vs latest) |
| `POST` | `/api/llama/updates/install` | Start install, returns `202 { operationId }` (optional `{ tag }` body) |
| `GET` | `/api/llama/updates/install/:operationId/progress` | SSE progress stream for an install operation |
| `POST` | `/api/llama/updates/rollback` | Roll back to previous version |
| `GET` | `/api/llama/updates/status` | Current version metadata from version.json |

This follows the existing download pattern: `POST` initiates, returns an ID; `GET` provides SSE progress. The frontend can reconnect to the progress stream if the page reloads mid-update.

The updater uses its own streaming `fetch` download rather than `downloadManager`, since it needs to write to the binaries directory (not `~/Downloads`) and control the destination path.

---

## 4. Agent Tool

### Tool definition

```typescript
{
  name: "check_llama_updates",
  description: "Check if a newer ik_llama.cpp binary is available and report current vs latest version.",
  parameters: {
    type: "object",
    properties: {},
  },
  riskTier: "read",
}
```

### Keyword triggers

```
/\b(update llama|latest version|ik_llama update|binary update|upgrade llama|llama version|update ik_llama|new llama build)\b/i
```

### Tool output format

```
Current: build 4257 (a903409a), installed 2026-03-11
Latest:  build 4300 (abc1234), released 2026-03-13

Update available. The user can update from Settings or ask you to trigger it.
```

The tool is read-only — it checks but does not install.

---

## 5. Frontend Toast

On initial page load or WebSocket reconnect, the frontend calls `GET /api/llama/updates/check`. If an update is available, show a Mantine notification/toast:

- Message: "ik_llama.cpp build 4300 available (current: 4257)"
- Action button: "Update" — navigates to settings or triggers install

---

## 6. Error Handling & Safety

### Pre-install safety

- Verify `unzip` binary is available before attempting install
- Check disk space: require `assetSizeBytes * 2.5` free (download + extraction + margin). For the largest cudart variant (~1.2 GB) this means ~3 GB free.

### Download integrity

- Verify downloaded file size matches the `Content-Length` header from the HTTP response
- Run `unzip -t` on the downloaded ZIP to verify archive integrity before extracting
- On integrity failure: delete the downloaded file, emit error, do not proceed with extraction

### Atomic install

- Extract to temp directory (`b4300-abc1234.tmp/`)
- Locate `llama-server` binary within extracted tree (search up to 3 levels deep; error if not found)
- Set executable permissions (`chmod 755`) on `llama-server` and other binaries (ZIP files may not preserve Unix permission bits)
- Verify binary is a valid ELF executable (`file llama-server`) and has execute permission
- Rename temp dir to final name, update symlink
- On failure: clean up temp dir, current version untouched

### llamaManager coordination

- Stop llama-server before binary swap
- Restart after swap if it was running
- If restart fails with new binary: auto-rollback to previous, restart, emit error

### Rollback state machine

When a binary fails, the system tries increasingly desperate fallbacks:

```
managed-current → managed-previous → source-build-fallback → error-no-binary
```

1. **managed-current**: Normal state — symlink points to latest installed version
2. **managed-previous**: Auto-rollback swaps symlink to previous version, restarts
3. **source-build-fallback**: If previous also fails, check `~/ik_llama.cpp/build/bin/llama-server`. If it exists and is executable, update binary path to it, restart. Log warning.
4. **error-no-binary**: All options exhausted. Emit error, set llamaManager status to "error". User must intervene (set `LLAMA_BINARY` or rebuild from source).

Rollback with no previous version available: return error immediately.
Same stop, swap symlink, restart pattern for all transitions.

### GitHub API rate limiting

- Unauthenticated: 60 requests/hour (sufficient for normal use)
- Authenticated via `GITHUB_TOKEN`: 5,000 requests/hour
- Cache check result for 1 hour (persisted to `version.json` to survive restarts)
- Rate-limited (403): log warning, skip silently

### Network failure

- Download: retry up to 3x with exponential backoff (1s, 2s, 4s)
- GitHub API unreachable: skip on startup, return error on manual check

---

## 7. Testing

### Unit tests (`ikLlamaUpdater.test.ts`)

**`detectVariant()`** — mock `Bun.spawn` for nvidia-smi and mock file read for `/proc/cpuinfo`:
- Fixture: nvidia-smi output from driver 535.x, 550.x, 560.x (different CUDA version strings)
- Fixture: `/proc/cpuinfo` from Zen 4 (avx512_vnni, avx512_vbmi2, avx512_bf16) and Alder Lake (avx2 only)
- Test: nvidia-smi present → backend="cuda", correct CUDA version parsed
- Test: nvidia-smi absent, vulkaninfo present → backend="vulkan"
- Test: neither present → backend="cpu"
- Test: nvcc on PATH → cudart=false; nvcc absent → cudart=true
- Test: AVX priority chain produces correct variant for each CPU fixture
- Test: `LLAMA_BINARY_VARIANT` env override bypasses all detection, returns exact match

**`parseRelease()`** — sample GitHub API JSON fixture:
- Test: extract build number, commit hash, tag from release metadata
- Test: parse asset list, match correct asset for a given BinaryVariant
- Test: handle release with no matching asset (error)

**`matchAsset()`** — given variant + asset list:
- Test: exact match for each of the 4 asset patterns (cuda, cudart, vulkan, cpu)
- Test: CUDA version mismatch falls back to closest available version
- Test: no matching AVX variant returns error

**`version.json`** — metadata persistence:
- Test: write current, verify file contents
- Test: rotation: current becomes previous, old previous deleted
- Test: `lastCheckAt` persisted and respected on read

**Rollback** — symlink operations:
- Test: swap symlink from current to previous, verify version.json updated
- Test: rollback with no previous version returns error

### Integration tests (mock binary)

Full install-rollback cycle using a mock `llama-server` script (no GPU required):

1. Create a test fixture ZIP containing a mock `llama-server` bash script (`#!/bin/bash; echo "ok"; exit 0`)
2. Run the full install flow against this fixture ZIP
3. Verify: symlink created, version.json updated, binary is executable
4. Create a second fixture ZIP with a failing mock (`#!/bin/bash; exit 1`)
5. Run install with failing mock → verify auto-rollback restores previous symlink
6. Verify: version.json reverted, previous version active
7. Test `LLAMA_BINARY` env set → updater refuses to operate

### Tool and route tests

- Tool registration and keyword matching in toolRouter
- Route response shapes: 202 with operationId for install, JSON for check/status/rollback
- Error cases: no previous version for rollback, missing unzip, LLAMA_BINARY blocking

---

## 8. File Changes

### New files

- `server/src/services/ikLlamaUpdater.ts` — update lifecycle service
- `server/src/services/ikLlamaUpdater.test.ts` — unit tests
- `server/src/routes/llamaUpdate.ts` — REST endpoints
- `server/src/tools/checkLlamaUpdates.ts` — agent tool

### Modified files

- `server/src/services/llamaManager.ts` — binary path resolution (symlink-aware fallback), `updateBinaryPath()`, `draining` flag
- `server/src/config/toolDefinitions.ts` — add tool definition
- `server/src/services/toolRouter.ts` — add keyword trigger
- `server/src/tools/index.ts` — import new tool
- `server/src/index.ts` — mount update routes
- `server/.env.example` — add `LLAMA_BINARIES_DIR`, `LLAMA_BINARY_VARIANT`
- Frontend toast: notification on update available

---

## 9. Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `LLAMA_BINARIES_DIR` | `~/.bonobo/binaries/ik_llama` | Managed binary directory |
| `LLAMA_BINARY_VARIANT` | auto-detect | Override asset variant — see format below |
| `LLAMA_BINARY` | (unset) | Explicit binary path override (skips managed binaries entirely) |
| `GITHUB_TOKEN` | (unset) | GitHub API token for higher rate limits (5,000/hr vs 60/hr) |

### `LLAMA_BINARY_VARIANT` format

The value matches the asset filename segments between `bin-ubuntu-` and `.zip`. Examples:

| Value | Matches asset |
|---|---|
| `cuda-12.8-x64-avx512_vnni_vbmi_bf16` | `ik_llama-main-...-bin-ubuntu-cuda-12.8-x64-avx512_vnni_vbmi_bf16.zip` |
| `cudart-cuda-12.8-x64-avx512` | `ik_llama-cudart-main-...-bin-ubuntu-cuda-12.8-x64-avx512.zip` |
| `vulkan-x64-avx2` | `ik_llama-main-...-bin-ubuntu-vulkan-x64-avx2.zip` |
| `x64-avx512_vnni` | `ik_llama-main-...-bin-ubuntu-x64-avx512_vnni.zip` (CPU-only) |

When set, this bypasses all auto-detection logic (`nvidia-smi`, `/proc/cpuinfo`) and directly selects the matching asset from the release.
