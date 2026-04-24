# Models tab — PresetCard unification + action polish

**Date:** 2026-04-24
**Status:** Design approved, pending implementation plan
**Owner:** Ilya (ishevch@pm.me)

## Motivation

The Models tab (`src/views/models/`) drifted visually from the Settings Model panel since the HF Portal v2 landed. Browse, Installed, and Updates each render their own ad-hoc row styles (one `Card`, two inline `<Group>` blocks with different border colors), none of which pick up the mono typography + 8×10 padding + hover-fill + border-left-accent vocabulary that Settings presets use. The control surface around them carries prose that's load-bearing for no one: a "SAVING TO:" label above every tab, a redundant "VRAM free: X GB" readout in the Browse sidebar, and a text "Change…" button that could be a single icon.

This spec unifies the three tabs' row rendering against a shared `PresetCard` primitive in `@bonobo/ui`, compacts the control surface, and swaps the SavePathStrip's action affordance to an icon.

## Goals

- All three Models tabs render rows using the same `@bonobo/ui` primitive as Settings preset cards.
- Browse search moves inline with the sort chips on a single horizontal strip.
- Redundant chrome is removed: "SAVING TO:" label, "VRAM free:" readout, and prose "Change…" button.
- Settings Model panel renders **byte-for-byte identically** to current main after the library refactor (regression guard).

## Non-goals

- No changes to Models tab data fetching, store wiring, or SavePathModal flow.
- No changes to the InstalledTab orphan-files section (structurally different — dual-action row with a pending-feature tooltip).
- No changes to chat/SSE/tool pipelines or any non-Models surface.
- No redesign of the facet sidebar's filter controls (`SquareToggle` facet rows) — only the VRAM readout at the top is removed.

## User-visible changes

| Surface | Before | After |
|---|---|---|
| SavePathStrip | `SAVING TO: /path (default) [Change…]` | `/path (default) [📁]` (icon = `IconFolderOpen`) |
| Browse search | Plain `<TextInput variant="terminal">` on its own row above SortChips | `<TextInput size="sm" leftSection={<IconSearch size={14}/>}>` right-aligned on the same row as SortChips |
| Browse sidebar top | `VRAM free: X GB` with tooltip | (removed) |
| Browse result card | Bespoke `Card` with repo name + text tags, expandable siblings | `PresetCard.Root` with dotted meta cluster, badge tokens, single description line |
| Installed row | Inline `<Group>` with grey 1px border | `PresetCard.Root` (matches Settings styling) |
| Update row | Inline `<Group>` with hardcoded yellow border | `PresetCard.Root variant="attention"` |

## Architecture

**Approach:** Compound primitive + flavor wrappers (Mantine/Radix idiom).

`@bonobo/ui`'s `PresetCard` is extended with a family of compound-component primitives. The existing `<PresetCard preset={...} mode="local"|"remote">` signature survives as a thin wrapper that composes the primitives internally — Settings callsites do not change. The three Models tabs compose the primitives directly with their own domain shapes (`HFSearchResult`, `InstalledModel`, `UpdateStatus`) so the library stays free of `@bonobo/shared-schemas` coupling.

### Primitive API (new `@bonobo/ui` exports)

```tsx
<PresetCard.Root
  asButton?: boolean          // true → <button>, false → <div>. default true
  onClick?: () => void
  active?: boolean            // data-active attribute: border-left accent + hover-fill
  loading?: boolean           // data-loading: pointer-events:none + bottom loading bar
  variant?: "filled" | "attention"  // attention = yellow border (update look)
  disabled?: boolean
  children: ReactNode
>
  <PresetCard.Header>           // flex space-between row
    <PresetCard.Title>          // mono 11px 600, truncating
      {text}
      <PresetCard.Badge color="blue" | "yellow" | "gray" | "teal">…</PresetCard.Badge>
    </PresetCard.Title>
    <PresetCard.Meta>           // mono 9px dimmed cluster, dot-separated
      <PresetCard.MetaItem tone="default" | "accent" | "dimmed">…</PresetCard.MetaItem>
    </PresetCard.Meta>
  </PresetCard.Header>

  <PresetCard.Description>      // single-line mono 9px dimmed
    {text}
  </PresetCard.Description>

  <PresetCard.Footer>           // optional; tags + misc right-aligned content
    <PresetCard.Tags>…</PresetCard.Tags>
  </PresetCard.Footer>

  <PresetCard.Actions>          // top-right slot for buttons/icons/menus
    …
  </PresetCard.Actions>

  <PresetCard.Expanded open={…}>  // Collapse wrapper for expandable payloads
    …
  </PresetCard.Expanded>
</PresetCard.Root>
```

