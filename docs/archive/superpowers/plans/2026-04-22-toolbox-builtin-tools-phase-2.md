# Phase 2 — Frontend Viewer UI (toggles inert)

**Feature spec reference:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` §4.4, §4.5, §4.8, §5, §6 Phase 2
**Exit criteria:** P2-T1..P2-T7 all `done`; every inlined AC below confirmed; visual walk-through matches feature spec §5.
**Estimated effort:** 10–14 hours (feature spec §6).
**Commit strategy:** feature spec §6 recommends splitting into two commits — (a) pure-display components (T1, T2, T3), (b) BuiltinToolsSection rewrite + drawer wiring + cleanup (T4, T5, T7). Playwright (T6) is its own commit.
**Parallelism note:** **P2-T1, P2-T2, P2-T3 are fully independent** — this is the biggest parallelism window in the whole roadmap. T4 depends on T1+T2. T5 depends on T4. T6 depends on T3+T4. T7 depends on T4.

---

## P2-T1 — `ToolRow.tsx` + CSS

**Deliverables:**

- CREATE `src/components/settings/ToolRow.tsx`. Pure display; props:
  ```typescript
  import type { EnrichedTool } from "../../types/toolDisplay";
  interface ToolRowProps {
    tool: EnrichedTool;
    activeTriggers: string[];
    onClick: (tool: EnrichedTool) => void;
    onToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
    isPending: boolean;
  }
  ```
  Render a single row with (left → right per feature spec §5.2):
  - Name (11 px mono bold) + description (9 px dim, 1-line clamp) in `flex: 1` cell.
  - Category badge, risk badge (color per tier from §5.3), trigger keyword badge (only if `triggerKeywords.length > 0`; shows first keyword), availability badge (only when not `triggered`), token cost (`~{estimatedTokens} tok`).
  - Toggle zone: if `tool.toggleable === true` → `<SquareToggle size="sm" checked={tool.enabled} disabled />` (disabled in Phase 2, activated in Phase 3); if `tool.toggleable === false` → `<IconLock size={11} />` with `title="Always active; cannot be disabled"`.
  - Click on the row (anywhere except the toggle/lock zone) fires `onClick(tool)`. Toggle `onChange` calls `e.stopPropagation()` then `onToggleEnable(tool, !tool.enabled)`.
- CREATE `src/components/settings/ToolRow.module.css` with:
  - `.row { display: flex; align-items: center; gap: 8px; padding: 5px 10px; min-height: 28px; cursor: pointer; ... }`
  - Badge styles use `color-mix(in srgb, var(--bonobo-color-*-9) 15%, transparent)` bg + `var(--bonobo-color-*-4)` text, 7 px uppercase mono.
  - Risk colors: `read` → gray, `write` → yellow, `execute` → orange, `destructive` → red (all tokens verified present in `@bonobo/ui@0.7.17`).
  - Trigger badge: cyan; trigger-active variant: green (data-active attribute).

**Types (reference — from P1-T2):**
```typescript
export interface EnrichedTool {
  name: string;
  description: string;
  riskTier: "read" | "write" | "execute" | "destructive";
  category: string;
  categoryLabel: string;
  triggerKeywords: string[];
  availability: "always" | "triggered" | "conditional" | "discoverable";
  inputSchema: Record<string, unknown>;
  estimatedTokens: number;
  enabled: boolean;
  toggleable: boolean;
}
```

**Acceptance criteria:** (purely structural — Playwright covers user-facing assertions in P2-T6).

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css   # must stay at 0 errors; new modules contribute 0 new warnings
```

**blockedBy:** P1-T3 (need `EnrichedTool` type).
**Blocks:** P2-T4, P2-T6.

**Notes / gotchas:**
- Import `SquareToggle` from `@bonobo/ui` (existing pattern — `GeneralSettingsTab.tsx:104-116`).
- CSS file MUST use only `--bonobo-color-*` tokens. Zero hex; zero `!important`. (AC-F15 guards this.)
- Toggle is **inert** (`disabled`) in Phase 2 — Phase 3 activates it.

---

## P2-T2 — `ToolCategoryCard.tsx` + CSS

**Deliverables:**

