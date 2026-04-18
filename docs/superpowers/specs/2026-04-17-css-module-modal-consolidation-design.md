# CSS Module Modal Consolidation — Design Spec

**Date:** 2026-04-17
**Scope:** Frontend-only refactor. Phase 1 (shared-styles foundation) + Phase 2a (migrate `ModalPortal` consumers to library `<Modal>`).
**Status:** Design — awaiting user review.

---

## 1. Context

The `src/components/` tree contains 51 `*.module.css` files totalling ~10,634 lines and 1,092 class definitions. An audit (2026-04-17) surfaced material duplication, particularly around modal scaffolding. This spec defines a focused, checkpointed refactor to remove that duplication using already-available primitives in `@bonobo/ui@0.7.8`.

This work runs concurrently with another active session that is editing **backend code only** (`server/`). The plan is structured so each section ends in a working, committable state, allowing pause/resume around the other session without conflict.

### 1.1 Audit findings (evidence)

| Pattern | Occurrences | Notes |
|---|---|---|
| `.modal`, `.modalHeader`, `.modalTitle`, `.modalClose`, `.modalBody`, `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnPrimary` | 10 sites each | Hand-rolled modal scaffold, near-identical across files |
| `@keyframes modalSlideIn` | 8 copies | Identical animation |
| `@keyframes modalFadeIn` | 7 copies | Identical animation |
| `var(--bonobo-color-dimmed)` references | 194 | Color tokens are well-adopted |
| `var(--bonobo-spacing-*)` references | ~0 | Spacing tokens are not adopted; raw px everywhere (deferred to Phase 3) |
| `font-size: 10px` / `9px` / `11px` | 88 / 75 / 75 | Magic numbers (deferred to Phase 3) |

### 1.2 Library state (`@bonobo/ui@0.7.8`)

The library exports both `Modal` and `ModalPortal`:

```ts
Modal({ opened, onClose, title, children, size, withCloseButton,
        radius, centered, classNames: { body? } })
ModalPortal({ open, onClose, children })  // low-level portal, no chrome
```

Six sites already use `<Modal>` (`ScreenshotsView`, `ProfilesModal`, `SpeedTestModal`, `HFCreatePresetModal`, `RightPanel`, `KnowledgeView`) — they get scaffold styling for free. Eight component files use `<ModalPortal>` and hand-roll their own scaffold (containing 9 distinct modals — `ChatTabBar` has 2); one site (`CreateProjectModal`) uses raw `<div>` with its own overlay class. **Migration targets: 10 modals across 9 component files.**

Verified ModalPortal counts:

| File | ModalPortal instances |
|---|---|
| `chat/ChatTabBar.tsx` | 2 (clear-confirm, delete) |
| `chat/AddToProjectMenu.tsx` | 1 |
| `chat/FloatingChatWindow.tsx` | 1 |
| `settings/McpServerSettings.tsx` | 1 |
| `settings/CliToolSettings.tsx` | 1 |
| `settings/InfrastructureSettings.tsx` | 1 |
| `settings/EnvironmentSettings.tsx` | 1 |
| `settings/ExternalSourceSettings.tsx` | 1 |
| `projects/CreateProjectModal.tsx` | 0 (uses raw `<div modalOverlay>`) |

### 1.3 Library `<Button>` props

```ts
ButtonProps {
  variant?: 'filled' | 'outline' | 'ghost' | 'subtle' | 'light' | 'default'
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'compact-xs' | 'compact-sm'
  leftSection?, mt?, radius?, fullWidth?, loading?
}
```

Sufficient for footer Cancel/Primary patterns. Destructive (red) styling may need an inline `style={{ background: 'var(--bonobo-color-red-6)' }}` if no `color` prop is exposed — verified during the first delete-confirm migration.

---

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | **Standardize on library `<Button>`** for migrated modal footers | Matches `ProfilesModal` precedent; deletes the most CSS; reduces drift. Visual change is acceptable. |
| D2 | **Checkpoint sections** (each section ends green and committable) | Allows pause/resume around the other session; minimizes blast radius of any single mistake. |
| D3 | **Lightweight verification per section, full e2e at cluster end** | `bun run test:e2e` after every section is overkill for class-rename changes; cluster gates catch cross-component regressions. |
| D4 | **Inline-delete dead CSS within the same section that migrates the JSX** | Each section is atomic; no orphan-CSS sweep section needed; typecheck/runtime errors surface escapes immediately. |
| D5 | **Risk-ascending section order** (smallest pilot first, weirdest last) | Each section is comparable to the prior one; surprises surface early. |
| D6 | **No new dependencies, no `bun.lock` change, no backend touch** | Zero conflict surface with the other session. |

---

## 3. Architecture

### 3.1 New files

```
src/styles/
  README.md                  ← scope, import patterns, what belongs here vs co-located
  animations.module.css      ← canonical .slideIn, .fadeIn, .pulse, .spin
  utilities.module.css       ← .empty (empty-state placeholder), .scrollbar
  modalActions.module.css    ← .actions (flex row layout for footer buttons)
```

