# Mantine → @bonobo/ui Full Decoupling Roadmap

**Date:** 2026-04-16
**Status:** Scope locked, not started
**Supersedes:** earlier `mantine-migration-roadmap.md` draft (pre-v0.6.0)
**Companion:** `mantine-migration-status.md` (migration progress report)

## Goals

1. Zero `@mantine/*` imports in bonobo-terminal (core, hooks, notifications).
2. Native, first-class `@bonobo/ui` components — not Mantine clones. API should feel like `@bonobo/ui`, not like it was scraped from Mantine's docs.
3. No regressions in settings UI, chat input, project tabs, app layout, or notifications UX.

## Scope (locked 2026-04-16)

- Full decoupling — remove `@mantine/core`, `@mantine/hooks`, `@mantine/notifications`, `postcss-preset-mantine`.
- Build a native `@bonobo/ui` notifications system (no `sonner`, no Mantine re-export).
- Ship a **searchable** Select — custom combobox, not a wrapped native `<select>`.
- Replace `AppShell` with a bonobo-native layout primitive (distinct API, not a Mantine copy).
- Library work happens in `~/bonobo-ui`; app migration happens in `bonobo-terminal`.

## Current State (verified 2026-04-16)

| Area | Files | Notes |
|------|-------|-------|
| `@mantine/core` | 10 | ChatInput, AppLayout, ProjectDetail, SettingsDrawer, AgentsPanel, InferenceTuning, GeneralSettingsTab, McpServerSettings, ExternalSourceSettings, CliToolSettings |
| `@mantine/notifications` | 5 | main.tsx provider + KnowledgeView, ProjectCodeEditor, ProjectsView, ProjectDetail, ChatInput |
| `@mantine/hooks useDebouncedValue` | 2 | useModelPanelState.ts, ApiKeysSection.tsx (trivial — `@bonobo/ui` already exports it) |
| Pre-existing TS errors | 5 | ChatMessages, ProjectCodeEditor, HuggingFaceModels, InferenceTuning, useChatActions |

`@bonobo/ui` 0.6.0 already exports: `Select` (native), `NumberInput`, `Drawer`, `CopyIconButton`, `useDebouncedValue`, `Tabs` (verify), `BonoboProvider`, `useColorScheme`.

Gaps blocking full decoupling:
- **Select** — missing `searchable`, `renderOption`, `allowDeselect`, `radius={0}`, `styles` escape hatch, `rightSection`. The searchable requirement forces a rewrite from native `<select>` to a custom combobox.
- **Drawer** — missing `lockScroll`, `styles` escape hatch.
- **Tabs** — exists but compound API needs verification against `ProjectDetail.tsx` usage.
- **CopyButton** — `CopyIconButton` exists but no render-prop variant.
- **Notifications** — not implemented.
- **AppShell** — not implemented.

## Roadmap

```
Tier 0 → Tier 1 → Tier 2 → Tier 3 → Tier 4
Quick     Extend     New        Migrate    Remove
wins      existing   components files      Mantine
```

### Tier 0 — Quick wins (bonobo-terminal only, no library release)

**Effort:** <1 hour. **Blocks:** nothing.

- [ ] Swap `useDebouncedValue` imports in `useModelPanelState.ts`, `ApiKeysSection.tsx` from `@mantine/hooks` → `@bonobo/ui`.
- [ ] Fix pre-existing TS errors:
  - `ChatMessages.tsx:182` — React ref type mismatch between terminal and bonobo-ui React versions.
  - `ProjectCodeEditor.tsx:21` — drop unused `IconMinus` import.
  - `HuggingFaceModels.tsx:184` — event handler typed against `string` instead of event.
  - `InferenceTuning.tsx:198` — `OverrideValues` iteration fix.
  - `useChatActions.ts:220-251` — missing `sortOrder` on `Conversation`/`StoredConversation`.

**Exit:** `cd src && bun run typecheck` clean.

### Tier 1 — Extend existing `@bonobo/ui` primitives (library release: v0.7.0)

Scope: enhance existing components; no new exports.

#### Select — native `<select>` → custom combobox

