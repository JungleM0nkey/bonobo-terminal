# HF Model Portal v2 — Session Status

**Date:** 2026-04-22
**Branch:** `feat/hf-model-portal-v2`
**Commits added this session:** 25 (from `main..HEAD`)
**Plan:** [`2026-04-22-hf-model-portal-v2.md`](./2026-04-22-hf-model-portal-v2.md)
**Spec:** [`../specs/2026-04-22-hf-model-portal-v2-design.md`](../specs/2026-04-22-hf-model-portal-v2-design.md)

---

## What was done

All 30 tasks in the plan were executed end-to-end via subagent-driven development (implementer + spec reviewer + code-quality reviewer per task; tighter combined reviews from Task 12 onward). Every backend change shipped with passing tests; every frontend change shipped with a clean typecheck.

### Backend (`server/src/`)

| Area | Artifacts |
|---|---|
| Shared types | `types/modelPortal.ts` — `HFPreset` (with new optional `mmproj` / `vision` fields), `GGUFMetadata`, `InstalledModel`, `HFSearchResult`, `UpdateStatus`, `DownloadProgress`, `TokenHint` union (`"needs-token" \| "gated" \| "ratelimit"`) |
| Storage | `services/stores/modelPortalStore.ts` — SQLite-backed `installed_models` table with composite `(repo_id, filename)` PK, `upsert`/`list`/`get`/`delete`/`touchLastChecked`, preserves `installed_at` and `preset_id` on conflict, 6 passing tests |
| Portal service | `services/modelPortal.ts` (~1000 LOC) — pure helpers (`quantFromFilename`, `detectSplitParts`, `detectMmprojSibling`, `vramFitClassifier`), `parseGgufLocal` / `inspectGgufRemote` via `@huggingface/gguf`, HF Hub client (`searchModels` with LRU cache + `getRepoInfo` + `getRepoTree` with Link-header pagination + `resolveFile` + `validateToken` + `HFAuthError`), download coordinator (`startModelDownload` with mid-loop rollback, `finalizeBundle` with streaming SHA256 + EXDEV-safe move + preset auto-create + SQLite insert + bundle eviction), update checker (`computeUpdate` + `checkForUpdates` with 1h per-repo debounce + single-flight guard + skip untracked rows), inventory ops (`listInstalled`, `deleteInstalled` with 404/409, `scanModelsDir`), eventing via `modelPortalEvents` |
| Routes | `routes/models.ts` — 17 endpoints under `/api/models/*`: search/repo/tree/inspect, download lifecycle with SSE progress, installed CRUD, scan, updates, HF token management; centralized `handleHFAuthError` setting `X-Portal-Needs-Token` header; downloadManager-event subscription that relays progress and triggers `finalizeBundle` when all parts complete |
| Deprecations | `routes/huggingface.ts` + `routes/hfPresets.ts` rewritten as 308/410 redirect shims |
| Plumbing | `downloadManager.startDownload` accepts `extraHeaders` (for HF auth); `MODELS_DIR` constant in `config/paths.ts`; `HF_TOKEN` in `ALLOWED_API_KEY_ENVS`; `@huggingface/gguf@^0.4.2` dep |
| Migration | First-boot seed migration in `index.ts` — scans `~/models/*.gguf` against existing presets once (guarded by `~/.bonobo-terminal/.models-seeded` flag) |

### Frontend (`src/`)

| Area | Artifacts |
|---|---|
| Types | `types/modelPortal.ts` — manual mirror of backend types |
| API client | `services/modelPortalApi.ts` — 14 fetch wrappers returning `{ data, tokenHint }`, SSE consumer (`apiStreamProgress`) matching `downloadService.ts`'s pattern |
| State | `stores/modelsStore.ts` — Zustand store with search, installed, updates, active downloads (Map), token-prompt state; module-scoped AbortController registry for SSE streams |
| Hooks | `views/models/hooks/useModelSearch.ts` (250ms debounced), `useModelDownloads.ts` (mount-time load + opportunistic update check) |
| Components | `views/models/components/` — `ModelResultCard` (tri-state badge + Collapse + facet-aware), `QuantPickerRow` (VRAM traffic-light), `HFTokenPrompt` (Modal + Alert + PasswordInput) |
| Tabs | `views/models/` — `BrowseTab` (search + sidebar + result grid), `InstalledTab` (list with delete Modal), `UpdatesTab` (sha-diff rows with disabled "Update" button) |
| Page + nav | `views/models/ModelsPage.tsx` — container + Tabs + HFTokenPrompt; registered as a `PanelTabs.Panel` in `components/layout/RightPanel.tsx` (the app uses `PanelTabs`, **not** React Router — plan adapted) with `IconCpu` and "Models" label; visibility toggle added to `GeneralSettingsTab` |
| Deletions | `components/settings/HuggingFaceModels.tsx` + `HFModelCard.tsx` + `HFModelDetail.tsx` + `HFCreatePresetModal.tsx` + their CSS modules + `services/huggingfaceApi.ts`; importers in `ModelPanel.tsx` and `SettingsDrawer.tsx` updated to navigate to the new panel tab |