`modalActions.module.css` contains only the footer row layout (`display: flex; justify-content: flex-end; gap: 6px; padding: 0 14px 14px;`). Buttons themselves are `<Button>` from `@bonobo/ui`.

### 3.2 Modified files

Nine modal-bearing component files plus their co-located `.module.css` files. Per-site `.module.css` files are not deleted — they continue to hold component-specific (non-modal) styling. Only modal-scaffold class blocks are removed.

### 3.3 Naming and import conventions

- Singular, lowercase, intent-named filenames (`animations` not `anim`)
- Consumers alias the import to avoid collision with per-site classes:

```ts
import classes from "./AddToProjectMenu.module.css";
import anim from "../../styles/animations.module.css";
import actions from "../../styles/modalActions.module.css";
```

### 3.4 No-touch surface

- `bun.lock`, `package.json` — no dep changes
- `server/` — backend untouched
- Existing `<Modal>` consumers (6 sites) — already correct, not touched
- `src/index.css`, `src/components/chat/codeBlockOverrides.css` — global library overrides, not in scope

---

## 4. Migration pattern (uniform per section)

Applied identically in §2, §3, §5, §6, §8.

**Before:**
```tsx
<ModalPortal open onClose={onClose}>
  <div className={classes.modal}>
    <div className={classes.modalHeader}>
      <span className={classes.modalTitle}>Title</span>
      <button className={classes.modalClose} onClick={onClose}><IconX size={12} /></button>
    </div>
    <Scrollbar className={classes.modalBody}>{children}</Scrollbar>
    <div className={classes.modalActions}>
      <button className={classes.modalBtnCancel} onClick={onClose}>Cancel</button>
      <button className={classes.modalBtnPrimary} onClick={handleSubmit}>Save</button>
    </div>
  </div>
</ModalPortal>
```

**After:**
```tsx
import { Modal, Button } from "@bonobo/ui";
import actions from "../../styles/modalActions.module.css";

<Modal opened onClose={onClose} title="Title" size="md">
  <div className={classes.body}>{children}</div>
  <div className={actions.actions}>
    <Button variant="subtle" onClick={onClose}>Cancel</Button>
    <Button variant="filled" onClick={handleSubmit} loading={submitting}>Save</Button>
  </div>
</Modal>
```

**Per-site CSS deletions:**
- `.modal`, `.modalOverlay`, `.modalHeader`, `.modalTitle`, `.modalClose`
- `.modalBody` (or rename retained body content classes to neutral names)
- `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnPrimary`, `.modalBtnDanger` (where present)
- `@keyframes modalSlideIn`, `@keyframes modalFadeIn`

**Button variant mapping:**

| Old class | New element |
|---|---|
| `<button modalBtnCancel>` | `<Button variant="subtle">` |
| `<button modalBtnPrimary>` | `<Button variant="filled">` |
| `<button modalBtnDanger>` | `<Button variant="filled" style={{ background: 'var(--bonobo-color-red-9)', borderColor: 'var(--bonobo-color-red-9)' }}>` (verified pattern; replace with `color="red"` if `<Button>` exposes one) |

**Imports to drop:** `ModalPortal` from `@bonobo/ui` (in the 8 sites that switch).

---

## 5. Section breakdown