- CREATE `src/components/settings/ToolCategoryCard.tsx`. Pure display:
  ```typescript
  interface ToolCategoryCardProps {
    label: string;
    tools: EnrichedTool[];
    activeTriggers: string[];
    isExpanded: boolean;
    onToggleExpand: () => void;
    onToolClick: (tool: EnrichedTool) => void;
    onToolToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
    pendingToggleNames: Set<string>;
  }
  ```
  Render collapsible card: header (chevron + label + "N tools" count) above a list of `ToolRow`s (when `isExpanded === true`). Chevron rotates on expand. Uses the 1px-gap separator trick established in `BuiltinToolsSection.module.css`.
- CREATE `src/components/settings/ToolCategoryCard.module.css` matching the existing card grammar in `src/components/settings/BuiltinToolsSection.module.css` (group headers, chevron rotate, monospace labels).

**Acceptance criteria:** (structural; verified transitively by P2-T6 AC-F1).

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css
```

**blockedBy:** P1-T3.
**Blocks:** P2-T4, P2-T6.

**Notes / gotchas:**
- Parent passes only the filtered tool list — this component doesn't do its own filtering. If `tools.length === 0` after filtering, parent should hide this whole card (don't render an empty card).

---

## P2-T3 — `ToolSchemaModal.tsx` + CSS

**Deliverables:**

- CREATE `src/components/settings/ToolSchemaModal.tsx`:
  ```typescript
  import { Modal, Button, Alert } from "@bonobo/ui";
  import CodeMirror from "@uiw/react-codemirror";
  import { json } from "@codemirror/lang-json";   // EAGER import (feature spec §4.5)
  import { oneDark } from "@codemirror/theme-one-dark";
  import { EditorView, EditorState } from "@codemirror/state";
  import { IconX } from "@tabler/icons-react";
  import { useMemo } from "react";
  import type { EnrichedTool } from "../../types/toolDisplay";

  interface ToolSchemaModalProps {
    toolName: string | null;
    tools: EnrichedTool[];
    onClose: () => void;
  }

  export function ToolSchemaModal({ toolName, tools, onClose }: ToolSchemaModalProps) {
    // REACTIVE LOOKUP — feature spec §4.4 toggle-while-modal-open fix
    const tool = useMemo(() => tools.find((t) => t.name === toolName) ?? null, [tools, toolName]);
    // If toolName was set but the tool no longer exists in the catalog (rare), auto-close.
    // ...
    if (!tool) return null;
    const schemaText = JSON.stringify(tool.inputSchema, null, 2);
    const extensions = [json(), EditorView.lineWrapping, EditorState.readOnly.of(true)];
    return (
      <Modal size="lg" opened={!!toolName} onClose={onClose} title={tool.name} describedBy="tool-desc">
        <p id="tool-desc">{tool.description}</p>
        <div className={/* badgeRow */}>
          {/* badges: categoryLabel, riskTier, availability (non-triggered), triggerKeywords[], "~N tok" */}
        </div>
        {tool.riskTier === "destructive" && (
          <Alert color="red" variant="light">
            Destructive tool — the model may irreversibly modify files or remote state.
          </Alert>
        )}
        <h4>Input schema</h4>
        <CodeMirror value={schemaText} extensions={extensions} theme={oneDark} editable={false} readOnly />
        <p><em>Output schema: not yet captured. See roadmap Phase 5.</em></p>
        <Modal.Footer>
          <Button variant="subtle" onClick={onClose}>Close</Button>
        </Modal.Footer>
      </Modal>
    );
  }
  ```
- CREATE `src/components/settings/ToolSchemaModal.module.css` with badge-row layout, spacing.

**Acceptance criteria (inlined from feature spec §7.2):**

- **AC-F5**: Clicking `ssh_connect` row opens a modal titled "ssh_connect" containing a CodeMirror pane with non-empty JSON content.
- **AC-F6**: Modal for `write_file` shows a `WRITE` risk badge with yellow tokens.
- **AC-F7**: Modal for a `destructive` tool shows a red `<Alert>` above the schema pane.
- **AC-F12**: ESC key while modal is open closes the modal; focus returns to the originating row. (Handled by `@bonobo/ui` `<Modal>` default behavior — verify in P2-T6.)
- **AC-F17**: **Modal reactive state** — open the modal for a tool; while open, toggle the row's state; the modal's metadata row re-renders to show the new enabled state without closing/re-opening. (Tested in P3-T4 after toggles work, but the lookup-by-name mechanism is implemented here.)

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css
```