### Commit history on the branch

```
ac561e6  refactor(models): remove v1 HuggingFace settings-drawer components
5cda014  feat(models): first-boot seed migration adopts existing GGUFs
06c01a5  feat(models): ModelsPage + tabs (Browse/Installed/Updates) + nav entry
c41a737  feat(models): ModelResultCard + QuantPickerRow + HFTokenPrompt composition components
c9e2609  feat(models): frontend foundation — types, API client, store, hooks
6dd6b8f  fix(models): emit download.error on net failure; 404 on unknown bundle/row; NaN guard
db146d3  feat(models): mount /api/models/* routes + SSE progress + 308 shims for v1 paths
2c5d122  fix(models): skip untracked rows, split update events, single-flight checkForUpdates
0a485c5  feat(models): update checker + inventory ops (computeUpdate, checkForUpdates, ...)
5d45730  fix(models): EXDEV fallback on move; cleanup sync cancel; enrich error event
609c4d7  feat(models): finalize pipeline — SHA verify, move, preset upsert, SQLite insert
218c179  fix(models): roll back enqueued downloads if coordinator fails mid-loop
e9a7005  feat(models): download coordinator — HEAD pin + split/mmproj detection
7b426cd  feat(downloads): pass extraHeaders through to EasyDL (for HF auth)
6c076b9  fix(models): bound search cache, fix tree pagination, split token hint
436e711  feat(models): add HF Hub API client (search, repo-info, tree, resolve, whoami)
6994f5b  style(models): hoist modelPortal imports to top of file
527cf54  feat(models): add GGUF header parser (local + remote)
8865cd6  feat(models): add pure helpers (quant/split/mmproj/vram)
d0f948f  fix(models): preserve preset_id on upsert; document+test touchLastChecked
38214e6  feat(models): add installed_models SQLite store
f42ecd0  refactor(models): consolidate HFPreset into shared types module
492c07a  chore(deps): add @huggingface/gguf for metadata parsing
8d553c0  feat(models): add MODELS_DIR path constant
d8de5f6  feat(models): allow HF_TOKEN in saved API keys
```

### Notable deviations from the plan (all documented in commits)

| Plan assumption | Reality | Resolution |
|---|---|---|
| `HFPreset` canonical shape with `name`, `provider`, `tags`, `createdAt`, `vision`, `mmproj` | Current on-disk shape uses `label`, `description`, `flashAttention`, `jinja`, `noContextShift` + many optional tuning knobs | Kept existing shape, added two optional fields (`mmproj?`, `vision?`). Migration to the canonical shape is a **deferred** follow-up; both shapes documented at the top of `types/modelPortal.ts` |
| `@huggingface/gguf` accepts `ArrayBuffer` + `{ credentials }` | Library needs file paths + `{ allowLocalFile: true }` and auth via `additionalFetchHeaders` | Adapted; local-file path passed through directly, auth via `additionalFetchHeaders` |
| `downloadManager.startDownload` returns `Promise<string>`; `cancelDownload/pause/resume` are async | `startDownload` returns `Promise<DownloadEntry { id, destPath, ... }`; lifecycle methods are sync (`boolean` returns) | Adapted; uses `entry.id` for bundle tracking, no awaited sync calls |
| Plan's `getActivePresetId` lives in `llamaManager.ts` | Actual export is in `config/presetOverrides.ts` | Import re-routed |
| HF tree pagination uses `oid` as cursor | HF uses RFC 5988 `Link: <...>; rel="next"` headers | Replaced with `parseLinkNext` helper |
| Plan quant regex `(?:_[A-Z0-9]+)?` | Truncates `Q4_K_M` → `Q4_K` | Changed `?` to `*` (TDD caught it) |
| `rename()` moves file from Downloads → MODELS_DIR | Throws `EXDEV` across filesystem boundaries | Added `copyFile + unlink` fallback on `EXDEV` |
| TokenHint is `"gated" \| "ratelimit"` | 401 vs 403 need different UI cues | Split into `"needs-token" \| "gated" \| "ratelimit"`; 401 → `needs-token`, 403 → `gated`, 429 → `ratelimit` |
| App uses React Router for top-level navigation | App uses `@bonobo/ui`'s `PanelTabs` in `RightPanel.tsx` | Registered Models as a panel tab instead of a `/models` route; navigation from SettingsDrawer uses `uiStore.setActiveRightTab("models")` |
| `@bonobo/ui` `Menu.Trigger` / `Menu.Content` / `onClick` | Actual API is `Menu.Target` / `Menu.Dropdown` / `onSelect` | Adapted |
| `--bonobo-spacing-md/sm/xs` tokens | Library uses `--space-2` / `--space-3` / `--space-6` (8/12/24 px scale) | CSS modules updated |

