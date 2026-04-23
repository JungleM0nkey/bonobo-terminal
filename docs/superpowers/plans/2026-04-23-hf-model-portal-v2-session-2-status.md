# HF Model Portal v2 — Session 2 Status

**Date:** 2026-04-23
**Branch:** `feat/hf-model-portal-v2` (~57 commits ahead of `main`)
**Prior session:** [`2026-04-22-hf-model-portal-v2-session-status.md`](./2026-04-22-hf-model-portal-v2-session-status.md)
**Roadmap driver:** [`2026-04-22-hf-model-portal-v2-roadmap.md`](./2026-04-22-hf-model-portal-v2-roadmap.md)

---

## TL;DR

Session 1 (2026-04-22) shipped the initial 25-commit portal + 11 review/hygiene commits. Session 2 (2026-04-23, this doc) shipped **Clusters A, B, C, and D** from the roadmap — 12 more commits, 30+ new tests, both typechecks clean throughout. Deferred item #5 ("HFPreset canonical-shape migration") was reviewed and **closed as won't-do**: the v2 design spec explicitly says "same shape as today, moved here" (`2026-04-22-hf-model-portal-v2-design.md:168`) — no canonical shape was ever specified to migrate toward, and the current shape has no consumers asking for new fields. **The branch is in merge-ready shape pending manual verification.**

One incident recorded below: a `git reset --hard` during a commit-history cleanup destroyed ~25 pre-existing uncommitted working-tree edits. Recovery path (via Kopia backup on raidbox) identified but not pursued because the Kopia server is down and the user chose to move on rather than block on that path. The typecheck regression from the lost edits (`exportAll` on `ScreenshotsRefHandle`) was stubbed cleanly to unblock the rest of the session.

---

## What landed in Session 2

### Cluster A — frontend UI gaps (landed earlier in Session 2)

Three parallel subagents delivered the remaining High-priority UI gaps from Session 1's deferred list.

