# Models tab — PresetCard unification + action polish

**Date:** 2026-04-24
**Status:** Design approved (spec-panel reviewed + revised), pending implementation plan
**Owner:** Ilya (ishevch@pm.me)

## Motivation

The Models tab (`src/views/models/`) drifted visually from the Settings Model panel since the HF Portal v2 landed. Browse, Installed, and Updates each render their own ad-hoc row styles (one `Card`, two inline `<Group>` blocks with different border colors), none of which pick up the mono typography + 8×10 padding + hover-fill + border-left-accent vocabulary that Settings presets use. The control surface around them carries prose that's load-bearing for no one: a "SAVING TO:" label above every tab, a redundant "VRAM free: X GB" readout in the Browse sidebar, and a text "Change…" button that could be a single icon.

This spec unifies the three tabs' row rendering against a shared `PresetCard` primitive family in `@bonobo/ui`, compacts the control surface, and swaps the SavePathStrip's action affordance to an icon.

## Goals

- All three Models tabs render rows using the same `@bonobo/ui` primitive family as Settings preset cards.
- Browse search moves inline with the sort chips on a single horizontal strip.
- Redundant chrome is removed: "SAVING TO:" label, "VRAM free:" readout, and prose "Change…" button.
- Settings Model panel renders **visually identically** to current main after the library refactor — existing class names (`presetItem`, `presetInfo`, `presetName`, …) and `data-active`/`data-loading` attributes are preserved.

## Non-goals

- No changes to Models tab data fetching, store wiring, or SavePathModal flow.
- No changes to the InstalledTab orphan-files section (structurally different — dual-action row with a pending-feature tooltip).
- No changes to chat/SSE/tool pipelines or any non-Models surface.
- No redesign of the facet sidebar's filter controls (`SquareToggle` facet rows) — only the VRAM readout at the top is removed.
- No container-query / breakpoint wrap behavior for the Browse control bar in v1 — the search input flex-shrinks with available space, no wrap fallback.

## Acceptance criteria

| ID | Criterion |
|---|---|
| AC-1 | Browse: `<TextInput>` and `<SortChips>` share a single horizontal strip. Search is right-aligned (`margin-left: auto`). The search input is an icon-leading `<TextInput size="sm" leftSection={<IconSearch size={14}/>}>`. |
| AC-2 | Browse: `FacetSidebar` contains no element with text containing "VRAM free" and no element with class `.vramReadout`. `freeVramMB` is still threaded through to `ModelResultCard` for per-file FITS/TIGHT/WON'T FIT indicators. |
| AC-3 | SavePathStrip: DOM does not contain the literal text `Saving to:` or the literal text `Change`. When `!paths.modelsDirLocked`, the strip contains exactly one `<ActionIcon>` with `aria-label="Change save path"` housing an `IconFolderOpen`. When `paths.modelsDirLocked`, no action element is rendered. The `sourceLabel` suffix (`(default)` / `(pinned by MODELS_DIR env var)`) is preserved verbatim. |
| AC-4 | Library regression guard: rendering `<PresetCard preset={p} mode="local">` or `<PresetCard preset={p} mode="remote">` after the refactor produces DOM with the same top-level tag (`<button>`), the same set of CSS class names (`presetItem`, `presetInfo`, `presetHeader`, `presetName`, `presetMeta`, `presetDesc`, `presetTags`, …), and the same `data-active` / `data-loading` attributes as pre-refactor `main`. |
| AC-5 | All three Models tabs (`Browse`, `Installed`, `Updates`) render their row content via the `PresetCard.Card` primitive (non-interactive shell). No inline `style={{ border: "1px solid …", borderRadius: "var(--bonobo-radius-sm)" }}` remains on the row containers. |
| AC-6 | `cd src && bun run typecheck` exits 0. |
| AC-7 | `cd src && bun run build` exits 0 with `target: "esnext"`. |
| AC-8 | `cd src && bun run lint:css` exits with 0 errors. Warning count drops by ≥2 (deleted `ModelResultCard.module.css` and `.changeBtn` raw-hex rules). |

## Scenarios (Given/When/Then)