### Critical issues caught by reviewers and fixed in-session

- Unbounded `searchCache` Map → LRU capped at 50 entries with expiry prune
- `getRepoTree` pagination silently truncated on repos > 1000 files → correct Link-header parsing, max-pages safety ceiling
- Download mid-loop failure leaked EasyDL instances → wrapped in try/catch that cancels enqueued IDs before rethrowing
- `finalizeBundle` SHA mismatch left bundle in `"verifying"` forever → status transition to `"error"` before throw, bundle evicted via `finally`
- SSE stream would hang forever on network-level download error → `downloadManager` error events now proactively emit `download.error` + evict bundle
- `scanModelsDir`-adopted rows with empty sha256 produced false-positive "update available" → filter in `checkForUpdates` surfaces them as `hasUpdate: false` untracked
- Concurrent `/updates/check` could race → single-flight guard reuses in-flight promise unless `force=true`
- `preset_id` rotated on re-install would orphan `hf-presets.json` entries → removed from `ON CONFLICT DO UPDATE` set (parallels `installed_at` preservation)
- `DELETE /installed/:...` silently 200'd for missing rows → now throws 404-tagged error, routes catch and return 404
- `pauseBundle`/`resumeBundle`/`cancelBundle` silently succeeded on unknown IDs → now return `boolean`, route returns 404
- 401 and 403 collapsed to same token-hint → split so UI can differentiate "need a token" vs "license not accepted"

### Verification state at session end

- `server/` typecheck clean (`cd server && bun run typecheck`)
- `src/` typecheck clean (`cd src && bun run typecheck`)
- 17+ backend unit tests passing (`server/src/__tests__/services/stores/modelPortalStore.test.ts` + `.../services/modelPortal.test.ts`)
- Smoke: `GET /api/models/installed` → `{"installed":[]}`, `GET /api/models/updates` → `{"updates":[]}`, `GET /api/models/hf-token/status` → `{"set":false}`, Vite dev serves `/` with HTML 200
- Branch `feat/hf-model-portal-v2` is clean — no uncommitted files from this work (the pre-existing unrelated working-tree edits from session start are untouched)

---

## What's next (manual verification the next session should do)

These need live usage to confirm — not code changes, just walking the happy/sad paths:

