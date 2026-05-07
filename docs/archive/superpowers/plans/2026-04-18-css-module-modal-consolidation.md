# CSS Module Modal Consolidation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consolidate hand-rolled modal scaffolds across 9 frontend component files (10 modal instances) onto the `<Modal>` primitive from `@bonobo/ui@0.7.8`, removing ~580 net lines of duplicated CSS.

**Architecture:** 8 checkpoint sections, each ending in a typecheck-green committable state. A new `src/styles/` shared layer holds canonical animations/utilities/modal-row-layout. Per-site `.module.css` files retain non-modal classes; only modal-scaffold blocks are deleted inline within the same section that migrates the JSX. Risk-ascending order: smallest pilot (`ChatTabBar` clear-confirm) first, weirdest site (`CreateProjectModal` — raw `<div>` overlay pattern) last.

**Tech Stack:** React 19, `@bonobo/ui@0.7.8` (already installed, exports `Modal`, `Button`), Vite 6, Bun, Playwright (e2e). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-04-17-css-module-modal-consolidation-design.md`

**Coordination note:** Another active session is editing backend code only (`server/`). No frontend file conflicts. No `bun.lock` / `package.json` changes in this plan.

**Typecheck baseline (2026-04-18):** `bun run typecheck` has pre-existing errors in `src/components/settings/ProfilesFooter.tsx` (untracked file: `IconSettings` not imported, `IconPalette` declared but unused). These are unrelated to this work. Subagents should treat typecheck as PASS if the only failures are in `ProfilesFooter.tsx`.

**Danger-button pattern (added during §2 review):** §1 was extended to add `.dangerButton` to `src/styles/modalActions.module.css` so the 3 destructive-confirm sites (ChatTabBar clear, ChatTabBar delete, FloatingChatWindow delete) use a shared class instead of repeated inline styles. Use `<Button variant="filled" className={actions.dangerButton}>` for destructive confirms — never inline `style={{ background: 'var(--bonobo-color-red-9)' ... }}`.

---

## File Structure

### New files (added in §1)

| Path | Responsibility |
|---|---|
| `src/styles/README.md` | Documents what belongs in `src/styles/` (truly shared cross-component CSS) vs what stays co-located (component-specific styling) |
| `src/styles/animations.module.css` | Canonical keyframes: `slideIn`, `fadeIn`, `pulse`, `spin`. Replaces 8 copies of `modalSlideIn`, 7 of `modalFadeIn`, plus other incidental dupes |
| `src/styles/utilities.module.css` | Reusable utility classes: `empty` (empty-state placeholder, replaces 12 copies), `scrollbar` (consistent webkit/firefox scrollbar styling) |
| `src/styles/modalActions.module.css` | Footer button row layout only: `actions` class (flex, gap, padding). Buttons themselves are `<Button>` from `@bonobo/ui` |

### Modified files (across §2-§8)

Per-site `.module.css` files lose modal-scaffold class blocks. Per-site `.tsx` files swap `<ModalPortal>`+scaffold for `<Modal>`+`<Button>`. Files affected:

- `src/components/chat/ChatTabBar.{tsx,module.css}` (2 modals: clear-confirm, delete)
- `src/components/chat/AddToProjectMenu.{tsx,module.css}`
- `src/components/chat/FloatingChatWindow.{tsx,module.css}`
- `src/components/settings/McpServerSettings.{tsx,module.css}`
- `src/components/settings/CliToolSettings.{tsx,module.css}`
- `src/components/settings/InfrastructureSettings.{tsx,module.css}`
- `src/components/settings/EnvironmentSettings.{tsx,module.css}`
- `src/components/settings/ExternalSourceSettings.{tsx,module.css}`
- `src/components/projects/CreateProjectModal.{tsx,module.css}` (uses raw `<div modalOverlay>`, not `ModalPortal`)

### Untouched (deliberately)

- `bun.lock`, `package.json` — no dep changes
- `server/` — backend untouched, prevents conflict with other session
- 6 sites already on `<Modal>`: `ScreenshotsView`, `ProfilesModal`, `SpeedTestModal`, `HFCreatePresetModal`, `RightPanel`, `KnowledgeView`
- `src/index.css`, `src/components/chat/codeBlockOverrides.css` — global library overrides, separate concern

---

# Section 1: Foundation

Adds the shared layer. Files are additive; nothing imports them yet. Validates by typecheck only.

### Task 1.1: Create `src/styles/README.md`

**Files:**
- Create: `src/styles/README.md`

- [ ] **Step 1: Write the file**

```markdown
# src/styles/

Shared CSS modules for cross-component patterns. Files here are imported by multiple components; component-specific styling stays co-located in `src/components/<area>/<Component>.module.css`.

## Files

| File | Use when |
|---|---|
| `animations.module.css` | You need a slide-in, fade-in, pulse, or spin animation. Don't define new local `@keyframes` for these. |
| `utilities.module.css` | You need an empty-state placeholder or consistent scrollbar styling. |
| `modalActions.module.css` | You're rendering a modal footer button row (used with `<Modal>` + `<Button>` from `@bonobo/ui`). |

## Import pattern

Always alias to avoid collision with component-local class names:

