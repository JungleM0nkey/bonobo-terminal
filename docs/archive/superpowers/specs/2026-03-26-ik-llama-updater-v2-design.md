# ik_llama.cpp Updater v2 — Design Spec

**Date:** 2026-03-26
**Status:** Draft
**Scope:** Backend API additions + full frontend rewrite of UpdatePanel

---

## Problem Statement

The updater backend (`ikLlamaUpdater.ts`) is functional but the frontend gives users almost no useful information. Opening the modal shows "unknown" for the latest version, no GitHub repo link, no hardware variant info, no confirmation before install, no cancel during install, and no meaningful feedback after actions complete. Users have no confidence in what's happening.

---

## Current Architecture

### Backend (working, minor additions needed)

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/llama/updates/status` | GET | Version metadata from `version.json` |
| `/api/llama/updates/check` | GET | Check GitHub for latest release (1h cache) |
| `/api/llama/updates/install` | POST | Fire-and-forget install, returns 202 |
| `/api/llama/updates/install/progress` | GET | SSE stream of install events |
| `/api/llama/updates/rollback` | POST | Roll back to previous version |

**Missing endpoint:** No way to get the detected hardware variant or the GitHub repo name from the frontend.

### Frontend (needs full rewrite)

`UpdatePanel.tsx` — 435 lines, renders inside a `Modal size="sm"` in RightPanel. Auto-checks on mount but the check often returns cached data with `latest: null`, causing "unknown" to display.

---

## Enhancement List

### E1. New API endpoint: `GET /api/llama/updates/info`

Returns static + detected info the frontend needs but currently can't access.

**Response shape:**
```typescript
{
  repo: string;             // "Thireus/ik_llama.cpp"
  variant: {                // auto-detected hardware
    backend: "cuda" | "vulkan" | "cpu";
    cudaVersion?: string;   // e.g. "12.8"
    cudart: boolean;
    avx: string;            // e.g. "avx512_vnni"
  };
  binaryPath: string;       // current llama-server binary path
  managed: boolean;         // true if using ~/.bonobo/binaries/ik_llama/current/
}
```

**Implementation:** New route in `llamaUpdate.ts`. Calls `detectVariant()` (cached after first call — variant doesn't change at runtime). Gets binary path from `llamaManager.binaryPath`. Checks if path starts with the managed binaries dir.

**Why a single endpoint:** The frontend currently makes 2 parallel requests (`/status` + `/llama/config`) to cobble together partial info. This replaces both with one clean request that includes everything the UI needs for the static header.

### E2. Expand `/api/llama/updates/check` response

Add the `variant` and `asset.name` to the check response so the frontend can show what binary will be downloaded.

**Current response:**
```typescript
{ available, current, latest: { build, commit, tag }, asset: { name, url, size } }
```

**No schema change needed** — `asset.name` is already in the response. The frontend just isn't displaying it.

### E3. GitHub repo link in header

**Location:** Below modal title, above the version table.

**Content:** `Thireus/ik_llama.cpp` as a clickable link to `https://github.com/Thireus/ik_llama.cpp`.

**Data source:** `GET /api/llama/updates/info` → `repo` field.

**Styling:** `font-size: 11px`, `JetBrains Mono`, dimmed color, `IconBrandGithub` icon (14px) inline. Opens in new tab (`target="_blank"`).

### E4. Hardware variant badge

**Location:** In the version table, new row after "binary".

**Content:** e.g. `cuda 12.8 · avx512_vnni` or `vulkan · avx2` or `cpu · avx2`.

**Styling:** Same as version table rows. Label: `variant`. Value: `{backend} {cudaVersion?} · {avx}`. Monospace, dimmed.

**Data source:** `GET /api/llama/updates/info` → `variant` field.

### E5. Fix "latest shows unknown"

**Root cause:** The auto-check on mount calls `handleCheck()` which hits `/api/llama/updates/check`. When `current` is null (source build), the backend now always hits GitHub (we fixed the cache bypass). But if the component renders before the check completes, `latest` is null → "unknown".

**Fix:**
1. Add a `loading` state that's true from mount until the initial check completes.
2. While `loading`, show a centered `<Loader size="sm" />` instead of the version table.
3. Only render the version table after both `/info` and `/check` have returned.

This replaces the current approach of rendering partial data with "unknown" placeholders.

### E6. Loading state on mount

**Behavior:**
1. Component mounts → `loading = true`
2. Parallel fetch: `GET /info` + `GET /check`
3. Both complete → `loading = false`, render full UI
4. If either fails → render what we have, show error for the missing part

**Visual:** Single `<Loader size="sm" />` centered in the modal body during initial load. No partial rendering.

### E7. Release tag as GitHub link