**Browse — search + sort on one row:**
```
Given: the Models tab is open in Browse mode
When:  I type "qwen" in the search input (right-aligned on the sort strip)
Then:  the sort chips remain visible to the left of the search input
And:   results debounce and update
And:   no "VRAM free" readout is visible anywhere in the sidebar
```

**Installed — delete flow still works after restyle:**
```
Given: the Models tab is open in Installed mode and at least one model is installed
When:  I click the three-dots ActionIcon on a PresetCard row
And:   I click "Delete" in the menu
Then:  the delete-confirmation Modal opens with the model's repoId + filename
And:   clicking "Delete" in the modal triggers removeInstalled() and closes the modal
```

**SavePathStrip — icon-only affordance on unlocked path:**
```
Given: MODELS_DIR env var is unset (paths.modelsDirLocked === false)
When:  the Models tab renders
Then:  the SavePathStrip shows: <path> <source-suffix> <IconFolderOpen ActionIcon>
And:   no literal text "Saving to:" or "Change" appears in the DOM
And:   clicking the ActionIcon opens SavePathModal
```

## Architecture

**Approach:** Compound primitive family in `@bonobo/ui`. Two entrypoint primitives (`Card` + `Button`) differ on interactivity; all other primitives (`Header`, `Title`, `Meta`, `Badge`, `Description`, `Tags`, `Footer`, `Expanded`) compose into either.

The existing `<PresetCard preset={...} mode="local"|"remote">` signature is preserved as a thin wrapper that composes the primitives internally — Settings callsites do not change and class names / data attributes remain identical (per AC-4).

### Primitive API (new `@bonobo/ui` exports)

```tsx
// Interactive card (Settings wrapper uses this under the hood)
<PresetCard.Button
  onClick: () => void
  active?: boolean             // → data-active (border-left accent + hover-fill)
  loading?: boolean            // → data-loading (pointer-events:none + bottom bar)
  variant?: "filled" | "attention"   // attention = yellow border
  disabled?: boolean
>
  {children}
</PresetCard.Button>

// Non-interactive shell (Models tabs use this)
<PresetCard.Card
  variant?: "filled" | "attention"
>
  {children}
</PresetCard.Card>

// Shared inner primitives — compose inside either Button or Card:

<PresetCard.Header>            // flex row, space-between, align-items: center, gap: 8px
  {/* Title takes flex: 1 min-width: 0 and truncates.
      Everything after Title floats to the right, gap'd. */}
</PresetCard.Header>

<PresetCard.Title>             // mono 11px 600, truncating; accepts inline <Badge> children
  {text}
  <PresetCard.Badge color="blue" | "yellow" | "gray" | "teal">…</PresetCard.Badge>
</PresetCard.Title>

<PresetCard.Meta>              // mono 9px cluster, dot-separated via gap
  <PresetCard.MetaItem color="default" | "dimmed" | "accent">…</PresetCard.MetaItem>
</PresetCard.Meta>

<PresetCard.Description>       // single-line mono 9px dimmed, truncating
  {text}
</PresetCard.Description>

<PresetCard.Footer>            // optional; horizontal flex; used by Settings wrapper for tags + provider
  <PresetCard.Tags>…</PresetCard.Tags>
</PresetCard.Footer>

<PresetCard.Expanded open={boolean}>   // Collapse wrapper for expandable payloads
  …
</PresetCard.Expanded>
```

**Action elements (buttons, icons, menus) are placed inline inside `<PresetCard.Header>` after `<PresetCard.Meta>`.** There is no separate `Actions` slot. The Header's flex layout (`space-between` + `gap`) handles positioning — anything after `Title` sits on the right in source order.

### Terminology

Unified across primitives: **`variant`** drives Root-level visual mode (`filled`/`attention`); **`color`** drives semantic color of Badge/MetaItem (`blue`/`yellow`/`gray`/`teal`/`default`/`dimmed`/`accent`). No `tone` aliases.

### Constraints