| § | Name | Files touched | ≈ Lines added | ≈ Lines removed | Verify |
|---|---|---|---|---|---|
| 1 | **Foundation only** | New: `src/styles/{README,animations,utilities,modalActions}.module.css` (~120 lines). No site migrations — these files are additive and validated by typecheck only | ~120 | 0 | typecheck (vite picks up new files but they're unused) |
| 2 | **Pilot modal** | `chat/ChatTabBar.tsx` (clear-confirm only, lines ~641-688) + relevant `.module.css` blocks | ~5 | ~80 | typecheck + manual: "Clear all conversations" button |
| 3 | **Chat cluster** | `chat/AddToProjectMenu.{tsx,module.css}`; `chat/ChatTabBar.tsx` (delete modal, ~690-724) + remaining CSS; `chat/FloatingChatWindow.tsx` (delete modal, ~390-412) + `.module.css` | ~30 | ~250 | typecheck + manual: each modal opens & functions |
| 4 | **🚦 Cluster e2e gate (chat)** | none | 0 | 0 | `bun run test:e2e` — full suite. Resolve any failure before §5 |
| 5 | **Settings cluster A** | `settings/McpServerSettings.{tsx,module.css}`; `settings/CliToolSettings.{tsx,module.css}` | ~20 | ~140 | typecheck + manual: settings drawer → MCP servers, CLI tools |
| 6 | **Settings cluster B** | `settings/InfrastructureSettings.{tsx,module.css}`; `settings/EnvironmentSettings.{tsx,module.css}`; `settings/ExternalSourceSettings.{tsx,module.css}` | ~30 | ~210 | typecheck + manual: each settings panel |
| 7 | **🚦 Cluster e2e gate (settings)** | none | 0 | 0 | `bun run test:e2e` |
| 8 | **Projects modal + final sweep** | `projects/CreateProjectModal.{tsx,module.css}`; cross-file `grep` for orphaned `modalSlideIn` / `modalFadeIn` / `modalOverlay` references | ~10 | ~100 | typecheck + `bun run test:e2e` + manual: projects view → create new project |

**Estimated totals:** +215 lines added, −795 lines removed → **net −580 lines**.

---

## 6. Verification & rollback

### 6.1 Per-section verification (lightweight)
1. `cd src && bun run typecheck` — must be green
2. `bun run dev` (if not already up); manually open touched modal(s); verify open, close, ESC, click-outside, Cancel, primary action
3. Eyeball the diff for any class still referenced after CSS deletion (typecheck catches static refs; audit found no dynamic refs)
4. Commit. Suggested message format:
   `style(css): migrate <site> to library Modal`

### 6.2 Cluster e2e gates (§4 and §7)
- `bun run test:e2e` (Playwright)
- One retry on flake; real failure halts progression — fix or revert before next section
- If e2e suite is broken/missing, fall back to manual smoke of every modal in the just-completed cluster (file separate issue, do not block this work)

### 6.3 Rollback
- Each section is one (or a small atomic group of) commit(s)
- `git revert <sha>` rolls back exactly that section
- `src/styles/` files are additive in §1 and remain harmless even if a later section is reverted
- A reverted section does not block future sections

### 6.4 Pause-resume safety
- After any committed section, dev/build/typecheck all pass
- WIP can be `git stash`ed before context-switching; pop on resume
- Backend session never touches frontend → no merge conflicts on resume

---

## 7. Risks & mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Library `<Modal>` visual differs from current per-site (animation, padding, z-index) | Medium | §2's pilot is the visual canary. Adjust with `classNames.body` overrides before scaling out |
| `<Button variant="filled">` doesn't match destructive red for delete confirms | Medium | Verify `<Button>` color/style support on first delete site (`ChatTabBar` delete in §3); fall back to inline `style={{ background: 'var(--bonobo-color-red-6)' }}` |
| Sites with custom header content (search box, rename input) | Low | `Modal` accepts `title={ReactNode}` — pass JSX |
| `Scrollbar` wrapper inside `<Modal>` causes double scroll | Low | Drop `Scrollbar` wrapper if observed; `Modal` body handles overflow |
| Class deleted but still referenced via dynamic key | Very low | Audit found no dynamic class lookups in target sites. Typecheck + runtime error catches escapes in dev |
| `bun run test:e2e` broken or slow | Unknown | Verify on first run (§4); fall back to manual cluster smoke if broken; file separate issue |
| `CreateProjectModal` (§8) uses raw `<div modalOverlay>` rather than `ModalPortal` — likely needs more JSX rework | Medium | Saved for last (§8); migration pattern well-rehearsed by then |

---

## 8. Success criteria

**Whole-project done:**
- [ ] All 8 sections committed
- [ ] `src/styles/{README,animations,utilities,modalActions}.module.css` exist with documented purpose
- [ ] All 10 listed modals (across 9 component files) use `<Modal>` from `@bonobo/ui` (no `ModalPortal` + hand-rolled scaffold remaining for these sites)
- [ ] Per-site CSS files no longer contain: `.modal`, `.modalHeader`, `.modalTitle`, `.modalClose`, `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnPrimary`, `.modalBtnDanger`, `.modalOverlay`, `@keyframes modalSlideIn`, `@keyframes modalFadeIn`
- [ ] Footer buttons use `<Button>` from `@bonobo/ui`
- [ ] Net diff: ≥500 lines removed (estimate −580)
- [ ] `bun run typecheck` green
- [ ] `bun run test:e2e` green
- [ ] No visual regressions in any of the 10 modals (manual confirmation per cluster)

**Per-section done:**
- Typecheck green
- Modal manually verified in dev
- Section commit on working branch
- Working tree clean

---

## 9. Coordination with other active session

- The other session is **backend-only** (`server/`) — confirmed safe at the file level
- No `bun.lock` / `package.json` changes in this work
- Both sessions can use the same dev server (only one frontend process needed)
- Same-branch commits: standard `git pull --rebase` handles it (no overlapping files)
- Optional isolation: do this work on a branch (e.g. `css/modal-consolidation`) and merge to `main` between sections or at end

---

## 10. Out of scope

The following are tracked as separate follow-up work and explicitly **not** addressed here:

- **Phase 2b** — propose `Modal.Actions` subcomponent to `@bonobo/ui` repo (cross-repo coordination)
- **Phase 3** — spacing/font-size token codemod (`px` → `var(--bonobo-spacing-*)`)
- **Phase 4** — mega-file split (`ModelPanel.module.css` 971 lines, `ProjectsView.module.css` 628 lines, `ChatTabBar.module.css` 505 lines)
- **Phase 5** — stylelint guardrails to prevent regression
- The 6 sites already using `<Modal>` (`ProfilesModal`, `SpeedTestModal`, `HFCreatePresetModal`, `RightPanel`, `KnowledgeView`, `ScreenshotsView`) — no change needed
- `src/index.css` and `src/components/chat/codeBlockOverrides.css` — global library overrides, not per-component CSS modules
- Backend (`server/`) — entirely untouched

---

## Next step

After user review of this spec, invoke the `writing-plans` skill to produce the implementation plan.