### Constraints

- `asButton={false}` is required by Browse / Installed / Updates because their rows contain interactive children (expand toggle, Menu, ActionIcon, Tooltip + Button); nested interactive elements inside a `<button>` are invalid HTML.
- `variant="attention"` replaces the current `.cardUpdate` yellow-border special case — generic, reusable across tabs.
- `PresetCard.Badge` uses a 4-color palette (`blue`/`yellow`/`gray`/`teal`) backed by existing `--bonobo-color-*-5` tokens; it does **not** wrap Mantine's `<Badge>` — it's a new compact 9px mono badge optimized for the title row.
- `src/components/PresetCard/ModelPanel.module.css` → `PresetCard.module.css` (rename only — class names don't change, so Settings output is identical).

## Implementation surfaces

### 1. `@bonobo/ui` (library)

**Files to add:**
- `src/components/PresetCard/Root.tsx`
- `src/components/PresetCard/Header.tsx`
- `src/components/PresetCard/Title.tsx`
- `src/components/PresetCard/Meta.tsx` (exports `Meta` + `MetaItem`)
- `src/components/PresetCard/Badge.tsx`
- `src/components/PresetCard/Description.tsx`
- `src/components/PresetCard/Tags.tsx` (wraps the existing tag-icon layout)
- `src/components/PresetCard/Actions.tsx`
- `src/components/PresetCard/Footer.tsx`
- `src/components/PresetCard/Expanded.tsx` (Collapse wrapper)

**Files to modify:**
- `src/components/PresetCard/PresetCard.tsx` — reimplement on primitives; keep `{ preset, mode, isActive, isLoading, onSelect, llamaStatus, measuredSpeed, disabled }` API exactly as-is.
- `src/components/PresetCard/index.ts` (new or updated) — attach primitives as static properties: `PresetCard.Root = Root; PresetCard.Header = Header; …`
- `src/index.ts` — export primitives.
- `src/components/PresetCard/ModelPanel.module.css` → renamed to `PresetCard.module.css`.

**Version bump:** `0.7.x` → `0.8.0` (minor — new exports, no breakage).

### 2. Host app — `BrowseTab.tsx`

- Merge `.searchBar` and `.sortRow` CSS blocks into one `.controlBar` with `display: flex; align-items: center; gap: var(--space-2); padding: 6px var(--space-3); border-bottom: 1px solid var(--bonobo-color-border);`.
- Move `<TextInput>` after `<SortChips>` in JSX; apply `style={{ marginLeft: "auto", width: 260 }}`, `size="sm"`, `leftSection={<IconSearch size={14} />}`.
- Under ~720px container width, apply `flex-wrap: wrap` and drop search to second line.
- Delete the `<Tooltip><Text className={classes.vramReadout}>` block (lines 246–258).
- Delete the `.vramReadout` CSS class.
- `freeVramMB` continues to be passed to `ModelResultCard` — only the sidebar display is removed.

### 3. Host app — `ModelResultCard.tsx`

- Rewrite on primitives (see Section 2 of main design above for the JSX).
- Apply `variant="attention"` when `hasUpdate`, otherwise `variant="filled"` (default).
- Delete `ModelResultCard.module.css` entirely.

### 4. Host app — `InstalledTab.tsx`

- Rewrite the installed-rows JSX block (lines 147–187) on primitives (see Section 3 of main design above).
- Filename moves from title into description; vision flag promotes from a " · vision" suffix to a `<Badge color="teal">VISION</Badge>`.
- Replace `<Button variant="subtle" size="xs" style={{ padding: "4px" }}>` with `<ActionIcon variant="subtle" size="sm">` (proper icon-button semantics, no inline padding override).
- Orphans section (lines 208–257): **untouched**.
- Delete-confirmation modal: **untouched**.

### 5. Host app — `UpdatesTab.tsx`

- Rewrite the update-rows JSX block (lines 27–49) on primitives with `variant="attention"` (see Section 4 of main design above).
- SHA diff + size delta move into the description + meta slots.
- Disabled `Update (coming in v2.1)` becomes `Update` wrapped in a `<Tooltip label="Coming in v2.1">`.

### 6. Host app — `SavePathStrip.tsx` + `SavePathStrip.module.css`

- Remove `<span className={classes.label}>Saving to:</span>`.
- Replace text `<button className={classes.changeBtn}>Change…</button>` with `<ActionIcon variant="subtle" size="sm" aria-label="Change save path">` wrapped in `<Tooltip label="Change save path">`, icon = `IconFolderOpen` (size 14) from `@tabler/icons-react`.
- Keep `sourceLabel` suffix (`(default)` / `(pinned by MODELS_DIR env var)`) unchanged.
- CSS: delete `.label` and `.changeBtn` blocks; keep `.strip`, `.path`, `.source`.

### 7. Host app — `src/package.json`

- Bump `"@bonobo/ui": "^0.7.14"` → `"^0.8.0"`.
- Run `bun install` from repo root.

## Release sequencing

1. Activate live-source link so HMR propagates library edits:
   ```bash
   ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
   bun run dev:hot
   ```
2. Implement library primitives + reimplement existing `PresetCard` wrapper on them.
3. Verify Settings Model panel renders identically to current main (manual + Storybook snapshot).
4. Port host surfaces (2–6) one at a time.
5. Deactivate the symlink: `rm ~/bonobo-terminal/src/node_modules/@bonobo/ui && bun install`.
6. Publish library: `cd ~/bonobo-ui && npm version minor && git push --follow-tags` — Gitea Actions runs the `release.yml` workflow, publishes `0.8.0` to Verdaccio + uploads the federation bundle as a release asset.
7. Bump host pin, `bun install`, commit.

## Verification

- `cd src && bun run typecheck` — passes (primitive children typing, correct export shape).
- `cd src && bun run lint:css` — 0 errors; warning count drops by at least 2 (deleted `ModelResultCard.module.css` and `.changeBtn` raw-hex rules).
- `cd src && bun run build` — passes with `target: "esnext"`; no new top-level-await requirements.
- **Manual smoke test (no automated E2E exists for these surfaces):**
  - Settings → Model panel: local + remote preset lists visually identical to current main.
  - Models → Browse: search + sort chips on one row; no VRAM readout in sidebar; cards match Settings styling; expand files works; gated "Accept on HF" anchor works.
  - Models → Installed: cards match styling; delete menu + modal work; orphans section renders correctly.
  - Models → Updates: cards render with yellow attention border; Update button tooltip shows "Coming in v2.1".
  - SavePathStrip: `IconFolderOpen` icon button opens SavePathModal; `(default)` suffix visible; env-pinned state (`MODELS_DIR=/foo bun run dev`) hides the button, shows source suffix.

## Risk

- **Settings regression risk.** Reimplementing the `PresetCard` wrapper on primitives must preserve class names, DOM structure, and CSS tokens exactly. Mitigation: keep CSS classes identical (only rename the file); verify against Storybook snapshots before releasing the library.
- **Nested-interactive pitfall.** All three Models tabs use `asButton={false}` because their rows contain interactive children. Forgetting this would produce invalid HTML and break the expand-files toggle in Browse. Verification covered by the smoke test.
- **Library version churn.** Requires a `@bonobo/ui` minor release coordinated with the host pin bump. Standard flow — same as every prior `@bonobo/ui` upgrade in this repo.

## Commits

At minimum:
- **Library (bonobo-ui):** one commit — primitives + wrapper reimplementation + CSS file rename.
- **Host (bonobo-terminal):** one commit — pin bump + port of all five host surfaces (BrowseTab, ModelResultCard, InstalledTab, UpdatesTab, SavePathStrip).

The host commit can be split per surface if review feels tight, but the surfaces share the library dependency, so keeping them in one commit avoids leaving a broken intermediate state on main.
