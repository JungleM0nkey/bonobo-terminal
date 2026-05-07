# Bonobo UI Migration Summary

## Goal

Decouple bonobo-terminal from `@mantine/core` by migrating to `@bonobo/ui` primitives.

## What Was Done

### Phase 1: Enhanced Primitives with Missing Props

Added Mantine-compatible props to `@bonobo/ui` primitives:

| Primitive | Props Added |
|----------|-----------|
| **Button** | `radius`, `fullWidth`, `loading`, `compact-xs`, `compact-sm` sizes |
| **Select** | `w` (width), `clearable`, `placeholder` |
| **TextInput** | `description` |
| **Textarea** | `label` |
| **NumberInput** | `w` (width) |
| **Modal** | `radius`, `centered`, `classNames` (body only) |
| **Divider** | `labelPosition` (`left`, `center`, `right`) |
| **Drawer** | `size` as number |

### Phase 2: Migrated Files

Successfully migrated **15 files** from `@mantine/core` to `@bonobo/ui`:

| File | Migrated Components |
|------|---------------------|
| `InferenceTuning.tsx` | `useDebouncedValue` hook |
| `ModelPanel.tsx` | `Button` |
| `SpeedTestModal.tsx` | `Modal`, `Button` |
| `UpdatePanel.tsx` | `Button` |
| `HFModelDetail.tsx` | `Stack`, `Text`, `Loader`, `Alert`, `Button` |
| `HFCreatePresetModal.tsx` | `Modal`, `Stack`, `TextInput`, `Textarea`, `Button` |
| `VersionDropdown.tsx` | `Select` |
| `SshSettings.tsx` | `Divider` |
| `TunnelDashboard.tsx` | `Divider` |
| `ChatErrorBoundary.tsx` | `Stack`, `Text` |
| `HFModelCard.tsx` | `Collapse` |
| `HuggingFaceModels.tsx` | `Stack`, `Select`, `Text`, `Loader` |
| `RightPanel.tsx` | `Modal` |
| `KnowledgeView.tsx` | `Modal` |
| `ScreenshotsView.tsx` | `Modal` |

## What's Left

### Complex Mantine APIs Not Supported

The following files still use `@mantine/core` because they rely on Mantine-specific APIs that `@bonobo/ui` primitives don't support (and likely shouldn't — these are edge cases):

| File | Reason |
|------|--------|
| `InferenceTuning.tsx` | `NumberInput` uses `radius={0}` styling, `Select` uses `searchable`, `allowDeselect`, `renderOption` |
| `GeneralSettingsTab.tsx` | `Select` uses `radius={0}`, `styles` prop with custom input styling, `allowDeselect={false}` |
| `AgentsPanel.tsx` | `Select` uses `searchable`, `allowDeselect={false}`, `renderOption`, `rightSection`, custom `styles` |
| `McpServerSettings.tsx` | `Select` uses `label` prop and custom `styles` |
| `ExternalSourceSettings.tsx` | `Select` uses Mantine combobox API |
| `CliToolSettings.tsx` | `Select` uses Mantine combobox API |
| `SettingsDrawer.tsx` | `Drawer` uses `lockScroll`, complex `styles` prop |
| `ProjectDetail.tsx` | `Tabs` is a compound component with nested Tab components |
| `ChatInput.tsx` | `CopyButton` is a compound component with render props |
| `AppLayout.tsx` | `AppShell` is a complex layout system |

### Pre-existing TypeScript Errors

These errors exist in the codebase independent of the migration:

| File | Error |
|------|-------|
| `ChatMessages.tsx:182` | React ref type mismatch between terminal and bonobo-ui React versions |
| `ProjectCodeEditor.tsx:21` | Unused import `IconMinus` |
| `HuggingFaceModels.tsx:184` | `e.target` on `string` type (event handler bug) |
| `InferenceTuning.tsx:198` | `OverrideValues` iteration issue |
| `useChatActions.ts:220-251` | Missing `sortOrder` property in `Conversation`/`StoredConversation` types |

## API Gaps Summary

### Primitives with Full Mantine Parity