**Location:** In the version table "latest" row and in the collapsible details section.

**Behavior:** The latest build number (e.g. `b4912`) and the tag in details become `<a>` links to `https://github.com/{repo}/releases/tag/{tag}`.

**Styling:** Underline on hover, same monospace font, teal color when it's a newer version. Opens in new tab.

**Data source:** `checkResult.latest.tag` combined with `info.repo`.

### E8. Enlarge modal

**Change:** `RightPanel.tsx` line 285: `size="sm"` → `size="md"`.

**Reason:** 400px is too cramped for the version table + controls + details. 520px (md) gives room for the variant badge, GitHub link, and confirmation dialog without overflow.

### E9. Confirmation before install

**Behavior:** Clicking "Install" shows an inline confirmation panel (not a second modal) replacing the controls bar:

```
┌────────────────────────────────────────────────┐
│  Install b4912 (abc1234)?                       │
│                                                  │
│  Asset: ik_llama-...-cuda-12.8-avx512_vnni.zip │
│  Size:  487 MB                                   │
│  Server will restart during installation.        │
│                                                  │
│  [ Cancel ]                    [ Install now ]   │
└────────────────────────────────────────────────┘
```

**Implementation:** New state `confirmInstall: boolean`. When true, render the confirmation panel instead of the normal controls. "Cancel" resets it. "Install now" calls `handleInstall()`.

**Data source:** `checkResult.asset.name`, `checkResult.asset.size`, variant info from `/info`.

### E10. Cancel button during install

**Behavior:** While `installing` is true, show a "Cancel" button in the controls bar. Clicking it calls `abortRef.current?.abort()` and resets `installPhase` to `"idle"`.

**Caveat:** Cancellation is best-effort. If the server is already in the "installing" phase (symlink rotation), cancellation only disconnects the SSE stream — the server-side install continues. The cancel button should only be enabled during `checking` and `downloading` phases.

**Implementation:**
```typescript
const canCancel = installPhase === "checking" || installPhase === "downloading";
```

Show a subtle "Cancel" button (variant="subtle", color="gray") when `canCancel` is true. During `extracting`/`installing`, show the phase text but no cancel (too late).

### E11. Friendly phase names

**Mapping:**
| Phase | Display text |
|-------|-------------|
| `checking` | `Preparing...` |
| `downloading` | `Downloading... {percent}%` |
| `extracting` | `Extracting archive...` |
| `installing` | `Installing and restarting server...` |
| `complete` | `Update installed — server restarted` |
| `error` | `Installation failed` (+ error message) |

### E12. Thicker progress bar

**Change:** `UpdatePanel.module.css` line 110: `height: 3px` → `height: 6px`. Also increase `border-radius: 3px` to match.

### E13. Success and rollback feedback

**After install completes:**
```
✓ Updated to b4912 — server restarted
```
Green text, stays visible until modal closes or user clicks "Check" again.

**After rollback completes:**
```
✓ Rolled back to b4800
```
Same treatment. Currently rollback silently resets to "idle" with no feedback.

**Implementation:** New state `feedbackMessage: string | null`. Set after successful install/rollback. Cleared on next check or modal reopen.

### E14. Asset filename and stale check indicator

**Asset filename:** When update is available, show the asset name below the "Update available" badge:
```
Update available (487 MB)
ik_llama-b4912-abc1234-bin-ubuntu-cudart-cuda-12.8-x64-avx512_vnni.zip
```
Asset name in `versionMeta` style (10px, dimmed, word-break).

**Stale check indicator:** If `lastCheckAt` is older than 24 hours, append a dim `(stale)` label next to the timestamp. Computed client-side:
```typescript
const isStale = meta?.lastCheckAt &&
  Date.now() - new Date(meta.lastCheckAt).getTime() > 24 * 60 * 60 * 1000;
```

---

## Files to Modify

### Backend (2 files)

| File | Changes |
|------|---------|
| `server/src/routes/llamaUpdate.ts` | Add `GET /llama/updates/info` endpoint. Import `detectVariant` from updater, `llamaManager` for binary path. Cache variant after first call. |
| `server/src/services/ikLlamaUpdater.ts` | Export `GITHUB_REPO` constant (currently private). No other backend changes needed. |

### Frontend (3 files)

| File | Changes |
|------|---------|
| `src/components/settings/UpdatePanel.tsx` | Full rewrite. New types for `/info` response. Loading state. GitHub link. Variant row. Confirmation panel. Cancel button. Friendly phases. Success/rollback feedback. Stale indicator. |
| `src/components/settings/UpdatePanel.module.css` | Rework: thicker progress bar, GitHub link styles, confirmation panel styles, feedback message styles. Adjust `versionLabel` min-width for "variant" label. |
| `src/components/layout/RightPanel.tsx` | Change modal `size="sm"` to `size="md"`. |