The current `Select` wraps `<select>`. That can never support `searchable` or `renderOption`. Rebuild as a custom combobox — with a **bonobo-native API**, not Mantine's.

Proposed API:

```tsx
<Select
  data={options}                          // existing
  value={value}                           // existing
  onChange={setValue}                     // existing
  w={160}                                 // existing
  size="xs"                               // existing
  radius={0}                              // NEW — square corners
  searchable                              // NEW — typed input filters options
  filter={(q, opt) => …}                  // NEW — custom filter fn (optional)
  renderOption={(opt) => …}               // NEW — custom option row
  styles={{ input, dropdown, option }}    // NEW — scoped escape hatch
  allowDeselect={false}                   // NEW — suppress clear
  rightSection={<Icon/>}                  // NEW — right slot
/>
```

Implementation: headless combobox, ARIA 1.2 listbox, keyboard nav (↑/↓/Enter/Esc/type-ahead), portal-positioned dropdown with flip/shift. Consider `@floating-ui/react` for positioning (already common in React ecosystems, small surface).

Do **not** copy Mantine's `<Combobox.Target>` / `<Combobox.Dropdown>` primitive split — one self-contained `<Select>` with rich props.

#### Drawer

- `lockScroll` prop — toggles `document.body.style.overflow: hidden` on open.
- `styles={{ root, header, body }}` — scoped escape hatch.

#### Button, NumberInput

Spot-fix `radius={0}` usages — most appear in Select-heavy rows, so will be covered by Select rebuild.

**Exit:** `@bonobo/ui@0.7.0` published to Verdaccio; ladle visual tests green; changelog written.

### Tier 2 — New `@bonobo/ui` components (library release: v0.8.0)

#### Tabs (compound) — verify existing, extend if needed

`@bonobo/ui` already exports `Tabs`. Confirm the compound API matches `ProjectDetail.tsx` usage:

```tsx
<Tabs value={tab} onChange={setTab} variant="pills">
  <Tabs.List>
    <Tabs.Tab value="files">Files</Tabs.Tab>
  </Tabs.List>
  <Tabs.Panel value="files">…</Tabs.Panel>
</Tabs>
```

If gaps exist, extend; otherwise move on.

#### CopyButton (render-prop)

Blocks `ChatInput.tsx`. `CopyIconButton` is icon-only — add a render-prop variant:

```tsx
<CopyButton value={text} timeout={1500}>
  {({ copied, copy }) => (
    <Tooltip label={copied ? "Copied" : "Copy"}>
      <ActionIcon onClick={copy}>{copied ? <IconCheck/> : <IconCopy/>}</ActionIcon>
    </Tooltip>
  )}
</CopyButton>
```

Reuses existing `useClipboard` hook; thin render-prop wrapper.

#### Notifications (native bonobo system)

Blocks 5 files + `main.tsx` provider. Not a Mantine port; not `sonner`.

```tsx
// main.tsx
<BonoboProvider>
  <NotificationsHost position="top-right" limit={5} />
  <App />
</BonoboProvider>

// anywhere
import { notify } from "@bonobo/ui";
notify.success({ title: "Saved", message: "…" });
notify.error({ title: "Upload failed", message: e.message });
notify({ color: "blue", title: "Info", message: "…", autoClose: 3000 });
notify.update(id, { message: "…" });
notify.dismiss(id);
```

Implementation: tiny external store (`useSyncExternalStore`) keyed in `@bonobo/ui`. `NotificationsHost` subscribes, renders a stack using the existing `Animated` primitive for enter/exit. Auto-dismiss via timer; pause-on-hover; click-to-dismiss. No context required — the `notify.*` singleton speaks to the store directly.

#### AppShell (bonobo-native layout)

Blocks `AppLayout.tsx`. CSS-grid-based layout, distinct from Mantine's flex approach.