**blockedBy:** P1-T3.
**Blocks:** P2-T4, P2-T6.

**Notes / gotchas:**
- **Eager import** of `@codemirror/lang-json` — do NOT lazy-load (feature spec §4.5 explicit). ~30 KB bundle cost is acceptable.
- Modal `opened={!!toolName}` plus conditional render (`if (!tool) return null`) together handle the auto-close-when-disappears case.

---

## P2-T4 — Rewrite `BuiltinToolsSection.tsx`

**Deliverables:**

- REPLACE (not edit) `src/components/settings/BuiltinToolsSection.tsx` entirely. Delete the inline `GroupCard` function. Keep the file exports compatible so `SettingsDrawer.tsx` imports don't break. New component:
  - Fetch `GET /api/toolbox/tools` on mount using `apiFetch` (NOT `fetchJson`) — so 5xx and network throws are distinguishable.
  - State machine: `"loading" | "ready" | "error"` with `catalog: ToolCatalogResponse | null`, `filterQuery: string`, `expandedCategories: Set<string>` (default all-expanded), `selectedToolName: string | null`, `pendingToggleNames: Set<string>`.
  - Filter = case-insensitive substring on `tool.name + tool.description`.
  - When `filterQuery !== ""`, all categories force-expand.
  - Render:
    - `<SettingBlock>`: `<TextInput variant="terminal" leftSection={<IconSearch/>} placeholder="filter tools..."/>`.
    - State-based body:
      - `loading` → `<LoadingSkeleton/>` with 3 placeholder cards (R-E5).
      - `error` → `<div className={classes.errorState}>failed to load tools</div>` + `<Button variant="subtle" size="xs" onClick={refetch}>retry</Button>` (R-E1).
      - `ready` → for each category (in `TOOL_CATEGORIES.order`), compute filtered tools; skip categories with 0 matches; render `<ToolCategoryCard>`.
      - `ready` with all-categories-empty → `<div className={classes.empty}>no tools match "{filterQuery}"</div>`.
    - `<ToolSchemaModal toolName={selectedToolName} tools={catalog?.tools ?? []} onClose={() => setSelectedToolName(null)}/>`.
  - Pass `activeTriggers` prop through to rows (already-existing prop from `SettingsDrawer`).
  - Toggle callback is a no-op in Phase 2 (activated in Phase 3).
- REPLACE `src/components/settings/BuiltinToolsSection.module.css` with the new styles (loading skeleton, error state, 1px-gap layout).

**Acceptance criteria (inlined from feature spec §7.2):**

