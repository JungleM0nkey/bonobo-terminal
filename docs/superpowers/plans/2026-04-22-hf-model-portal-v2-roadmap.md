# HF Model Portal v2 — Post-Session Roadmap

**Date:** 2026-04-22
**Branch:** `feat/hf-model-portal-v2` (41 commits ahead of main)
**Status doc:** [`2026-04-22-hf-model-portal-v2-session-status.md`](./2026-04-22-hf-model-portal-v2-session-status.md)

---

## What's left, by risk and dependency

After the 2026-04-22 follow-up session, the remaining work sorts into four clusters. Order matters because **cluster B (filesystem collision)** changes the path shape of every installed row, which affects how cluster C (Update button) swaps paths atomically.

### Cluster A — Frontend UI gaps (low risk, parallel-safe)

| Item | Priority | Touches | Risk |
|---|---|---|---|
| #4 Orphan files UI | High | `InstalledTab.tsx`, `modelsStore.ts` (new action) | Low |
| #1 mmproj companion prompt UI | High | `modelsStore.ts` (startDownload flow), new `MmprojPrompt.tsx` modal | Low |
| #9 scanModelsDir orphan-list polish | Medium | `modelPortal.ts` (backend) — supports #4 | Low |

**Why cluster A first:** UI-only work on files that don't conflict with the upcoming filesystem refactor. Ships observable user value quickly and validates the existing architecture before bigger surgery.

### Cluster B — Filesystem-basename collision (critical, destabilizing)

| Item | Priority | Touches | Risk |
|---|---|---|---|
| #19 Namespace installs by `<owner>_<repo>/` subdir | **CRITICAL** | `modelPortal.ts`, `modelPortalStore.ts`, migration in `index.ts`, `scanModelsDir`, preset `modelPath` handling | **High** |

**Why cluster B dedicated:** The fix is not a one-liner. Concrete scope:
1. Change `part.path = join(MODELS_DIR, `${owner}_${repo}`, f)` — subdirs created on demand
2. Update `modelPath` / `mmprojPath` / `splitParts[].path` threading
3. Update preset `modelPath` on creation
4. **Migration** — existing `installed_models` rows have bare-filename paths. Migration must:
   - For each row, compute new path
   - Atomically move file (copyFile + unlink, handling EXDEV)
   - Update `installed_models.model_path` / `mmproj_path` / `split_parts` JSON
   - Update `hf-presets.json` preset `modelPath`
   - Log per-row success/failure — if any row fails, roll back (put file back, revert DB write)
5. Update `scanModelsDir` to recurse into subdirs + treat bare-filename installs as orphan candidates post-migration
6. New tests: collision scenario (two repos, same filename), migration happy-path, migration rollback on partial failure