```tsx
<AppShell
  header={{ height: 64 }}
  navbar={{ width: 260, breakpoint: "sm", collapsed: { mobile: true } }}
  aside={{ width: 320 }}
  footer={{ height: 24 }}
>
  <AppShell.Header>…</AppShell.Header>
  <AppShell.Navbar>…</AppShell.Navbar>
  <AppShell.Main>…</AppShell.Main>
  <AppShell.Aside>…</AppShell.Aside>
  <AppShell.Footer>…</AppShell.Footer>
</AppShell>
```

Internals: `grid-template-areas`, CSS vars for sizes, `ResizeObserver` for responsive collapse, optional `useMediaQuery` hook for breakpoints.

**Exit:** `@bonobo/ui@0.8.0` published; ladle stories + visual snapshots for each new component.

### Tier 3 — Migrate bonobo-terminal files

Only after v0.8.0 hits Verdaccio and is pinned in `src/package.json`.

Order (simplest → riskiest):

1. **Select-only files** — `McpServerSettings`, `ExternalSourceSettings`, `CliToolSettings`, `GeneralSettingsTab`, `AgentsPanel`.
2. **Multi-primitive files** — `InferenceTuning` (NumberInput + Select + Button).
3. **Drawer** — `SettingsDrawer` (lockScroll + styles now supported).
4. **Compound components** — `ProjectDetail` (Tabs), `ChatInput` (CopyButton).
5. **Notifications** — replace all 5 `@mantine/notifications` call sites with `notify.*`; replace `<Notifications />` in `main.tsx` with `<NotificationsHost />`.
6. **AppShell** — `AppLayout.tsx`. Last because most structural.

Per-file checklist: typecheck → dev-server smoke test → visual diff vs pre-migration screenshot.

### Tier 4 — Remove Mantine entirely

- [ ] `cd src && bun remove @mantine/core @mantine/hooks @mantine/notifications postcss-preset-mantine`.
- [ ] Drop `postcss-preset-mantine` from `src/postcss.config.*` if present.
- [ ] Verify `bun run build` (production) and `bun run dev` both succeed.
- [ ] Add CI guard: `grep -rE "@mantine/" src/` must return empty.

## Work Location

| Work | Repo |
|------|------|
| Tier 0 (quick wins + TS fixes) | bonobo-terminal |
| Tier 1 + 2 (library extensions + new components) | bonobo-ui (`~/bonobo-ui`) — release via Gitea Actions runner |
| Tier 3 (file migrations) | bonobo-terminal |
| Tier 4 (dep removal) | bonobo-terminal |

For library work, activate live-source mode during development:

```bash
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
# iterate with full HMR
# release when done:
cd ~/bonobo-ui && bun version minor && git push --follow-tags
# deactivate:
rm ~/bonobo-terminal/src/node_modules/@bonobo/ui
cd ~/bonobo-terminal && bun install
```

## Risks

- **Searchable Select** is the single biggest design lift. Keyboard nav, portal positioning, filtering, virtualization for long lists — ~1–2 days. `@floating-ui/react` adds ~8kb but removes most positioning complexity.
- **Notifications API shape** is user-facing across 5 files. Settle it in one design pass before implementation; re-migrating 5 files for an API change is painful.
- **AppShell regressions** — structural changes easily break layout in subtle ways. Screenshot-diff before/after.
- **Library pinning** — bonobo-terminal currently pins `@bonobo/ui@0.6.0` exactly. After each release bump, confirm Verdaccio serves the new tarball and `bun install` pulls it.

## Acceptance Criteria

- [ ] Zero `@mantine/*` imports in `src/`.
- [ ] Zero `@mantine/*` packages in `src/package.json`.
- [ ] `cd src && bun run typecheck` passes.
- [ ] `bun run build` passes.
- [ ] `bun run dev` runs; manual smoke test: open settings drawer, toggle tabs in ProjectDetail, copy a chat message, trigger a notification, resize the app layout.
- [ ] `@bonobo/ui@0.8.0+` published and consumed.

## Open Questions (non-blocking)

- Include `@floating-ui/react` as a bonobo-ui dep for Select dropdown positioning, or roll our own?
- Notification `notify` — default export or named? (Leaning named for tree-shaking.)
- AppShell — controlled vs uncontrolled nav collapse state? (Leaning uncontrolled + optional `onCollapse` callback.)