- `Button` and `Card` are separate primitives (not one Root with `asButton` prop). This prevents `onClick` from being typed on a non-interactive shell and avoids the "div with onClick" a11y footgun.
- Browse / Installed / Updates all use `PresetCard.Card` because their interactive children (expand toggle, Menu, ActionIcon) cannot be nested inside a `<button>` (invalid HTML).
- `variant="attention"` replaces the hardcoded `.cardUpdate` yellow-border special case — generic, reusable across tabs.
- `PresetCard.Badge` is a compact 9px mono badge with colored 1px border + 4px h-padding. It does **not** wrap Mantine's `<Badge>`; it's a purpose-built title-row token.
- `src/components/PresetCard/ModelPanel.module.css` is renamed to `PresetCard.module.css`. Class names are unchanged; only the filename moves.

## Implementation surfaces

### 1. `@bonobo/ui` (library)

**Files to add:** *(single file, following existing one-component-per-folder convention)*
- No new files. All primitives live in `src/components/PresetCard/PresetCard.tsx` as named exports (`Button`, `Card`, `Header`, `Title`, `Meta`, `MetaItem`, `Badge`, `Description`, `Tags`, `Footer`, `Expanded`), attached as static members of the default `PresetCard` wrapper.

**Files to modify:**
- `src/components/PresetCard/PresetCard.tsx` — add primitives; reimplement `<PresetCard preset={...} mode="local"|"remote">` wrapper on top of them; preserve every existing class name and `data-*` attribute emitted today.
- `src/components/PresetCard/ModelPanel.module.css` → renamed to `PresetCard.module.css` (class names unchanged).
- `src/index.ts` — re-export `PresetCard` (the existing re-export already pulls in static members attached to it).
- `src/components/PresetCard/PresetCard.stories.tsx` — add three new stories: `BrowseRow` / `InstalledRow` / `UpdateRow` using the primitives directly to demonstrate non-Settings compositions.

**Testing commitment (library):**
- The three new stories serve as smoke-test compositions; if the primitives break, the stories fail to render in Storybook.
- Existing `mode="local"` / `mode="remote"` stories become the regression guard for AC-4.
- No formal snapshot-test runner is introduced in this spec. Storybook provides visual inspection during dev; regressions are caught by the host-side Playwright test (step 7).

**Version bump:** `0.7.x` → `0.8.0` (minor — new exports, no breakage).

### 2. Host app — `BrowseTab.tsx`

- Merge `.searchBar` and `.sortRow` CSS blocks into one `.controlBar` with `display: flex; align-items: center; gap: var(--space-2); padding: 6px var(--space-3); border-bottom: 1px solid var(--bonobo-color-border);`.
- Move `<TextInput>` after `<SortChips>` in JSX; apply `style={{ marginLeft: "auto", flex: "0 1 260px", minWidth: 0 }}`, `size="sm"`, `leftSection={<IconSearch size={14} />}`.
- Delete the `<Tooltip><Text className={classes.vramReadout}>` block (lines 246–258 of current file).
- Delete the `.vramReadout` CSS class.
- `freeVramMB` continues to be passed to `ModelResultCard` (used by `QuantPickerRow`) — only the sidebar display is removed.

### 3. Host app — `ModelResultCard.tsx`

- Rewrite on primitives:
  ```tsx
  <PresetCard.Card variant={hasUpdate ? "attention" : "filled"}>
    <PresetCard.Header>
      <PresetCard.Title>
        {result.id}
        {hasUpdate  && <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>}
        {anyInstalled && !hasUpdate && <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>}
        {isGated && <PresetCard.Badge color="gray">GATED</PresetCard.Badge>}
      </PresetCard.Title>
      <PresetCard.Meta>
        <PresetCard.MetaItem>{result.downloads.toLocaleString()} downloads</PresetCard.MetaItem>
        <PresetCard.MetaItem>{result.likes.toLocaleString()} likes</PresetCard.MetaItem>
      </PresetCard.Meta>
      {isGated
        ? <Anchor href={…} target="_blank"><Button variant="subtle" size="xs">Accept on HF</Button></Anchor>
        : <Button variant="subtle" size="xs" onClick={() => setExpanded(v => !v)}>{expanded ? "Hide files" : "View files"}</Button>}
    </PresetCard.Header>
    <PresetCard.Description>
      {result.author}{result.tags.length > 0 && ` · ${result.tags.slice(0, 6).join(" · ")}`}
    </PresetCard.Description>
    <PresetCard.Expanded open={expanded}>
      <Divider />
      <Text size="xs" c="dimmed">QUANTIZATIONS — {result.siblings.length} files</Text>
      {result.siblings.map(s => <QuantPickerRow key={s.rfilename} sibling={s} repoId={result.id} freeVramMB={freeVramMB} />)}
    </PresetCard.Expanded>
  </PresetCard.Card>
  ```