- **AC-F1**: Opening the Toolbox tab shows all 10 category cards.
- **AC-F2**: Filter "ssh" hides non-SSH categories; the SSH category is force-expanded; **count equals the number of SSH tools returned by `GET /api/toolbox/tools`** (no hardcoded "8").
- **AC-F3**: Filter "terminal" (description substring) surfaces `read_terminal` under "Shell & Code Execution" even though "terminal" is not in the category name.
- **AC-F4**: Filter "zzzzzz" shows the empty state `no tools match "zzzzzz"`.
- **AC-F11**: Mocking `GET /api/toolbox/tools` to 500 AND simulating a network throw: both paths render the error row with a Retry button; clicking Retry re-fires the GET.

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css
```

**blockedBy:** P2-T1, P2-T2.
**Blocks:** P2-T5, P2-T6, P2-T7.

**Notes / gotchas:**
- The existing `activeTriggers: string[]` prop flows in from `SettingsDrawer.tsx` — preserve it, thread down.
- `apiFetch` lives at `src/services/api.ts`; inspect for exact signature.
- Delete the entire old `GroupCard` function body during this rewrite (it's inline in today's file).

---

## P2-T5 — `SettingsDrawer.tsx` — add `refreshKey` prop

**Deliverables:**

- EDIT `src/components/settings/SettingsDrawer.tsx`:
  - Add local state: `const [builtinToolsRefreshKey, setBuiltinToolsRefreshKey] = useState(0);`
  - Pass as a prop: `<BuiltinToolsSection activeTriggers={activeTriggers} refreshKey={builtinToolsRefreshKey} />`.
  - In `BuiltinToolsSection.tsx` (edit from P2-T4): add `refreshKey: number` to props; add `useEffect(() => { refetch(); }, [refreshKey]);`.
  - Phase 3 will bump `setBuiltinToolsRefreshKey((k) => k + 1)` after profile restore succeeds — not in this task.

**Acceptance criteria:** (no direct AC; setup for Phase 3).

**Verification commands:**
```bash
cd src && bun run typecheck
```

**blockedBy:** P2-T4.
**Blocks:** —

**Notes / gotchas:**
- `refreshKey` is a signal prop — the component treats any change as "re-fetch". Callers must not attach semantic meaning to the value.

---

## P2-T6 — Playwright E2E suite

**Deliverables:**

- CREATE `tests/e2e/toolbox-builtin-tools.spec.ts` with test cases AC-F1, AC-F2, AC-F3, AC-F4, AC-F5, AC-F6, AC-F7, AC-F8, AC-F8b, AC-F11, AC-F12, AC-F13, AC-F15.
  - Use the existing Playwright setup in the repo (`bun run test:e2e`).
  - Suite-level `beforeEach` resets backend state: `PUT /api/toolbox/builtin-tools { builtinTools: [] }`.
  - AC-F9, F10, F14, F16, F17 are deferred to P3-T4 (they need toggles to work).

**Acceptance criteria (inlined from feature spec §7.2):**

- **AC-F1**: Opening the Toolbox tab shows all 10 category cards. — feature spec §7.2
- **AC-F2**: Filter "ssh" hides non-SSH categories; the SSH category is force-expanded; count equals the number of SSH tools returned by `GET /api/toolbox/tools` (no hardcoded "8").
- **AC-F3**: Filter "terminal" (description substring) surfaces `read_terminal` under "Shell & Code Execution" even though "terminal" is not in the category name.
- **AC-F4**: Filter "zzzzzz" shows the empty state `no tools match "zzzzzz"`.
- **AC-F5**: Clicking `ssh_connect` row opens a modal titled "ssh_connect" containing a CodeMirror pane with non-empty JSON content.
- **AC-F6**: Modal for `write_file` shows a `WRITE` risk badge with yellow tokens.
- **AC-F7**: Modal for a `destructive` tool shows a red `<Alert>` above the schema pane.
- **AC-F8**: `exec_tool_chain` row renders an `IconLock` (no toggle visible).
- **AC-F8b**: **`exec_command` row renders BOTH an `IconLock` AND an `execute` risk badge** — always-on + non-read-risk combination; regression guard for users mistaking "lock" = "safe".
- **AC-F11**: Mocking `GET /api/toolbox/tools` to 500 AND simulating a network throw: both paths render the error row with a Retry button; clicking Retry re-fires the GET.
- **AC-F12**: ESC key while modal is open closes the modal; focus returns to the originating row.
- **AC-F13**: Tab key cycles: filter → first category chevron → first visible tool row → its toggle → next row (keyboard-only walkthrough).
- **AC-F15**: CSS lint: `cd src && bun run lint:css` reports 0 errors. New CSS modules contribute zero new `color-no-hex` or `declaration-no-important` warnings.

**Verification commands:**
```bash
bun run test:e2e
cd src && bun run lint:css   # AC-F15: must report 0 errors; warnings not increased
```

**blockedBy:** P2-T3, P2-T4.
**Blocks:** —

**Notes / gotchas:**
- AC-F9, F10, F14, F16, F17 are NOT in this suite — they require toggles to work (Phase 3).
- Use Playwright's `page.route()` to mock `/api/toolbox/tools` responses for AC-F11.

---

## P2-T7 — Delete old `GroupCard` + CSS lint audit

**Deliverables:**

- Verify that the old inline `GroupCard` function is fully removed from `BuiltinToolsSection.tsx` (P2-T4 should have done this; confirm).
- Run `cd src && bun run lint:css` and record the output. Warning count must not exceed 58 (the pre-feature baseline per CLAUDE.md). New CSS modules must contribute zero new `color-no-hex` or `declaration-no-important` warnings.

**Acceptance criteria (inlined from feature spec §7.2):**

- **AC-F15**: CSS lint clean — see P2-T6 for the full text.

**Verification commands:**
```bash
grep -n "GroupCard" src/components/settings/BuiltinToolsSection.tsx   # expect no matches
cd src && bun run lint:css
```

**blockedBy:** P2-T4.
**Blocks:** —

**Notes / gotchas:**
- This is mostly a bookkeeping task — if P2-T4 was done correctly, this is a no-op verification.