1. **Small-model end-to-end install.** Open the Models panel tab → search `"qwen3"` → expand `Qwen/Qwen3-0.6B-GGUF` → install `Qwen3-0.6B-Q4_K_M.gguf` (~400 MB). Watch SSE progress → verify → preset auto-created in the llama model list → file lands in `~/models/`.
2. **Auto-preset check.** After step 1, open the llama Model Panel (settings drawer) and confirm the new `Qwen3-0.6B (Q4_K_M)` preset is there with `label`, `description`, `flashAttention: true`, `jinja: false`, `noContextShift: false` defaults + `mmproj: undefined` (no vision). Swap to it and confirm the server spawns cleanly.
3. **Delete flow.** Swap away from the new preset → Models → Installed tab → delete the row → confirm file gone from disk and preset gone from `hf-presets.json`. Try deleting the **active** preset → expect 409 "swap first" dialog.
4. **Gated model flow.** Search `"meta-llama/Llama-3.1-8B"` → card shows `🔒 GATED` badge → button says "Accept on HF" → opens `https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct` in browser.
5. **HF token prompt.** Without `HF_TOKEN` set, hammer the search bar (typing many queries fast) → expect the `HFTokenPrompt` modal to appear with `"ratelimit"` context copy when HF 429s. Paste a valid HF token → whoami validates → toast fires → retry succeeds. Alternatively, try `/inspect` on a gated model without a token → expect `needs-token` prompt.
6. **Split GGUF download.** Find a larger multi-part model (e.g. one of `unsloth/Qwen3-32B-Instruct-GGUF`'s split quants if available). Confirm bundle coordinator detects `*-00001-of-NNNNN.gguf` pattern, enqueues all parts, shows progress across all files, finalizes atomically.
7. **mmproj pairing.** Install a vision GGUF with an `mmproj-*.gguf` sibling (e.g. `ggml-org/SmolVLM-Instruct-GGUF` or any vision model). Expect a `mmprojPrompt: true` from the backend on first `POST /download`; the frontend **doesn't yet render that prompt** — flagged as "NOT YET HANDLED IN UI" below.
8. **Update detection.** Install any model where the author pushes frequent updates (`bartowski/*`). Wait a day (or change the debounce to 0 for testing), re-open the Models tab, hit "Check now" — confirm Updates tab surfaces the change with old/new sha fragments.
9. **First-boot seed migration.** Delete `~/.bonobo-terminal/.models-seeded`, restart the server, watch logs for `[models] seed migration: adopted N files, M orphans`. Confirm any pre-existing GGUFs in `~/models/` that match presets get indexed into `installed_models` (with `commitSha: ""` and `blobSha256: ""` → they correctly show as untracked in Updates tab).
10. **308 shim sanity.** curl `/api/huggingface/search?q=qwen` (old path) → expect 308 → `/api/models/search?q=qwen`. Same for `/api/hf-presets` → 308 `/api/models/installed`.

### Known rough edges to polish once live-tested

- The `HFAuthError` message body is sent through to the client in `{ error: "..." }`. Currently safe (messages are static literals), but a future refactor might inadvertently interpolate user input (e.g. bad token). Recommend whitelisting error messages rather than passing `err.message` through.
- Dev-log had pre-existing warnings unrelated to this feature (llama probe, sandbox) — verify they stay out of the way.

---

## Deferred (explicit follow-ups for next session)

Organized by priority.

### High — user-visible gaps

1. **mmproj companion prompt UI.** Backend returns `mmprojPrompt: true` from `POST /api/models/download` when a vision model has an mmproj sibling but `includeMmproj` wasn't specified. Store and modal wiring exists in spirit but the **frontend does not currently surface this prompt to the user** — clicking install on a vision model will download the primary only and leave the mmproj path unset. Acceptable stopgap, but the "vision" badge becomes a lie until the mmproj is also fetched. Fix: `startDownload` should inspect `mmprojPrompt` in the response, open a small confirmation modal ("Download vision companion? +X GB"), and re-issue `POST /download` with `includeMmproj: true|false`.
2. **In-app "Update" button in UpdatesTab.** Currently disabled with "coming in v2.1" text. Implementation: on click, call `POST /api/models/download` with `{ repoId, filename, commitSha: latestCommitSha }`, delete the existing row via `apiDeleteInstalled`, and swap the preset over atomically. The trick is preserving any user overrides in `preset-overrides.json`.
3. **Facet filters in BrowseTab sidebar.** Currently shows "Filters coming soon" + VRAM readout only. Plan's mockup had Quantization, Size buckets, Architecture, Has Vision, Hide Gated toggles — all derive cleanly from `searchResults`. Client-side filtering is fine (no backend change needed).
4. **Orphan files UI.** `POST /api/models/scan` works and returns orphan paths, but there's no UI surface. Add a "Scan disk for unindexed GGUFs" button in the Installed tab that calls it and shows orphans in a list with per-file "Register as preset" actions.

### Medium — internal hygiene

5. **`HFPreset` canonical-shape migration.** The existing on-disk shape was preserved to avoid breaking current callers; the plan's canonical shape (`name`, `provider`, `tags`, `createdAt`, `vision`) is documented but not adopted. Needs a data migration that reads `hf-presets.json`, maps old field names → new, writes back, and updates `modelPresets.ts` + `routes/*` to read the new shape. Coordinate with any in-flight inference-tuning work since the override file keys on preset id.
6. **Deploy #2: remove 308 shim files.** After one release cycle, delete `server/src/routes/huggingface.ts` and `server/src/routes/hfPresets.ts`. Confirm no frontend paths still hit them (a build-time grep + runtime log sweep).
7. **`UPDATE_CHECK_DEBOUNCE_MS` env override.** Currently hardcoded to 1h. Add to `config/limits.ts` so ops can tune without a deploy (useful for debugging).
8. **`log.warn` noisiness on transient HF failures.** Demote to `log.debug` and introduce a per-repo consecutive-failure counter that promotes to `warn` after 3 in a row.
9. **`scanModelsDir` orphan list is noisy.** Currently classifies mmproj files and split parts as orphans if the registry doesn't explicitly list them. Fix: build a known-companions Set (from presets' `mmproj` + installed rows' `mmprojPath` and `splitParts`) and skip those before classifying.
10. **`bundleId` uses `Math.random().toString(36).slice(2, 8)`.** `downloadManager` uses `crypto.randomUUID()` — switch for consistency and predictability resistance.
11. **Unit test coverage.** `checkForUpdates` (branches: debounce hit, same-sha fast path, tree diff path, error fallback), SSE consumer (happy path + error), Zustand store actions. Integration tests gated on `HF_TEST_TOKEN` for live search/resolve.
12. **`PUT /hf-token` / `DELETE /hf-token` route-auth.** Confirm the auth middleware actually applies to these — a malicious local-network attacker without the app's bearer token should not be able to wipe or replace the HF token.

### Low — polish

13. **`presetIdFor` produces `hf-<slug>-gguf-<slug>-gguf`** when both repo and filename contain "GGUF". Cosmetic — not user-visible since we don't render the id.
14. **BrowseTab VRAM readout text** says "VRAM free: X GB" — good, but add a tooltip explaining that the traffic-light thresholds include a 15% headroom factor.
15. **`@bonobo/ui`'s `PasswordInput`** has no `label` prop, so `HFTokenPrompt` uses a sibling `<Text>` — loses `<label htmlFor>` a11y. If `@bonobo/ui` gains a `label` prop, collapse back.
16. **Type drift defense.** Frontend `types/modelPortal.ts` is a manual mirror. Consider codegen (or a shared `packages/shared-types` workspace) to prevent drift on future schema changes.
17. **`/api/models/search` direction param.** Backend `searchModels` accepts `direction: -1 | 1` but the route doesn't pass it through. Needed if "oldest first" or "least liked" sorts ever matter.
18. **Three composition components as library candidates.** If `ModelResultCard` / `QuantPickerRow` / `HFTokenPrompt` turn out to be reused, promote them into `@bonobo/ui`.

### Optional — out-of-scope but worth remembering

- **Safetensors support.** The plan explicitly said GGUF-only. Adding safetensors means tokenizer handling, a new runtime target (ik_llama.cpp can't consume them), and different storage conventions. Revisit only if a multi-backend runtime ever lands.
- **Silent / scheduled background updates.** Universally rejected by the community (Ollama retag-on-`latest` is the cautionary tale). If ever pursued, gate behind an explicit opt-in setting.
- **In-app GGUF re-quantization.** Not on the roadmap.
- **License-acceptance automation.** ToS-sensitive; varies per repo. Always keep the user-to-HF redirect approach.

---

## 2026-04-22 follow-up session (Waves 1 + 2)

Ran a review + tackle-outstanding-items pass. 11 commits added on top of the original 25.

### Wave 1 — parallel (review + orthogonal hygiene)

An independent code-reviewer subagent audited the completed work. In parallel, a backend hygiene subagent knocked out three medium-priority items and a React subagent implemented the facet filters.

| Commit | Description | Deferred item closed |
|---|---|---|
| `a7ff2ba` | `feat(models): allow UPDATE_CHECK_DEBOUNCE_MS env override` | #7 |
| `220ff8b` | `fix(models): reduce HF client log noise; warn only on repeated failures` | #8 |
| `91bffa9` | `refactor(models): bundleId uses crypto.randomUUID for consistency` | #10 |
| `611f7f4` | `feat(models): client-side facet filters in BrowseTab (quant/size/arch/caps/gated)` | #3 |

**Review findings closed without code change:**
- Deferred #12 (`PUT/DELETE /hf-token` route-auth) — review confirmed the global `/api/*` middleware in `server/src/index.ts` already covers these routes. No fix needed; deferred-list item retired.

### Wave 2 — sequential (bug fixes from Wave 1's review)

The review surfaced **1 critical SSE bug, 1 security issue, and 5 correctness issues**. All 7 fixed in one sequential agent (shared file surfaces forced serialization).

| Commit | Description |
|---|---|
| `b607525` | `fix(models): SSE listeners survive concurrent bundle completions` (CRITICAL — `.once()` on shared EventEmitter burned listeners when a different bundleId finished first, hanging the current stream forever) |
| `ecec772` | `fix(models): guard rfilename against path traversal` (SECURITY — `finalizeBundle`'s `rename` consumed raw HF `rfilename` without sanitizing; `..`/absolute/subdir/`\0`/backslash now rejected; `part.path.startsWith(MODELS_DIR + sep)` asserted before rename) |
| `ade7c62` | `fix(models): validate rev + encode repoId in HF URL interpolation` (unencoded `commitSha` and `repoId` in HF URL templates; `validateRev` accepts `/^[a-f0-9]{40}$/` or `/^[a-zA-Z0-9_\-.]+$/`; `encodeRepoId` splits-encodes-rejoins) |
| `6347eb3` | `fix(models): force=true no longer races non-force checkForUpdates` (single-flight guard now tracks `(promise, force)` and uses a monotonic token so stale non-force runs can't overwrite forced results; dropping the outer `async` was needed to preserve promise-identity under single-flight) |
| `941b346` | `fix(models): avoid duplicate finalize on cancel race` (downloadManager update handler + `finalizeBundle` both guard with `status === "downloading"`; `cancelBundle` now flips `status = "error"` before unlink to close the window) |
| `7d9c66e` | `fix(models): /inspect uses getHfToken() like other routes` (only route that still read `process.env.HF_TOKEN` directly, bypassing the stored token) |
| `6817362` | `fix(models): clean up sseCtrls entry on pre-SSE network failure` (centralized cleanup via `onCleanup` + `.finally()`; the `done: true` drain path and `AbortError`-filtered return were the real leak sites) |

**New regression tests (19 total):**
- `server/src/__tests__/routes/models.sse.test.ts` — 3 tests, EventEmitter-level concurrent-bundle regression
- `server/src/__tests__/services/modelPortal.sanitize.test.ts` — 7 tests, path traversal rejection
- `server/src/__tests__/services/modelPortal.urlEncoding.test.ts` — 6 tests, rev/repoId validation
- `server/src/__tests__/services/modelPortal.forceRace.test.ts` — 3 tests, force-race single-flight (required `globalThis.fetch` override because `spyOn` can't intercept same-module internal calls)

### Follow-up session verification state

- `cd server && bun run typecheck` — clean
- `cd src && bun run typecheck` — clean
- All 54 modelPortal-related tests pass (+ 11 new limits/failure-counter tests from Wave 1)
- Pre-existing unrelated failures (Meilisearch unreachable, knowledge dedupe, MoE preset args) confirmed unchanged by these commits
- Branch `feat/hf-model-portal-v2` now 36 commits ahead of `main`

### New deferred items from this session

**CRITICAL (new):**

19. **Filesystem-basename collision.** Two different repos publishing a GGUF with the same basename (very common in the ecosystem — e.g. `Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf` mirrored by multiple users) collide on disk: `part.path = join(MODELS_DIR, f)` overwrites, and `deleteInstalled` of either row `unlink`s the shared file and bricks the other preset. **Fix:** namespace `part.path` by `<owner>_<repo>/` subdir, update `modelPath`/`mmprojPath`/`splitParts` + preset `modelPath` accordingly, and write a migration that moves existing bare-filename installs into per-repo subdirs + updates `installed_models.model_path` + updates `hf-presets.json` preset `modelPath` atomically. Explicitly deferred because the migration is destabilizing without a dedicated session. Hold off until this is the focus task.

**Hygiene (noted during Wave 2):**

20. **`HttpError` class refactor.** `routes/models.ts` uses the `(err as Error & { status?: number }).status` pattern repeatedly for 404/409/etc. propagation. A shared `HttpError extends Error { status: number }` in `server/src/lib/errors.ts` would remove the casts and make error semantics explicit.
21. **`verifyFileSha256` → `pipeline(...)` from `node:stream/promises`.** Current Promise wrapper isn't strictly idempotent under rare `error`-after-`data` stream behavior. Low risk but a one-line robustness win.
22. **`splitPaths` redundantly includes the primary file.** Minor internal redundancy in `finalizeBundle`'s bundle-row construction; primary path is already in `modelPath`.

### Revised priority of originally-deferred items

After this session, the High-priority backlog narrows to:

1. **mmproj companion prompt UI** (#1) — untouched
2. **In-app "Update" button in UpdatesTab** (#2) — untouched
3. **Orphan files UI** (#4) — untouched
4. **Filesystem-basename collision** (#19, NEW CRITICAL) — untouched, deferred intentionally