### Tests (1 file)

| File | Changes |
|------|---------|
| `server/src/services/ikLlamaUpdater.test.ts` | No changes needed — backend changes are minimal (export a constant, add a read-only route). |

---

## New API: `GET /api/llama/updates/info`

### Route implementation (in `llamaUpdate.ts`)

```typescript
import { detectVariant } from "../services/ikLlamaUpdater.js";
import { GITHUB_REPO } from "../services/ikLlamaUpdater.js";

let cachedVariant: BinaryVariant | null = null;

llamaUpdateRoutes.get("/llama/updates/info", async (c) => {
  const { llamaManager } = await import("../services/llamaManager.js");

  if (!cachedVariant) {
    cachedVariant = await detectVariant();
  }

  const binaryPath = llamaManager.binaryPath;
  const managedDir = ikLlamaUpdater.baseDir;
  const managed = binaryPath.startsWith(managedDir);

  return c.json({
    repo: GITHUB_REPO,
    variant: cachedVariant,
    binaryPath,
    managed,
  });
});
```

---

## UI Layout (after rewrite)

```
┌─────────────────────────────────────────────────────┐
│  ik_llama.cpp Updates                          [×]  │
│  github.com/Thireus/ik_llama.cpp            ↗       │
├─────────────────────────────────────────────────────┤
│                                                      │
│  ┌─ Version Info ─────────────────────────────────┐ │
│  │ installed    b4800  abc1234                     │ │
│  │ latest       b4912  def5678          (link ↗)  │ │
│  │ installed at Mar 20, 14:30                      │ │
│  │ binary       llama-server                       │ │
│  │ variant      cuda 12.8 · avx512_vnni            │ │
│  │ last check   Mar 26, 19:24                      │ │
│  └────────────────────────────────────────────────┘ │
│                                                      │
│  ┌─ Update available (487 MB) ────────────────────┐ │
│  │ ik_llama-b4912-...-cuda-12.8-avx512_vnni.zip  │ │
│  └────────────────────────────────────────────────┘ │
│                                                      │
│  [ CHECK ]  [ INSTALL ]  [ ROLLBACK ]               │
│                                                      │
│  ▸ Details                                           │
│                                                      │
└─────────────────────────────────────────────────────┘
```

**During install (after confirmation):**
```
│  Downloading... 67%                                  │
│  ████████████████████░░░░░░░░░░  [ Cancel ]         │
```

**After install:**
```
│  ✓ Updated to b4912 — server restarted              │
│  [ CHECK ]                                           │
```

---

## State Machine

```
         ┌─────────┐
         │ loading  │  (mount: fetch /info + /check)
         └────┬────┘
              │ both complete
              ▼
         ┌─────────┐
    ┌───→│  idle    │◄──── rollback success
    │    └────┬────┘◄──── cancel (checking/downloading)
    │         │ click Install
    │         ▼
    │    ┌──────────┐
    │    │ confirm  │  (inline confirmation panel)
    │    └────┬────┘
    │         │ click "Install now"
    │         ▼
    │    ┌──────────┐
    │    │ checking │──→ downloading ──→ extracting ──→ installing
    │    └──────────┘                                      │
    │                                                      ▼
    │                                              ┌──────────┐
    │                                              │ complete  │
    │                                              └──────────┘
    │                                              ┌──────────┐
    └──────────────────────────────────────────────│  error    │
                                                   └──────────┘
```

States: `loading`, `idle`, `confirm`, `checking`, `downloading`, `extracting`, `installing`, `complete`, `error`.

---

## Implementation Order

1. **Backend:** Export `GITHUB_REPO`, add `GET /info` endpoint (10 min)
2. **RightPanel:** Change modal size to "md" (1 min)
3. **UpdatePanel rewrite:** Loading state → version table with all new rows → controls (30 min)
4. **Confirmation panel:** Inline replace of controls bar (10 min)
5. **Install progress:** Friendly phases + thicker bar + cancel button (10 min)
6. **Feedback:** Success/rollback messages (5 min)
7. **CSS:** All new styles (10 min)
8. **Type check + smoke test** (5 min)

**Total estimate:** ~80 min of focused implementation.

---

## Non-Goals

- **Release notes/changelog display**: GitHub API doesn't reliably provide structured changelogs for this repo. Linking to the release page is sufficient.
- **Auto-update on startup**: Too risky. Updates should always be user-initiated.
- **Multiple concurrent installs**: The backend mutex already prevents this. The UI just needs to reflect it.
- **Download speed display**: The SSE progress events only send `percent`, not bytes/second. Would require backend changes to the download loop. Not worth the complexity.