These primitives now support all commonly-used Mantine props:
- ✅ **Text** — `mt`, `mb`, `ms`, `me`, `px`, `py`, `pt`, `fs`, `td`, `c`, `fw`, `ff`, `ta`, `lineClamp`, `truncate`
- ✅ **Group** — `mt`, `mb`, `ms`, `me`, `ml`, `gap`
- ✅ **Paper** — `px`, `py`, `pos`
- ✅ **Loader** — `my`
- ✅ **Badge** — `outline` variant, `dot` variant
- ✅ **Stack** — `mt`, `mb`, `gap`
- ✅ **Button** — `compact-xs`, `compact-sm`, `radius`, `fullWidth`, `loading`, `leftSection`
- ✅ **Modal** — `title` (ReactNode), `size`, `centered`, `classNames`, `radius`, `withCloseButton`
- ✅ **Drawer** — `position`, `size` (number or string), `title`, `withCloseButton`
- ✅ **TextInput** — `label`, `description`, `styles`, `leftSection`, margin props
- ✅ **Textarea** — `variant`, `label`, `autosize`, `minRows`, `maxRows`
- ✅ **Select** — `size`, `w`, `clearable`, `placeholder`, `data` (array or string list)
- ✅ **NumberInput** — `size`, `w`, `min`, `max`, `step`, `value` (string | number)
- ✅ **PasswordInput** — `size`, `styles`, `error`, `visibilityToggle`
- ✅ **Divider** — `label`, `labelPosition`, `orientation`

### Primitives with Incomplete Mantine Support

| Mantine Prop | Primitive | Status |
|-------------|-----------|--------|
| Select `searchable` | Select | Not supported — native `<select>` cannot be searched |
| Select `allowDeselect` | Select | Not needed — `clearable` handles null |
| Select `renderOption` | Select | Not supported — render function for custom option rendering |
| Select `rightSection` | Select | Not supported |
| Select `styles` | Select | Partially supported via `style` prop |
| Button `color` | Button | Supported via variant system |
| Button `compact` sizes | Button | Supported (`compact-xs`, `compact-sm`) |
| NumberInput `hideControls` | NumberInput | Not applicable — always shows controls |
| Modal `onTransitionEnd` | Modal | Not supported — no CSS transitions |
| Modal `padding` | Modal | Not needed — content fills space |
| Drawer `lockScroll` | Drawer | Not supported — would need body scroll lock |
| Drawer `styles` | Drawer | Partially supported via `style` prop |
| TextInput `description` | TextInput | Supported |
| Tabs compound component | Tabs | Would need full compound component implementation |
| CopyButton compound component | CopyButton | Would need render prop pattern |
| AppShell layout system | AppShell | Would need full layout system |

## Recommendation

For the 10 remaining files, consider:

1. **Keep using Mantine for complex cases** — AppShell, Tabs, CopyButton are compound components with complex state management. Reimplementing them in bonobo-ui would be significant work.

2. **Accept mixed dependency** — bonobo-terminal can remain partially dependent on `@mantine/core` for edge cases while using `@bonobo/ui` for most components.

3. **Incremental migration** — If full decoupling is required, tackle one component at a time starting with the simplest (Select replacements in ExternalSourceSettings, CliToolSettings).

## Files Status

```
MIGRATED (15 files):
✅ components/settings/ModelPanel.tsx
✅ components/settings/SpeedTestModal.tsx
✅ components/settings/UpdatePanel.tsx
✅ components/settings/HFModelDetail.tsx
✅ components/settings/HFCreatePresetModal.tsx
✅ components/settings/HuggingFaceModels.tsx
✅ components/viewer/VersionDropdown.tsx
✅ components/settings/SshSettings.tsx
✅ components/settings/TunnelDashboard.tsx
✅ components/chat/ChatErrorBoundary.tsx
✅ components/settings/HFModelCard.tsx
✅ components/layout/RightPanel.tsx
✅ components/knowledge/KnowledgeView.tsx
✅ components/screenshots/ScreenshotsView.tsx
✅ components/settings/InferenceTuning.tsx (partial - useDebouncedValue only)

REQUIRES COMPLEX REIMPLEMENTATION (10 files):
❌ components/settings/InferenceTuning.tsx (NumberInput, Select complex APIs)
❌ components/settings/GeneralSettingsTab.tsx (Select with styles)
❌ components/settings/AgentsPanel.tsx (Select with searchable, renderOption)
❌ components/settings/McpServerSettings.tsx (Select with label)
❌ components/settings/ExternalSourceSettings.tsx (Select combobox)
❌ components/settings/CliToolSettings.tsx (Select combobox)
❌ components/settings/SettingsDrawer.tsx (Drawer with lockScroll)
❌ components/projects/ProjectDetail.tsx (Tabs compound)
❌ components/chat/ChatInput.tsx (CopyButton compound)
❌ components/layout/AppLayout.tsx (AppShell layout)
```