| Commit | Work |
|---|---|
| `3645430` | `fix(models): scanModelsDir excludes known mmproj + split-part companions` (#9) |
| `3c42edd` | `docs(knowledge): plan 1 of 4 — lift-outs (Phase A + B)` (scooped in by parallel-agent cross-commit) |
| `646d37b` | `feat(models): orphan files scanner in InstalledTab` (#4) |
| `5f7794e` | `feat(models): mmproj companion download prompt modal` (#1) |

**Notes:** Original Wave-1 commits had scrambled messages from parallel-agent collisions. Rebuilt into the 4 commits above via `git reset --hard 301204b` + selective `git checkout <sha> -- <files>`. The reset destroyed pre-existing uncommitted working-tree edits (see Incident section).

### Incident: `git reset --hard` destroyed 27 working-tree edits

During the cleanup above, `git reset --hard 301204b` was executed to rebuild the commit history. Git reset `--hard` wipes tracked-file working-tree modifications unconditionally. The session-start git status showed 27 tracked files with uncommitted `M` modifications — all of them were overwritten by the committed-at-301204b versions.

**Files wiped (27):**
- `bun.lock`, `src/package.json`, `src/.__mf__temp/bonobo_terminal_host/localSharedImportMap.js`
- `src/components/chat/*.{tsx,module.css}` (8 files)
- `src/components/downloads/DownloadsView.tsx`
- `src/components/knowledge/KnowledgeView.{tsx,module.css}`
- `src/components/layout/{ChatPanel,RightPanel,StatusBar}.{tsx,module.css}` (5 files)
- `src/components/projects/{ProjectCodeEditor,ProjectsView}.{tsx,module.css}` (4 files)
- `src/components/settings/SettingsDrawer.tsx`
- `src/services/recordingService.ts`, `src/stores/uiStore.ts`, `src/styles/utilities.module.css`

**Visible regression:** `RightPanel.tsx:213` invokes `screenshotsHandleRef.current?.exportAll()` but committed `ScreenshotsRefHandle` only declared `refresh` + `removeAll`. A mid-session agent had added `exportAll` to the interface in a working-tree edit; that edit was also wiped.

**Recovery research (doc saved to [`claudedocs/research_uncommitted_recovery_2026-04-23.md`](../../../claudedocs/research_uncommitted_recovery_2026-04-23.md)):**
- Ruled out: `git fsck`, `git reflog`, VS Code local history, Sublime session, Nvim undo, Zed/Helix/JetBrains histories, running process memory, filesystem snapshots (ext4 — no btrfs/zfs/LVM/snapper/timeshift), bonobo-terminal-toolbox git worktree (disjoint content).
- **Only viable path:** Kopia backup on raidbox. `/mnt/user/kopia-repo` is intact (211 GB, TLS fingerprint matches) but the `kopia-server` Docker container is gone (deleted when raidbox's `/mnt/cache` hit 100% full on Apr 13). Recovery requires recreating the container (Docker run command drafted in that research doc) + the Kopia repo password. **Not pursued** — user chose to move on.

**Mitigation applied:** `feebc56` — `fix(screenshots): expose exportAll on ScreenshotsRefHandle` — added `exportAll: () => Promise<void>` to the interface and wired the existing `handleExportAll` callback through the handle assignment. 2 lines of interface + 3 lines of effect change. Other 26 file regressions are silent (not surfacing via typecheck) and will need runtime testing or re-work to spot.

**Lesson:** Never use `git reset --hard` when the working tree has uncommitted modifications. The correct sequence would have been `git stash --include-untracked` first, reset, rebuild commits, `git stash pop`. Preserving the working tree is always recoverable from stash; `reset --hard` is not.

### Cluster B — filesystem-basename collision fix (#19 CRITICAL)

Two sequential subagents. Delivered the critical fix for the basename collision that review had surfaced (two different repos publishing a GGUF with the same filename would overwrite each other on disk).

| Commit | Work | Tests |
|---|---|---|
| `3f616a0` | **B-1:** `feat(models): namespace new-download paths by <owner>_<repo> subdir` — new downloads go into `MODELS_DIR/<owner>_<repo>/filename.gguf`, with `repoIdToSlug` helper that rejects path-escape characters. `scanModelsDir` walks both legacy bare-filename and new nested layouts. | +13 |
| `15f2c9f` | **B-2:** `feat(models): migrate existing bare-path installs into per-repo subdirs` — one-shot boot migration gated by `~/.bonobo-terminal/.models-namespaced` sentinel. Per-row atomic with rollback on partial failure. | +5 |

**Key properties:** Per-row migration is idempotent — failures log and skip, sentinel always written after the run. Rollback preserves original paths if any file-move succeeds but DB update fails. Existing `deleteInstalled` and update-check paths work with both layouts simultaneously during the transition.

### Cluster C — in-app Update button (#2)

One fullstack subagent. Delivered the "Update" button in the Updates tab with preset-override preservation.

| Commit | Work | Tests |
|---|---|---|
| `60ed61d` | `feat(models): in-app Update button preserves preset-overrides` — new `POST /api/models/update` route + `updateInstalledModel` service function. Unlinks old files + removes the DB row WITHOUT touching `hf-presets.json`, then delegates to `startModelDownload` so `finalizeBundle` overwrites the preset entry in place. Preset id is stable across commit-sha bumps (because `presetIdFor` is), so `preset-overrides.json` entries are preserved automatically. Refuses with 409 if the target row is the currently active preset. | +6 |

**What it doesn't do:** The HFPreset canonical-shape migration (#5) is NOT part of this commit. The Update button works against the existing preset shape.

### Cluster D — hygiene batch

Four parallel subagents + one follow-up fix from me.

| Commit | Work |
|---|---|
| `c03437a` | `refactor(routes): introduce HttpError class + httpErrorStatus helper` (#20) — new `server/src/lib/errors.ts`, 11 catch sites in `routes/models.ts` refactored |
| `12273b4` | `feat(models): pass direction param through /api/models/search` (#17) |
| `b3e5b97` | `refactor(models): verifyFileSha256 uses stream pipeline for robustness` (#21) |
| `3cda074` | `refactor(models): splitPaths excludes primary modelPath (dedup)` (#22) |
| `cfcfdb8` | `docs(models): document presetIdFor cosmetic-dedup decision` (#13 — left unchanged with in-code rationale) |
| `df51d6b` | `feat(models): tooltip explains VRAM headroom factor in BrowseTab` (#14) |
| `27120f4` | `test(models): cover checkForUpdates branches (debounce/same-sha/diff/error/untracked)` (#11) — 8 tests |
| `8cac78f` | `fix(models): checkForUpdates surfaces errored+untracked repos as hasUpdate=false` (production bug found by #11 test suite — errored repos with no prior result were silently omitted from `UpdateStatus[]` instead of surfacing as no-update) |

### Verification state at session end

- `cd server && bun run typecheck` — clean
- `cd src && bun run typecheck` — clean
- Full `modelPortal` test suite: **77 / 77 pass** across 9 files
- Branch is clean relative to HEAD — no uncommitted work from session 2

---

## Roadmap status after Session 2

| Cluster | Status | Notes |
|---|---|---|
| A — frontend UI gaps | ✅ Done | Session 2 morning |
| **B — filesystem collision + migration** | ✅ Done | Session 2 |
| C — in-app Update button | ✅ Done | Session 2 |
| C.5 — HFPreset canonical-shape migration | ❌ Won't do | 2026-04-23 review: v2 spec never specified a canonical shape (`design.md:168` — "same shape as today, moved here"). NOTE comment + deferred-register entry were added speculatively. No consumers need the speculated fields; closing. |
| D — hygiene batch | ✅ Done | Session 2 |
| E — manual verification + PR | ⏸️ Open | Needs live human testing |

### Deferred-item register (state after Session 2)

**Closed in Session 2:** #1 (mmproj prompt), #2 (Update button), #4 (orphan files UI), #5 (HFPreset canonical-shape migration — won't-do, see below), #9 (scanModelsDir polish), #11 (test coverage), #13 (presetIdFor — documented won't-fix), #14 (VRAM tooltip), #17 (search direction), #19 (CRITICAL filesystem collision), #20 (HttpError), #21 (pipeline), #22 (splitPaths dedup).

**Closed in Session 1:** #3 (facet filters), #7 (debounce env override), #8 (log noise), #10 (bundleId UUID), #12 (hf-token auth confirmed).

**#5 Won't-do rationale:** The v2 design spec at `2026-04-22-hf-model-portal-v2-design.md:168` explicitly says `HFPreset { /* same shape as today, moved here */ }` — never specified a canonical shape to migrate toward. The speculative fields (`name`, `provider`, `tags`, `createdAt`) that appeared in the session-1 NOTE comment have no consumers in the codebase — `ModelPreset` already carries `provider` for remote-API presets but auto-installed HF models are always local, so the field is unused in that path. Adding fields without consumers just creates migration churn and a second shape to maintain. Cleaned up 2026-04-23: NOTE comment on `types/modelPortal.ts` rewritten to describe the current relationship to `ModelPreset`; `presetIdFor` comment no longer references deferred item #5.

**Still open:**
- **#6** — Deploy #2: remove 308 shim files (`routes/huggingface.ts`, `routes/hfPresets.ts`). Wait one release cycle after merge.
- **#15** — `@bonobo/ui`'s `PasswordInput` lacks `label` prop. Depends on upstream library work.
- **#16** — Type-drift defense (codegen or shared types workspace). Build-tooling task, size uncertain.
- **#18** — Promote composition components (`ModelResultCard`, `QuantPickerRow`, `HFTokenPrompt`) into `@bonobo/ui`. Cross-repo work.

---

## Next steps (concrete, actionable)

### Priority 1 — Verify + merge (user action required)

Walk the 10-step manual verification checklist from the Session 1 status doc:

1. Small-model end-to-end install — search `qwen3`, install `Qwen3-0.6B-Q4_K_M.gguf`, confirm preset auto-created and swappable.
2. Auto-preset check in the llama Model Panel.
3. Delete flow — including the 409 "swap first" dialog when the row is the active preset.
4. Gated model flow — `meta-llama/Llama-3.1-8B` card shows `GATED` badge, button opens HF in browser.
5. HF token prompt — test the `needs-token` + `gated` + `ratelimit` variants.
6. Split GGUF download — coordinator detects split parts, finalizes atomically.
7. mmproj pairing — vision model triggers the new MmprojPrompt modal; accepting downloads both primary + companion.
8. Update detection + **in-app Update button** (new this session).
9. First-boot migrations — both `seedModelsOnce` (from Session 1) and `migrateModelsToSubdirs` (new this session) on a fresh `~/.bonobo-terminal/` directory.
10. 308 shim sanity — `curl /api/huggingface/search?q=qwen` redirects to `/api/models/search`.

**After verification passes:** open PR against `main`.

### Priority 2 — Restore backups (independent of merge)

1. Bring `kopia-server` back on raidbox. Currently the Docker container is gone entirely and `/mnt/cache` was 100% full on Apr 13 (probable root cause).
2. Clean up raidbox `/mnt/cache` (appdata review — what's filling it up).
3. Recreate the `kopia-server` container with the command drafted in [`claudedocs/research_uncommitted_recovery_2026-04-23.md`](../../../claudedocs/research_uncommitted_recovery_2026-04-23.md) — requires your Kopia repo password.
4. Once the server is back, bigbox's scheduled daily backups will auto-resume; verify via `systemctl --user status kopia-backup.timer`.

**Bonus if pursued soon:** the pre-reset working-tree edits to the 27 files may still be recoverable from the Apr 21 Kopia snapshot on raidbox. If the snapshot is restored to `/tmp/bonobo-recover/` and diffed against the current tree, any salvageable edits can be cherry-picked back.

### Priority 3 — Optional hygiene / polish

After the merge, as time permits:

- **#6** Deploy #2: remove 308 shim files (`routes/huggingface.ts`, `routes/hfPresets.ts`). Confirm no client still hits the old paths (grep frontend + log sweep).
- **#16** Type-drift defense — codegen or shared types workspace.
- **#18** Promote `ModelResultCard` / `QuantPickerRow` / `HFTokenPrompt` into `@bonobo/ui`. Cross-repo.
- **#15** `PasswordInput` label prop upstream.

None are blockers.

---

## Files of record from Session 2

- Commits: run `git log --oneline 301204b..HEAD` to see the full chronology.
- Incident research: `claudedocs/research_uncommitted_recovery_2026-04-23.md`
- This doc: `docs/superpowers/plans/2026-04-23-hf-model-portal-v2-session-2-status.md`
- Prior session doc: `docs/superpowers/plans/2026-04-22-hf-model-portal-v2-session-status.md`
- Roadmap: `docs/superpowers/plans/2026-04-22-hf-model-portal-v2-roadmap.md`

---

## Invariants established / maintained by Session 2 work

Record these so future contributors don't accidentally break them:

1. **`presetIdFor(repoId, filename)` is stable across commit-sha bumps.** This is what makes the Update button preserve `preset-overrides.json` entries. Any future refactor of `presetIdFor` MUST preserve this invariant — any change to its output shape would orphan existing users' tuning overrides.
2. **New downloads live at `MODELS_DIR/<owner>_<repo>/filename.gguf`.** Legacy bare-filename installs still work until the boot migration sweeps them into subdirs. Once a user has `~/.bonobo-terminal/.models-namespaced`, that migration never runs again.
3. **`installed_models.preset_id` is NOT rotated on re-install.** The `ON CONFLICT DO UPDATE SET` clause in the store preserves `installed_at` AND `preset_id` — both are load-bearing.
4. **`scanModelsDir` walks both bare-filename top level AND one-subdir-deep layouts.** Adding more levels would require relaxing `sanitizeRfilename` (currently rejects `/` in filenames).
5. **Update button never calls `deleteInstalled` on the preset side.** Only file unlink + row deletion; the preset entry in `hf-presets.json` is left intact so `finalizeBundle`'s `upsertHFPreset` can overwrite it atomically without a window where overrides desync.
6. **`checkForUpdates` always returns one `UpdateStatus` per tracked installed model** — no silent omissions on error or debounce-skip paths. Regression covered by `modelPortal.checkUpdates.test.ts`.