**Dependency:** Cluster C (#2 Update button) should land AFTER cluster B, because the Update button deletes the existing row + re-downloads to a new commitSha, and doing that with bare-filename collisions makes the bug worse.

### Cluster C — Update button + canonical shape (moderate risk, post-B)

| Item | Priority | Touches | Risk |
|---|---|---|---|
| #2 In-app Update button in UpdatesTab | High | `UpdatesTab.tsx`, `modelsStore.ts`, `modelPortalApi.ts` | Medium |
| ~~#5 HFPreset canonical-shape migration~~ | ~~Medium~~ | — | **Closed 2026-04-23 (won't-do)** |

**Why C after B:** The Update flow must delete the existing row, re-download to a new commit SHA, verify, move, and preserve any `preset-overrides.json` entries. Doing all of that while the path shape is still bare-filename means carrying a known-dangerous pattern forward into a new code path.

~~Canonical-shape migration (#5) is lower urgency but bundles well with Update button work because both touch preset handling and both are "migrate once, move on" operations.~~
**Update 2026-04-23:** #5 closed as won't-do. The v2 design spec at `2026-04-22-hf-model-portal-v2-design.md:168` never specified a canonical shape (`HFPreset { /* same shape as today, moved here */ }`). The speculative fields (`name`, `provider`, `tags`, `createdAt`) that appeared in the type's NOTE comment were invented after the spec and have no consumers. See `2026-04-23-hf-model-portal-v2-session-2-status.md` for full rationale.

### Cluster D — Hygiene + polish (parallel-safe, any order)

| Item | Priority | Touches |
|---|---|---|
| #11 Broader unit test coverage (`checkForUpdates` branches, SSE consumer, Zustand actions) | Medium | test files only |
| #20 HttpError class refactor | Medium | `routes/*`, new `server/src/lib/errors.ts` |
| #21 `verifyFileSha256` → `pipeline()` | Medium | `modelPortal.ts` |
| #13 `presetIdFor` slug dedup | Low | pure helper |
| #14 BrowseTab VRAM tooltip | Low | `BrowseTab.tsx` |
| #15 `PasswordInput` `label` prop (upstream to @bonobo/ui) | Low | external repo |
| #16 Type drift defense (codegen / shared types workspace) | Low | build tooling |
| #17 `/api/models/search` direction param | Low | `routes/models.ts` |
| #18 Promote composition components to @bonobo/ui | Low | cross-repo |
| #22 `splitPaths` dedup | Low | `modelPortal.ts` |

### Cluster E — Deployment

| Item | Priority | When |
|---|---|---|
| PR / merge of `feat/hf-model-portal-v2` to `main` | — | After Cluster B lands (critical bug closed); A ideally first |
| #6 Remove 308 shim files (`routes/huggingface.ts`, `routes/hfPresets.ts`) | Medium | **After one release cycle** past merge — not before |
| Manual verification walkthrough (10 steps in status doc) | — | Before PR |

---

## Recommended session sequence

**Session 1 — Cluster A (Frontend UI gaps)** — 1 session, ~3–5 commits
Parallel subagents on the three items; final code review before close. Low coordination cost because each touches different files (or non-overlapping regions of `modelsStore.ts`).

**Session 2 — Cluster B (Filesystem collision + migration)** — 1 dedicated session, ~5–8 commits
Single-agent sequential workflow. TDD-first because migration correctness is non-negotiable. Dry-run migration on a snapshot before writing the real one. Feature-flag the migration (run once, store `.models-namespaced` flag).

**Session 3 — Cluster C (Update button + canonical shape)** — 1 session, ~4–6 commits
Can partially parallelize: Update button is frontend-heavy, canonical-shape is backend-heavy. But both need `preset-overrides.json` coordination, so one agent per item with review gates.

**Session 4 — Cluster D (Hygiene batch) + manual verification + PR** — 1 session, ~6–10 commits
Bundle the easy wins (#11, #20, #21, #13, #22). Walk the manual verification checklist from the status doc. Open PR against `main`.

**Session 5 (one release cycle later)** — Cluster E
Drop the 308 shims (#6), confirm no client still hits old paths.

---

## Decision points for the user

These inform the first session's scope:

1. **Merge-to-main timing** — (a) ship to main NOW with #19 as a known critical deferred; (b) hold on branch until after Session 2; or (c) hold on branch until Session 4.
   - **Recommended:** (b) — one release cycle with a known-critical filesystem bug is risky.

2. **Cluster A sequencing** — All three items (#1, #2 deps on B, #4) in parallel, or serial?
   - **Recommended:** parallel — files don't conflict.

3. **Update button scope (#2)** — preserve `preset-overrides.json` entries on update? Plan note says "the trick is preserving any user overrides."
   - **Recommended:** yes, preserve — overrides are per-preset-id and id stability across updates is already guaranteed by `presetIdFor`.

4. **Canonical-shape migration (#5)** — do it now (Cluster C) or punt to a later cleanup season?
   - **Recommended:** now — the longer we keep two shapes in the codebase, the more call sites grow around the old one.

5. **Cluster B feature-flag** — should the filesystem-namespacing migration gate behind an env var (`MODELS_NAMESPACE_MIGRATION=1`) for initial rollout, or run unconditionally on first boot?
   - **Recommended:** unconditional with a `.models-namespaced` sentinel file (mirrors the existing `.models-seeded` pattern) — env-flagged migrations rarely get flipped on.

---

## Out of scope (reconfirmed)

- Safetensors support
- Silent/scheduled background updates
- In-app re-quantization
- License-acceptance automation

All four remain parked behind the same rationale as the original status doc.