```ts
import classes from "./MyComponent.module.css";
import anim from "../../styles/animations.module.css";
import actions from "../../styles/modalActions.module.css";
```

## What does NOT belong here

- Component-specific styling (header layout for one component, etc.)
- Theme tokens (those live in `@bonobo/ui` and `src/index.css`)
- Library overrides (those live in `src/index.css`)
- One-off animations used by a single component
```

- [ ] **Step 2: Commit**

```bash
git add src/styles/README.md
git commit -m "style(css): add src/styles/README documenting shared layer"
```

### Task 1.2: Create `src/styles/animations.module.css`

**Files:**
- Create: `src/styles/animations.module.css`

- [ ] **Step 1: Write the file**

```css
/* Canonical animations shared across components. Use these instead of
   redeclaring @keyframes per file. */

.slideIn {
  animation: slideIn 120ms ease-out;
}

.fadeIn {
  animation: fadeIn 120ms ease-out;
}

.pulse {
  animation: pulse 1.2s ease-in-out infinite;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes slideIn {
  from { opacity: 0; transform: translateY(-8px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/styles/animations.module.css
git commit -m "style(css): add canonical animations.module.css"
```

### Task 1.3: Create `src/styles/utilities.module.css`

**Files:**
- Create: `src/styles/utilities.module.css`

- [ ] **Step 1: Write the file**

```css
/* Reusable utility classes shared across components. */

/* Empty-state placeholder (replaces 12 per-file copies of .empty / .emptyNote etc.) */
.empty {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--bonobo-color-dimmed);
  padding: 8px 0;
  text-align: center;
}

/* Consistent webkit/firefox scrollbar styling. Apply to overflow containers. */
.scrollbar {
  scrollbar-width: thin;
  scrollbar-color: var(--bonobo-color-dark-4) transparent;
}

.scrollbar::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.scrollbar::-webkit-scrollbar-thumb {
  background: var(--bonobo-color-dark-4);
  border-radius: 0;
}

.scrollbar::-webkit-scrollbar-thumb:hover {
  background: var(--bonobo-color-dark-3);
}
```

- [ ] **Step 2: Commit**

```bash
git add src/styles/utilities.module.css
git commit -m "style(css): add utilities.module.css (empty, scrollbar)"
```

### Task 1.4: Create `src/styles/modalActions.module.css`

**Files:**
- Create: `src/styles/modalActions.module.css`

- [ ] **Step 1: Write the file**

```css
/* Modal footer button row layout. Use with <Modal> + <Button> from @bonobo/ui.
   Buttons themselves are <Button>, not styled here.
   Extracted from per-site .modalActions blocks (10 sites, identical layout). */

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 0 14px 14px;
}
```

- [ ] **Step 2: Commit**

```bash
git add src/styles/modalActions.module.css
git commit -m "style(css): add modalActions.module.css (footer row layout)"
```

### Task 1.5: Verify typecheck

- [ ] **Step 1: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

Expected: PASS. The new CSS files are unreferenced — vite picks them up but they don't affect TypeScript.

- [ ] **Step 2: If failing, investigate**

A failure here means an unrelated typecheck error pre-existed. Either fix it (if trivial) or stash and resume. Do not proceed to §2 with a red typecheck.

---

# Section 2: Pilot modal (ChatTabBar clear-confirm)

The first real migration. Validates the entire pattern: `<Modal>` swap, `<Button>` swap, `modalActions` import, dead-CSS deletion, danger-button styling.

**Files:**
- Modify: `src/components/chat/ChatTabBar.tsx` (lines 19, 641-688)
- Modify: `src/components/chat/ChatTabBar.module.css` (delete modal scaffold blocks, leave list/warning content classes)

### Task 2.1: Read current state

- [ ] **Step 1: Confirm the modal block to migrate**

```bash
sed -n '641,688p' /home/ishevchenko/bonobo-terminal/src/components/chat/ChatTabBar.tsx
```

Expected: starts with `<ModalPortal open={clearModalOpen} ...>`, ends with `</ModalPortal>`. Title = "Delete all chats". Body has a warning + scrollable list. Footer has Cancel + Danger ("Delete all").

- [ ] **Step 2: Identify CSS classes referenced in this modal**

The block uses these classes from `ChatTabBar.module.css`: `modal`, `modalHeader`, `modalTitle`, `modalClose`, `modalBody`, `modalWarning`, `modalList`, `modalListRow`, `modalListTitle`, `modalListMeta`, `modalActions`, `modalBtnCancel`, `modalBtnDanger`. The §2 delete modal (lines 690-724) reuses `modal`, `modalHeader`, `modalTitle`, `modalClose`, `modalBody`, `modalWarning`, `modalActions`, `modalBtnCancel`, `modalBtnDanger`. **Do NOT delete shared classes yet** — they're still used by the second modal until §3 migrates it.

### Task 2.2: Update imports

**Files:**
- Modify: `src/components/chat/ChatTabBar.tsx` line 19

- [ ] **Step 1: Replace the `@bonobo/ui` import on line 19**

Find:
```tsx
import { ModalPortal, Scrollbar } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button, Scrollbar } from "@bonobo/ui";
```

(`Scrollbar` is still needed for the list inside the modal body. `ModalPortal` is no longer needed by §2 but is still used by the §3 delete modal — keep `ModalPortal` until §3 removes the second usage. Update to:)

```tsx
import { Modal, ModalPortal, Button, Scrollbar } from "@bonobo/ui";
```

- [ ] **Step 2: Add the modalActions import**

After the `import classes from "./ChatTabBar.module.css";` line (line 23), add:

```tsx
import actions from "../../styles/modalActions.module.css";
```

### Task 2.3: Replace the JSX

**Files:**
- Modify: `src/components/chat/ChatTabBar.tsx` lines 641-688

- [ ] **Step 1: Replace the entire `<ModalPortal>` block (lines 641-688) with:**

```tsx
      <Modal
        opened={clearModalOpen}
        onClose={() => setClearModalOpen(false)}
        title="Delete all chats"
        size="md"
      >
        <div className={classes.modalBody}>
          <div className={classes.modalWarning}>
            This will permanently delete all {conversations.length} conversation{conversations.length !== 1 ? "s" : ""}. This action cannot be undone.
          </div>
          <Scrollbar className={classes.modalList} style={{ height: "auto" }}>
            {conversations.map((conv) => (
              <div key={conv.id} className={classes.modalListRow}>
                <span className={classes.modalListTitle}>{conv.title || "Untitled"}</span>
                <span className={classes.modalListMeta}>
                  {conv.messages.length} msg{conv.messages.length !== 1 ? "s" : ""}
                </span>
              </div>
            ))}
          </Scrollbar>
        </div>
        <div className={actions.actions}>
          <Button variant="subtle" onClick={() => setClearModalOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="filled"
            style={{
              background: "var(--bonobo-color-red-9)",
              borderColor: "var(--bonobo-color-red-9)",
              color: "#fff",
            }}
            onClick={() => {
              clearAllConversations();
              setClearModalOpen(false);
            }}
          >
            Delete all
          </Button>
        </div>
      </Modal>
```

Note the changes:
- `<ModalPortal open=…>` → `<Modal opened=… title="Delete all chats" size="md">`
- Removed the wrapping `<div className={classes.modal}>` — `<Modal>` provides it
- Removed `<div className={classes.modalHeader}>` + title + close button — `<Modal>` provides title and close
- Kept `<div className={classes.modalBody}>` (custom padding/layout) and inner content classes (`modalWarning`, `modalList*`)
- Replaced `<button className={classes.modalBtnCancel}>` with `<Button variant="subtle">`
- Replaced `<button className={classes.modalBtnDanger}>` with `<Button variant="filled" style={{ red }}>`
- Replaced `<div className={classes.modalActions}>` with `<div className={actions.actions}>`

### Task 2.4: Verify typecheck

- [ ] **Step 1: Run typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

Expected: PASS. If a class reference is unresolved, TypeScript will surface it. The `modalHeader`, `modalTitle`, `modalClose` references are removed from JSX but still exist in the CSS (used by §3 delete modal) — that's fine.

### Task 2.5: Manual smoke test

- [ ] **Step 1: Start the dev server (if not running)**

```bash
cd /home/ishevchenko/bonobo-terminal && bun run dev
```

- [ ] **Step 2: Verify the modal**

In the app, click the chat tab bar's "Clear all" trash icon. The "Delete all chats" modal should:
- Open with a fade/slide animation
- Show title "Delete all chats" with a close (X) button in the header (provided by `<Modal>`)
- Show the warning text and scrollable conversation list
- Show "Cancel" (subtle) and "Delete all" (red) buttons in the footer
- Close on ESC, click-outside, X, or Cancel
- Actually delete conversations on "Delete all" click

If visually broken (wrong padding, scroll, button colors): adjust `classNames.body` on `<Modal>` or the inline button styles before committing.

### Task 2.6: Commit

- [ ] **Step 1: Commit**

```bash
git add src/components/chat/ChatTabBar.tsx
git commit -m "style(css): migrate ChatTabBar clear-confirm to library Modal"
```

Note: CSS deletions for shared classes (`modal`, `modalHeader`, etc.) are deferred until §3 migrates the second modal. The `modalWarning`/`modalList*` content classes stay (still used).

---

# Section 3: Chat cluster (3 modals)

Migrates: `AddToProjectMenu`, `ChatTabBar` delete (the second modal), `FloatingChatWindow`. After this section, all chat-area modals use `<Modal>`, and ChatTabBar's CSS file can have all modal-scaffold classes deleted (no remaining users).

### Task 3.1: Migrate `AddToProjectMenu.tsx`

**Files:**
- Modify: `src/components/chat/AddToProjectMenu.tsx` (lines 11, 343-422)
- Modify: `src/components/chat/AddToProjectMenu.module.css` (delete modal scaffold + keyframes)

- [ ] **Step 1: Update imports (line 11)**

Find:
```tsx
import { ModalPortal, Scrollbar } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button, Scrollbar } from "@bonobo/ui";
```

After the `import classes from "./AddToProjectMenu.module.css";` line, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the JSX (lines 343-422)**

Find the entire `<ModalPortal open onClose={onClose}>` block and replace with:

```tsx
    <Modal opened onClose={onClose} title={`Add to "${project.name}"`} size="md">
      <Scrollbar className={classes.modalBody} style={{ height: "auto" }}>
        {!hasArtifacts && (
          <div className={classes.emptyNote}>
            No files or scripts found in this conversation. The conversation will be linked to the project.
          </div>
        )}

        {files.length > 0 && (
          <>
            <div className={classes.sectionLabel}>Files ({files.filter((f) => f.checked).length}/{files.length})</div>
            <div className={classes.artifactList}>
              {files.map((f, i) => (
                <div
                  key={f.path}
                  className={classes.artifactRow}
                  onClick={() => toggleFile(i)}
                >
                  <span className={classes.artifactCheck} data-checked={f.checked || undefined}>
                    {f.checked && <IconCheck size={10} />}
                  </span>
                  <span className={classes.artifactName} title={f.path}>{f.path}</span>
                  <span className={classes.artifactMeta}>{f.sourceTool}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {scripts.length > 0 && (
          <>
            <div className={classes.sectionLabel}>Scripts ({scripts.filter((s) => s.checked).length}/{scripts.length})</div>
            <div className={classes.artifactList}>
              {scripts.map((s, i) => (
                <div
                  key={`${s.sourceTool}-${i}`}
                  className={classes.artifactRow}
                  onClick={() => toggleScript(i)}
                >
                  <span className={classes.artifactCheck} data-checked={s.checked || undefined}>
                    {s.checked && <IconCheck size={10} />}
                  </span>
                  <span className={classes.artifactName} title={s.name}>{s.name}</span>
                  <span className={classes.artifactMeta}>{s.language}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Scrollbar>

      <div className={actions.actions}>
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button
          variant="filled"
          onClick={handleSubmit}
          loading={submitting}
        >
          {hasArtifacts ? `Add${checkedCount > 0 ? ` (${checkedCount})` : ""}` : "Link"}
        </Button>
      </div>
    </Modal>
```

(Note: `submitting ? "Adding..."` becomes `loading={submitting}` — the library Button shows a spinner when loading is true.)

- [ ] **Step 3: Delete dead CSS classes from `AddToProjectMenu.module.css`**

Open `src/components/chat/AddToProjectMenu.module.css`. Delete these blocks (and only these blocks — keep all submenu/artifact/etc. classes):

- `.modal { … }` (lines ~89-101)
- `@keyframes modalSlideIn { … }` (lines ~103-106)
- `.modalHeader { … }` (lines ~108-114)
- `.modalTitle { … }` (lines ~116-123)
- `.modalClose { … }` (lines ~125-145)
- `.modalActions { … }` (lines ~236-241)
- `.modalBtn { … }` (lines ~243-253)
- `.modalBtnCancel { … }` (lines ~255-267)
- `.modalBtnPrimary { … }` (lines ~269-284)

Keep: `.submenu*`, `.modalBody` (custom padding kept on the inner div), `.sectionLabel`, `.artifactList`, `.artifactRow`, `.artifactCheck`, `.artifactName`, `.artifactMeta`, `.emptyNote`.

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

Expected: PASS.

- [ ] **Step 5: Smoke test**

In the app, with an existing project, right-click a conversation → "Add to project" → pick a project. The artifact selection modal opens. Verify open/close/Cancel/Add behavior matches before.

- [ ] **Step 6: Commit**

```bash
git add src/components/chat/AddToProjectMenu.tsx src/components/chat/AddToProjectMenu.module.css
git commit -m "style(css): migrate AddToProjectMenu to library Modal"
```

### Task 3.2: Migrate `ChatTabBar.tsx` delete modal (the second `<ModalPortal>`)

**Files:**
- Modify: `src/components/chat/ChatTabBar.tsx` (lines 690-724)
- Modify: `src/components/chat/ChatTabBar.module.css` (delete all remaining modal scaffold classes, since both modals are now migrated)

- [ ] **Step 1: Replace the JSX (lines 690-724)**

Find the second `<ModalPortal open={deleteTarget !== null} ...>` block and replace with:

```tsx
      <Modal
        opened={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete chat"
        size="md"
      >
        <div className={classes.modalBody}>
          <div className={classes.modalWarning}>
            Delete "{conversations.find((c) => c.id === deleteTarget)?.title || "Untitled"}"? This action cannot be undone.
          </div>
        </div>
        <div className={actions.actions}>
          <Button variant="subtle" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="filled"
            style={{
              background: "var(--bonobo-color-red-9)",
              borderColor: "var(--bonobo-color-red-9)",
              color: "#fff",
            }}
            onClick={handleConfirmDelete}
          >
            Delete
          </Button>
        </div>
      </Modal>
```

- [ ] **Step 2: Drop `ModalPortal` from the import (line 19)**

Find:
```tsx
import { Modal, ModalPortal, Button, Scrollbar } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button, Scrollbar } from "@bonobo/ui";
```

- [ ] **Step 3: Delete dead CSS classes from `ChatTabBar.module.css`**

Open `src/components/chat/ChatTabBar.module.css`. Delete these blocks:

- `.modal { … }` and its `@keyframes modalSlideIn { … }`
- `.modalHeader { … }`
- `.modalTitle { … }`
- `.modalClose { … }`
- `.modalActions { … }`
- `.modalBtn { … }`
- `.modalBtnCancel { … }`
- `.modalBtnDanger { … }`
- (`.modalOverlay` if present)

Keep: `.modalBody`, `.modalWarning`, `.modalList*` (still used for content layout inside the migrated modals).

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

Expected: PASS.

- [ ] **Step 5: Smoke test**

In the app, right-click a chat tab → "Delete". The "Delete chat" modal opens. Verify Cancel and Delete behavior. Then verify the "Clear all chats" modal from §2 still works (regression check).

- [ ] **Step 6: Commit**

```bash
git add src/components/chat/ChatTabBar.tsx src/components/chat/ChatTabBar.module.css
git commit -m "style(css): migrate ChatTabBar delete modal + remove dead modal CSS"
```

### Task 3.3: Migrate `FloatingChatWindow.tsx`

**Files:**
- Modify: `src/components/chat/FloatingChatWindow.tsx` (line 15, lines 390-412)
- Modify: `src/components/chat/FloatingChatWindow.module.css` (delete modal scaffold)

- [ ] **Step 1: Update imports (line 15)**

Find:
```tsx
import { FloatingWindow, ModalPortal } from "@bonobo/ui";
```

Replace with:
```tsx
import { FloatingWindow, Modal, Button } from "@bonobo/ui";
```

After the `import classes from "./FloatingChatWindow.module.css";` line, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the JSX (lines 390-412)**

Find the `<ModalPortal open={deleteOpen} ...>` block and replace with:

```tsx
      <Modal
        opened={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete chat"
        size="md"
      >
        <div className={classes.modalBody}>
          <div className={classes.modalWarning}>
            {/* Preserve the existing warning text from the current JSX —
                copy it verbatim from the lines between the opened
                <div className={classes.modalBody}> and the actions row */}
          </div>
        </div>
        <div className={actions.actions}>
          <Button variant="subtle" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="filled"
            style={{
              background: "var(--bonobo-color-red-9)",
              borderColor: "var(--bonobo-color-red-9)",
              color: "#fff",
            }}
            onClick={handleDeleteConfirm}
          >
            Delete
          </Button>
        </div>
      </Modal>
```

(Read the existing block first with `sed -n '390,412p' src/components/chat/FloatingChatWindow.tsx` to copy the exact warning text — it likely references the chat title.)

- [ ] **Step 3: Delete dead CSS classes from `FloatingChatWindow.module.css`**

Delete blocks for: `.modal`, `@keyframes modalSlideIn`, `.modalHeader`, `.modalTitle`, `.modalClose`, `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnDanger`. Keep `.modalBody`, `.modalWarning`.

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

Expected: PASS.

- [ ] **Step 5: Smoke test**

Open a tear-off chat window (drag a tab out of the bar). Click delete inside the floating window. Verify the modal opens and behaves correctly.

- [ ] **Step 6: Commit**

```bash
git add src/components/chat/FloatingChatWindow.tsx src/components/chat/FloatingChatWindow.module.css
git commit -m "style(css): migrate FloatingChatWindow delete modal"
```

---

# Section 4: Cluster e2e gate (chat)

### Task 4.1: Run full e2e suite

- [ ] **Step 1: Run Playwright e2e**

```bash
cd /home/ishevchenko/bonobo-terminal && bun run test:e2e
```

Expected: PASS.

- [ ] **Step 2: If a test fails**

- One retry on suspected flake: `bun run test:e2e -- --retries=1`
- Real failure → do NOT proceed to §5. Identify which §2/§3 commit caused it (`git bisect` or manual). Fix or revert before continuing.
- If e2e suite is broken/missing, fall back to manual smoke of all 3 chat modals + the §2 clear-confirm modal. File a separate issue about e2e health; do not block this work.

- [ ] **Step 3: No commit needed (verification-only section)**

---

# Section 5: Settings cluster A (McpServer + CliTool)

Two settings modals, both Cancel + Primary (no danger variant).

### Task 5.1: Migrate `McpServerSettings.tsx`

**Files:**
- Modify: `src/components/settings/McpServerSettings.tsx` (line 10, lines 203-284)
- Modify: `src/components/settings/McpServerSettings.module.css` (delete modal scaffold)

- [ ] **Step 1: Update imports (line 10)**

Find:
```tsx
import { ModalPortal } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button } from "@bonobo/ui";
```

After the `import classes from "./McpServerSettings.module.css";` line, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the JSX (lines 203-284)**

Read the current JSX block first:

```bash
sed -n '203,284p' /home/ishevchenko/bonobo-terminal/src/components/settings/McpServerSettings.tsx
```

Apply the standard transformation:

1. `<ModalPortal open onClose={onClose}>` → `<Modal opened onClose={onClose} title="Add MCP Server" size="md">`
2. Delete the wrapping `<div className={classes.modal}>` and its `</div>`
3. Delete `<div className={classes.modalHeader}>` block including title span and close button (replaced by `<Modal>`'s title + close)
4. Wrap remaining body content in `<div className={classes.modalBody}>` (keep custom padding) — **OR** if `modalBody` only sets padding, drop the wrapper and use `classNames={{ body: classes.modalBody }}` on `<Modal>`. Inspect the CSS to decide.
5. `<div className={classes.modalActions}>` → `<div className={actions.actions}>`
6. `<button className={classes.modalBtnCancel} onClick={onClose}>Cancel</button>` → `<Button variant="subtle" onClick={onClose}>Cancel</Button>`
7. `<button className={classes.modalBtnPrimary} onClick={handleSubmit}>...</button>` → `<Button variant="filled" onClick={handleSubmit}>...</Button>`

- [ ] **Step 3: Delete dead CSS classes from `McpServerSettings.module.css`**

Delete blocks for: `.modal`, `@keyframes modalSlideIn`, `@keyframes modalFadeIn`, `.modalOverlay` (if present), `.modalHeader`, `.modalTitle`, `.modalClose`, `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnPrimary`. Keep `.modalBody` and any non-scaffold content classes (rows, fields, errors).

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

- [ ] **Step 5: Smoke test**

Open Settings drawer → MCP servers section → "Add MCP Server" button. Modal opens. Fill in a fake server, click Cancel and verify it closes without saving. Re-open, fill in, click primary action, verify it saves.

- [ ] **Step 6: Commit**

```bash
git add src/components/settings/McpServerSettings.tsx src/components/settings/McpServerSettings.module.css
git commit -m "style(css): migrate McpServerSettings modal to library Modal"
```

### Task 5.2: Migrate `CliToolSettings.tsx`

**Files:**
- Modify: `src/components/settings/CliToolSettings.tsx` (line 10, lines 291-360)
- Modify: `src/components/settings/CliToolSettings.module.css` (delete modal scaffold)

- [ ] **Step 1: Update imports (line 10)**

Find:
```tsx
import { ModalPortal } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button } from "@bonobo/ui";
```

After the classes import, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the JSX (lines 291-360)**

Read first:
```bash
sed -n '291,360p' /home/ishevchenko/bonobo-terminal/src/components/settings/CliToolSettings.tsx
```

Apply the standard transformation (same as Task 5.1 step 2). Title is `"Add CLI Source"`. Footer is Cancel + Primary.

- [ ] **Step 3: Delete dead CSS classes from `CliToolSettings.module.css`**

Same deletion list as Task 5.1 step 3.

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

- [ ] **Step 5: Smoke test**

Settings → CLI tools → "Add CLI source". Modal opens. Cancel/save behavior matches before.

- [ ] **Step 6: Commit**

```bash
git add src/components/settings/CliToolSettings.tsx src/components/settings/CliToolSettings.module.css
git commit -m "style(css): migrate CliToolSettings modal to library Modal"
```

---

# Section 6: Settings cluster B (Infrastructure + Environment + ExternalSource)

Three more Cancel + Primary modals. Same pattern as §5.

### Task 6.1: Migrate `InfrastructureSettings.tsx`

**Files:**
- Modify: `src/components/settings/InfrastructureSettings.tsx` (line 5, lines 208-273)
- Modify: `src/components/settings/InfrastructureSettings.module.css` (delete modal scaffold)

- [ ] **Step 1: Update imports (line 5)**

Find:
```tsx
import { ModalPortal } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button } from "@bonobo/ui";
```

After the classes import, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the JSX (lines 208-273)**

Read first:
```bash
sed -n '208,273p' /home/ishevchenko/bonobo-terminal/src/components/settings/InfrastructureSettings.tsx
```

Apply standard transformation. Title is `"Add Server"`. Footer is Cancel + Primary.

- [ ] **Step 3: Delete dead CSS classes from `InfrastructureSettings.module.css`**

Standard deletion list: `.modal`, `@keyframes modalSlideIn/Fade`, `.modalOverlay`, `.modalHeader`, `.modalTitle`, `.modalClose`, `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnPrimary`. Keep `.modalBody` and content classes.

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

- [ ] **Step 5: Smoke test**

Settings → Infrastructure → "Add Server". Verify modal behavior.

- [ ] **Step 6: Commit**

```bash
git add src/components/settings/InfrastructureSettings.tsx src/components/settings/InfrastructureSettings.module.css
git commit -m "style(css): migrate InfrastructureSettings modal to library Modal"
```

### Task 6.2: Migrate `EnvironmentSettings.tsx`

**Files:**
- Modify: `src/components/settings/EnvironmentSettings.tsx` (line 5, lines 208-273)
- Modify: `src/components/settings/EnvironmentSettings.module.css` (delete modal scaffold)

- [ ] **Step 1: Update imports (line 5)**

Find:
```tsx
import { ModalPortal } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button } from "@bonobo/ui";
```

After classes import, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the JSX (lines 208-273)**

Read first:
```bash
sed -n '208,273p' /home/ishevchenko/bonobo-terminal/src/components/settings/EnvironmentSettings.tsx
```

Apply standard transformation. Title is `"Add Server"`. Footer is Cancel + Primary.

- [ ] **Step 3: Delete dead CSS classes from `EnvironmentSettings.module.css`**

Standard deletion list (same as Task 6.1 step 3).

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

- [ ] **Step 5: Smoke test**

Settings → Environment → "Add Server". Verify modal behavior.

- [ ] **Step 6: Commit**

```bash
git add src/components/settings/EnvironmentSettings.tsx src/components/settings/EnvironmentSettings.module.css
git commit -m "style(css): migrate EnvironmentSettings modal to library Modal"
```

### Task 6.3: Migrate `ExternalSourceSettings.tsx`

**Files:**
- Modify: `src/components/settings/ExternalSourceSettings.tsx` (line 12, lines 408-559)
- Modify: `src/components/settings/ExternalSourceSettings.module.css` (delete modal scaffold)

- [ ] **Step 1: Update imports (line 12)**

Find:
```tsx
import { ModalPortal } from "@bonobo/ui";
```

Replace with:
```tsx
import { Modal, Button } from "@bonobo/ui";
```

After classes import, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Read and replace the JSX (lines 408-559)**

This block is **larger** (151 lines vs ~70) — the modal body has more form fields. Read carefully:

```bash
sed -n '408,559p' /home/ishevchenko/bonobo-terminal/src/components/settings/ExternalSourceSettings.tsx
```

Apply standard transformation. Title is `"Add Source"`. Footer is Cancel + Primary. Preserve all body form fields verbatim — only the outer scaffold (overlay/header/actions) and button elements change.

- [ ] **Step 3: Delete dead CSS classes from `ExternalSourceSettings.module.css`**

Standard deletion list.

- [ ] **Step 4: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

- [ ] **Step 5: Smoke test**

Settings → External sources → "Add Source". Carefully verify all form fields render and submit correctly (this modal has the most body content).

- [ ] **Step 6: Commit**

```bash
git add src/components/settings/ExternalSourceSettings.tsx src/components/settings/ExternalSourceSettings.module.css
git commit -m "style(css): migrate ExternalSourceSettings modal to library Modal"
```

---

# Section 7: Cluster e2e gate (settings)

### Task 7.1: Run full e2e suite

- [ ] **Step 1: Run Playwright e2e**

```bash
cd /home/ishevchenko/bonobo-terminal && bun run test:e2e
```

Expected: PASS.

- [ ] **Step 2: If a test fails**

- One retry on suspected flake
- Real failure → identify offending §5 or §6 commit, fix or revert before §8

- [ ] **Step 3: Manual verification of all 5 settings modals**

Open each in turn and verify Cancel + primary action behavior:
- MCP servers → Add
- CLI tools → Add
- Infrastructure → Add
- Environment → Add
- External sources → Add

---

# Section 8: Projects modal + final sweep

`CreateProjectModal` is the weirdest site — it uses a raw `<div className={classes.modalOverlay}>` instead of `<ModalPortal>`. Migration adds `<Modal>` and removes the manual overlay click-handler.

### Task 8.1: Read current state

**Files:**
- Read: `src/components/projects/CreateProjectModal.tsx`
- Read: `src/components/projects/CreateProjectModal.module.css`

- [ ] **Step 1: Read the full component**

```bash
cat /home/ishevchenko/bonobo-terminal/src/components/projects/CreateProjectModal.tsx
```

Note: the modal uses `<div className={classes.modalOverlay} onClick={handleOverlayClick}>` as its outer wrapper (line 126). The `handleOverlayClick` function checks `e.target === e.currentTarget` and calls `handleClose()` — this manual close-on-overlay-click is replaced by `<Modal>`'s built-in click-outside-to-close behavior.

### Task 8.2: Migrate `CreateProjectModal.tsx`

**Files:**
- Modify: `src/components/projects/CreateProjectModal.tsx`
- Modify: `src/components/projects/CreateProjectModal.module.css`

- [ ] **Step 1: Update imports**

Add to the existing `@bonobo/ui` import (or create one if missing):

```tsx
import { Modal, Button } from "@bonobo/ui";
```

After the `import classes from "./CreateProjectModal.module.css";` line, add:
```tsx
import actions from "../../styles/modalActions.module.css";
```

- [ ] **Step 2: Replace the outer wrapper**

Find:
```tsx
<div className={classes.modalOverlay} onClick={handleOverlayClick}>
  <div className={classes.modal}>
    <div className={classes.modalHeader}>
      <span className={classes.modalTitle}>New Project</span>
      ...
```

Replace with:
```tsx
<Modal
  opened
  onClose={handleClose}
  title="New Project"
  size="md"
>
  ...
```

Remove the matching closing `</div></div>` for the overlay+modal wrappers and the closing `</Modal>` instead.

- [ ] **Step 3: Replace the buttons**

Find:
```tsx
<button className={classes.modalBtnCancel} onClick={handleClose}>...</button>
<button className={classes.modalBtnPrimary} ...>...</button>
```

Replace with:
```tsx
<Button variant="subtle" onClick={handleClose}>Cancel</Button>
<Button variant="filled" onClick={handleSubmit} loading={creating}>Create</Button>
```

(Adjust button text to match the existing labels — read the current JSX before editing.)

Wrap the buttons in `<div className={actions.actions}>`.

- [ ] **Step 4: Remove the now-unused `handleOverlayClick` function**

`<Modal>` handles click-outside natively. Find the `handleOverlayClick` declaration in the component and delete it.

- [ ] **Step 5: Delete dead CSS classes from `CreateProjectModal.module.css`**

Delete blocks for: `.modalOverlay`, `@keyframes modalFadeIn`, `.modal`, `@keyframes modalSlideIn`, `.modalHeader`, `.modalTitle`, `.modalClose`, `.modalActions`, `.modalBtn`, `.modalBtnCancel`, `.modalBtnPrimary`, `.modalError` (if it's just styling — check if still referenced elsewhere; keep if so).

Keep all body content classes (form fields, validation messages, etc.).

- [ ] **Step 6: Verify typecheck**

```bash
cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck
```

- [ ] **Step 7: Smoke test**

Projects view → "New Project" button. Modal opens. Fill in name, click Create. Verify the new project appears in the list. Re-open, click Cancel, verify it closes without creating. Verify ESC and click-outside also close.

- [ ] **Step 8: Commit**

```bash
git add src/components/projects/CreateProjectModal.tsx src/components/projects/CreateProjectModal.module.css
git commit -m "style(css): migrate CreateProjectModal to library Modal"
```

### Task 8.3: Cross-file orphan-CSS sweep

After all 9 sites migrated, verify no orphan modal-scaffold CSS remains anywhere.

- [ ] **Step 1: Search for orphaned scaffold classes**

```bash
cd /home/ishevchenko/bonobo-terminal/src && grep -lE "@keyframes modalSlideIn|@keyframes modalFadeIn|^\s*\.modalOverlay\s*\{|^\s*\.modalBtn\s*\{|^\s*\.modalBtnCancel\s*\{|^\s*\.modalBtnPrimary\s*\{|^\s*\.modalBtnDanger\s*\{|^\s*\.modalHeader\s*\{|^\s*\.modalTitle\s*\{|^\s*\.modalClose\s*\{|^\s*\.modalActions\s*\{" components/**/*.module.css
```

Expected: no output (no files match).

If any matches: investigate. Either it's a site we missed (rare — re-check the spec's site list) or it's a legitimate non-modal usage of one of these names (also rare — verify by checking the corresponding `.tsx`).

- [ ] **Step 2: Search for orphaned `ModalPortal` imports**

```bash
cd /home/ishevchenko/bonobo-terminal/src && grep -rn "ModalPortal" components/
```

Expected: no output. If any remain in a migrated site, the import was missed during migration — remove it.

- [ ] **Step 3: Confirm net line reduction**

```bash
cd /home/ishevchenko/bonobo-terminal && git diff --stat main -- src/components src/styles
```

Expected: net negative line count (target: ≥500 lines removed).

### Task 8.4: Final e2e + commit sweep

- [ ] **Step 1: Run full e2e**

```bash
cd /home/ishevchenko/bonobo-terminal && bun run test:e2e
```

Expected: PASS.

- [ ] **Step 2: Manual full-app smoke**

Walk through every modal one more time:
- ChatTabBar: clear all, delete one
- AddToProjectMenu: add to project
- FloatingChatWindow: delete from floating window
- McpServerSettings: add MCP server
- CliToolSettings: add CLI source
- InfrastructureSettings: add server
- EnvironmentSettings: add server
- ExternalSourceSettings: add source
- CreateProjectModal: new project

Each must open, behave correctly, and close cleanly.

- [ ] **Step 3: Commit any sweep fixes (if needed)**

If §8.3 found and fixed anything:

```bash
git add <files>
git commit -m "style(css): final sweep — remove orphan modal scaffold references"
```

If nothing changed in §8.3, no commit needed.

---

## Self-Review (plan author checklist — done)

- **Spec coverage:**
  - §1 covers spec §3.1 (new files) ✓
  - §2-§8 cover spec §5 (per-section breakdown) ✓
  - §4, §7, §8.4 cover spec §6.2 (cluster e2e gates) ✓
  - §8.3 covers spec §8 acceptance criterion "no orphan classes" ✓
  - All 10 modals across 9 files mapped to a task ✓
  - Library `<Button>` standardization (D1) consistently applied ✓
  - Inline-delete (D4) applied per migration task ✓

- **Placeholder scan:** No "TBD", "TODO", "implement later" found. Each step has either complete code or an explicit read-and-apply-pattern instruction with the pattern shown inline.

- **Type consistency:**
  - `<Modal opened={…} onClose={…} title=… size="md">` used consistently
  - `<Button variant="subtle">` for cancel, `<Button variant="filled">` for primary
  - Danger pattern `style={{ background: 'var(--bonobo-color-red-9)', borderColor: 'var(--bonobo-color-red-9)', color: '#fff' }}` consistent in all 3 danger sites
  - `import actions from "../../styles/modalActions.module.css"` path is consistent (chat/ and settings/ are both at depth 2)

- **Known unknowns deliberately left in plan (not gaps):**
  - Exact CSS class line numbers in some files are approximate ("lines ~89-101" etc.) because the engineer should grep/scroll for the class block; line ranges drift as files evolve. Each task gives the class name to find.
  - `ExternalSourceSettings` body content (151 lines) is preserved verbatim — engineer reads and re-applies the wrapper change without me reproducing the form fields.

---

## Execution

Plan complete and saved to `docs/superpowers/plans/2026-04-18-css-module-modal-consolidation.md`. Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration. Best for the 18 individual tasks here, since each is self-contained and parallel-safe within a section (though sections must be sequential).

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints. Best if you want to watch each step yourself.

Which approach?