- Delete `ModelResultCard.module.css` entirely.

### 4. Host app — `InstalledTab.tsx`

- Rewrite the installed-rows JSX block (lines 147–187 of current file) on primitives:
  ```tsx
  <PresetCard.Card key={`${m.repoId}/${m.filename}`}>
    <PresetCard.Header>
      <PresetCard.Title>
        {m.repoId}
        <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>
        {m.ggufMetadata.hasVision && <PresetCard.Badge color="teal">VISION</PresetCard.Badge>}
      </PresetCard.Title>
      <PresetCard.Meta>
        <PresetCard.MetaItem>{formatBytes(m.sizeBytes)}</PresetCard.MetaItem>
        <PresetCard.MetaItem>ctx {m.ggufMetadata.contextLength}</PresetCard.MetaItem>
      </PresetCard.Meta>
      <Menu>
        <Menu.Target>
          <ActionIcon variant="subtle" size="sm" aria-label={`Actions for ${m.repoId}`}>
            <IconDotsVertical size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftIcon={<IconTrash size={14} />} onSelect={() => setPendingDelete(m)} color="red">Delete</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </PresetCard.Header>
    <PresetCard.Description>
      {m.filename} · {m.ggufMetadata.architecture} · {m.ggufMetadata.quantization}
    </PresetCard.Description>
  </PresetCard.Card>
  ```
- Orphans section (lines 208–257): **untouched**.
- Delete-confirmation modal: **untouched**.

### 5. Host app — `UpdatesTab.tsx`

- Rewrite the update-rows JSX block (lines 27–49 of current file) on primitives:
  ```tsx
  <PresetCard.Card key={`${u.repoId}/${u.filename}`} variant="attention">
    <PresetCard.Header>
      <PresetCard.Title>
        {u.repoId}
        <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>
      </PresetCard.Title>
      <PresetCard.Meta>
        {u.sizeDelta != null && (
          <PresetCard.MetaItem color={u.sizeDelta > 0 ? "accent" : "dimmed"}>
            {u.sizeDelta > 0 ? "+" : "−"}{formatBytes(Math.abs(u.sizeDelta))}
          </PresetCard.MetaItem>
        )}
      </PresetCard.Meta>
      <Tooltip label="Coming in v2.1">
        <div style={{ display: "inline-flex" }}>
          <Button variant="subtle" size="xs" disabled>Update</Button>
        </div>
      </Tooltip>
    </PresetCard.Header>
    <PresetCard.Description>
      {u.filename} · <Code>{u.currentBlobSha256.slice(0, 7)}</Code> → <Code>{u.latestBlobSha256.slice(0, 7)}</Code>
    </PresetCard.Description>
  </PresetCard.Card>
  ```

### 6. Host app — `SavePathStrip.tsx` + `SavePathStrip.module.css`

- Remove `<span className={classes.label}>Saving to:</span>`.
- Replace text `<button className={classes.changeBtn}>Change…</button>` with `<ActionIcon variant="subtle" size="sm" aria-label="Change save path">` wrapped in `<Tooltip label="Change save path">`, icon = `IconFolderOpen` (size 14) from `@tabler/icons-react`.
- Keep `sourceLabel` suffix (`(default)` / `(pinned by MODELS_DIR env var)`) unchanged.
- CSS: delete `.label` and `.changeBtn` blocks; keep `.strip`, `.path`, `.source`.

### 7. Host app — Playwright E2E (new)

- Add `tests/e2e/models-browse.spec.ts` covering AC-1 and AC-2:
  - Navigate to Models tab.
  - Assert the `.controlBar` row contains both a `SortChips` element and a `<TextInput>` with a leading search icon.
  - Type "qwen" and assert the results list re-renders.
  - Assert no DOM node matches `text=/VRAM free/i`.
