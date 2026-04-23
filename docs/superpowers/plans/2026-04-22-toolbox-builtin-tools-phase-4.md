# Phase 4 — Token Cost Display

**Feature spec reference:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` §4.7, §5.2, §6 Phase 4
**Exit criteria:** P4-T1 and P4-T2 both `done`. Token cost numbers visible on rows and in the modal.
**Estimated effort:** 2–3 hours (feature spec §6).
**Commit strategy:** one conventional-commit per task on `feat/toolbox-redesign`. PR opened from the branch to `main` after P4-T2 is `done`.
**Parallelism note:** P4-T1 and P4-T2 are fully independent. Two sessions can work them simultaneously — one each.

---

## P4-T1 — Inline token cost span on `ToolRow`

**Deliverables:**

- EDIT `src/components/settings/ToolRow.tsx`:
  - Add a small `<span>` with the tool's `estimatedTokens` displayed as `~{N} tok`, right-aligned, placed AFTER the badges and BEFORE the toggle/lock zone:
    ```tsx
    <span className={classes.tokenCost} title={`~${tool.estimatedTokens} tokens consumed when this tool's definition is injected into context`}>
      ~{tool.estimatedTokens} tok
    </span>
    ```
- EDIT `src/components/settings/ToolRow.module.css`:
  - Add `.tokenCost`:
    ```css
    .tokenCost {
      font-family: var(--font-mono);
      font-size: 9px;
      color: var(--bonobo-color-dimmed);
      white-space: nowrap;
      flex-shrink: 0;
      min-width: 54px;
      text-align: right;
    }
    ```

**Acceptance criteria:** (no formal AC from feature spec §7 — feature spec §5.2 visual spec shows the token cost column; this task implements it).

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css
```

Manual check: start dev server, open Toolbox tab, confirm each row shows a `~NNN tok` label. `exec_tool_chain` should be noticeably larger than `ssh_list_connections`.

**blockedBy:** P3-T4.
**Blocks:** —

**Notes / gotchas:**
- Uses only `--bonobo-color-*` tokens (no hex). Preserves AC-F15 CSS lint baseline.

---

## P4-T2 — Token cost badge in `ToolSchemaModal` metadata row

**Deliverables:**

- EDIT `src/components/settings/ToolSchemaModal.tsx`:
  - In the modal's badge row (where category / risk / availability / trigger badges already render), ADD a final badge showing the token cost:
    ```tsx
    <span className={classes.costBadge}>~{tool.estimatedTokens} tok</span>
    ```
- EDIT `src/components/settings/ToolSchemaModal.module.css`:
  - Add `.costBadge` using the same 7 px uppercase mono pattern as other badges. Dimmed color (e.g., `color: var(--bonobo-color-dimmed); background: transparent;` — explicit no-fill, just text).

**Acceptance criteria:** (visual; no formal AC — feature spec §4.5 modal composition includes this badge).

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css
```

Manual: open modal for `exec_tool_chain` and confirm the badge shows something like `~380 tok` or similar (the actual number depends on the JSON Schema serialization length).

**blockedBy:** P3-T4.
**Blocks:** —

**Notes / gotchas:**
- After this task is `done`, the full rollout is complete: STATUS shows 22/22 + P3-LOCK done. Both sessions mark themselves offline. Human runs the AC-B11 top-level gate (§10 step 9 of coordination spec) and opens the feature PR from `feat/toolbox-redesign` to `main`.