- Add assertions for AC-3 in the same file (SavePathStrip visible, no "Saving to:" / "Change" strings present, `aria-label="Change save path"` present on an element).

### 8. Host app — `src/package.json`

- Bump `"@bonobo/ui": "^0.7.14"` → `"^0.8.0"`.
- Run `bun install` from repo root.

## Release sequencing

1. Activate live-source link so HMR propagates library edits:
   ```bash
   ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
   bun run dev:hot
   ```
2. Implement library primitives + reimplement existing `PresetCard` wrapper on them. Verify settings Model panel visually identical (manual + Storybook).
3. Port host surfaces (2–6) one at a time. Add Playwright spec (step 7). Verify by running through all three tabs locally.
4. Deactivate the symlink: `rm ~/bonobo-terminal/src/node_modules/@bonobo/ui && bun install`.
5. Publish library — **Verdaccio first, federation asset second:**
   ```bash
   cd ~/bonobo-ui
   npm version minor
   git push --follow-tags
   # Gitea Actions (.gitea/workflows/release.yml) runs and performs, in this order:
   #   a. npm publish to Verdaccio       ← required for step 6 to succeed
   #   b. upload federation bundle to Gitea release assets   ← only runtime /components viewer
   # A failure in (b) does NOT block the host upgrade, only the /components runtime viewer.
   ```
6. Bump host pin in `src/package.json` → `"^0.8.0"`, run `bun install`, commit.
7. Run the verification gates listed under **Verification** below.

**Rollback:** If `@bonobo/ui@0.8.0` ships a regression after step 6, revert the host pin to `^0.7.14` and `bun install`. Verdaccio retains prior versions; no data migration is involved because no persistent state depends on the library version. Fix forward with `0.8.1`.

## Verification

- **AC-6:** `cd src && bun run typecheck` passes.
- **AC-7:** `cd src && bun run build` passes with `target: "esnext"`.
- **AC-8:** `cd src && bun run lint:css` — 0 errors, warning count drops by ≥2.
- **AC-4 regression guard:** Visual inspection of Settings Model panel in dev + Storybook `mode="local"` + `mode="remote"` stories match pre-refactor screenshots.
- **Playwright:** `bun run test:e2e` — new `models-browse.spec.ts` passes (covers AC-1, AC-2, AC-3).
- **Manual smoke test:**
  - Models → Browse: search + sort chips on one row; no VRAM readout in sidebar; cards match Settings styling; expand files works; gated "Accept on HF" anchor works.
  - Models → Installed: cards match styling; delete menu + modal work; orphans section renders correctly.
  - Models → Updates: cards render with yellow attention border; Update button tooltip shows "Coming in v2.1".
  - SavePathStrip: `IconFolderOpen` icon button opens SavePathModal; `(default)` suffix visible; env-pinned state (`MODELS_DIR=/foo bun run dev`) hides the button, shows source suffix.

## Risk

- **Settings regression risk.** Reimplementing the wrapper must preserve class names, DOM structure, and `data-*` attributes. Mitigation: AC-4 + existing `mode="local"` / `mode="remote"` Storybook stories serve as the regression guard; Playwright smoke (step 7) catches runtime breakage.
- **Nested-interactive pitfall.** Browse / Installed / Updates use `PresetCard.Card` (non-interactive shell) because their rows contain interactive children. Using `PresetCard.Button` would produce invalid HTML — prevented at the type level by keeping the two as separate primitives with non-overlapping prop shapes.
- **Library version churn.** Requires a `@bonobo/ui` minor release coordinated with the host pin bump. Standard flow; rollback path documented above.
- **Partial release failure.** Federation-bundle upload failing after Verdaccio publish only stales the `/components` runtime viewer — the host upgrade still works. Ordering documented in step 5.

## Commits

At minimum:
- **Library (bonobo-ui):** one commit — primitives + wrapper reimplementation + CSS file rename + three new stories.
- **Host (bonobo-terminal):** one commit — pin bump + port of five host surfaces (BrowseTab, ModelResultCard, InstalledTab, UpdatesTab, SavePathStrip) + Playwright spec.

The host commit can be split per surface if review feels tight, but the surfaces share the library dependency, so keeping them in one commit avoids leaving a broken intermediate state on `main`.
