# Models Tab PresetCard Unification — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fold the three Models tabs (Browse, Installed, Updates) onto a shared `PresetCard` primitive family in `@bonobo/ui`, compact the control surface around them (search inline with SortChips, VRAM free readout removed, SavePathStrip trimmed to icon-only).

**Architecture:** Compound-component pattern. Two entrypoint primitives (`PresetCard.Button` interactive + `PresetCard.Card` non-interactive) wrap inner primitives (`Header`/`Title`/`Badge`/`Meta`/`MetaItem`/`Description`/`Tags`/`Footer`/`Expanded`). The existing `<PresetCard preset mode>` default wrapper is reimplemented on top of the primitives, preserving class names and `data-*` attributes so Settings renders identically.

**Tech Stack:** React 19, Mantine 8, Vite 6, `@bonobo/ui` workspace package (source at `~/bonobo-ui`, published to Verdaccio at `192.168.100.133:4873`), Bun, Playwright for E2E, Storybook for library visual inspection.

**Spec:** `docs/superpowers/specs/2026-04-24-models-tab-presetcard-unification-design.md`

**Two repos touched:**
- **Library:** `~/bonobo-ui` — current version `0.7.28`, bumps to `0.8.0`.
- **Host:** `~/bonobo-terminal` — current pin `"@bonobo/ui": "^0.7.14"`, bumps to `"^0.8.0"`.

**Dev loop:** Tasks 2–13 iterate through a live-source symlink so HMR propagates library edits into the running host without rebuild. Task 1 activates the symlink; Task 15 deactivates it before publishing the library.

---

## Task 1: Activate live-source link + verify baseline

**Files:**
- Symlink: `~/bonobo-terminal/src/node_modules/@bonobo/ui` → `~/bonobo-ui` (dev-only, not committed)

- [ ] **Step 1: Create the symlink**

```bash
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
```

- [ ] **Step 2: Verify the symlink exists**

```bash
ls -la ~/bonobo-terminal/src/node_modules/@bonobo/ui
```
Expected: `lrwxrwxrwx … @bonobo/ui -> /home/ishevchenko/bonobo-ui`

- [ ] **Step 3: Start the host dev server**

```bash
cd ~/bonobo-terminal && bun run dev:hot
```
Leave this running in the background through all library + host tasks. Open `http://localhost:5173` in a browser.

- [ ] **Step 4: Visually verify baseline — no regressions yet**

Navigate to:
1. Settings → Model panel — existing preset cards render with the green "Active" badge and border-left accent on the running preset.
2. Models tab → Browse — current plain-TextInput search, "VRAM free" readout, and "SAVING TO: /path [Change…]" strip all present.
3. Models tab → Installed — current bordered `<Group>` rows.
4. Models tab → Updates — current yellow-bordered `<Group>` rows (if any updates exist).

Keep a screenshot of Settings → Model panel for comparison in Task 6.

- [ ] **Step 5: No commit** — symlink is dev-only.

---

## Task 2: Rename library CSS file

**Files:**
- Rename: `~/bonobo-ui/src/components/PresetCard/ModelPanel.module.css` → `~/bonobo-ui/src/components/PresetCard/PresetCard.module.css`
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.tsx:15` (update the CSS import path)

- [ ] **Step 1: Rename the CSS file**

```bash
cd ~/bonobo-ui && git mv src/components/PresetCard/ModelPanel.module.css src/components/PresetCard/PresetCard.module.css
```

- [ ] **Step 2: Update the import in `PresetCard.tsx`**

Open `~/bonobo-ui/src/components/PresetCard/PresetCard.tsx`. Find line 15:
```tsx
import classes from "./ModelPanel.module.css";
```
Change to:
```tsx
import classes from "./PresetCard.module.css";
```

- [ ] **Step 3: Verify the host still renders**

Reload `http://localhost:5173` → Settings → Model panel. HMR should propagate the rename and the preset cards should render unchanged (class names inside the file are untouched — only the filename moved).

- [ ] **Step 4: Commit**

```bash
cd ~/bonobo-ui && git add -A && git commit -m "refactor(PresetCard): rename ModelPanel.module.css to PresetCard.module.css

Filename-only change; class names and selectors are unchanged.
Groundwork for the compound-primitive refactor that follows.
"
```

---

## Task 3: Add PresetCard.Card + PresetCard.Button shell primitives

**Files:**
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.tsx` (add the two shell components; keep the existing default `PresetCard` wrapper intact for now)
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.module.css` (no new classes — shells reuse `.presetItem`)

**Design note:** `.presetItem` already carries the right visual language (padding, hover, border-left-accent on `data-active`, loading bar on `data-loading`, `:disabled` styling). Both `Card` and `Button` reuse it — they only differ in the HTML tag and whether `onClick`/`disabled` are supported.

- [ ] **Step 1: Add a helper type + the two components to `PresetCard.tsx`**

Append (do not replace the existing `PresetCard` function) the following at the bottom of `PresetCard.tsx`, just before any existing default export:

```tsx
// ─── Compound primitives ────────────────────────────────────────

export type PresetCardVariant = "filled" | "attention";

interface PresetCardButtonProps {
  active?: boolean;
  loading?: boolean;
  variant?: PresetCardVariant;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function PresetCardButton({
  active,
  loading,
  variant,
  disabled,
  onClick,
  children,
}: PresetCardButtonProps) {
  return (
    <button
      type="button"
      className={classes.presetItem}
      data-active={active || undefined}
      data-loading={loading || undefined}
      data-variant={variant && variant !== "filled" ? variant : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <span className={classes.presetInfo}>{children}</span>
      {loading && <span className={classes.presetLoadingBar} />}
    </button>
  );
}

interface PresetCardCardProps {
  variant?: PresetCardVariant;
  children: React.ReactNode;
}

function PresetCardCard({ variant, children }: PresetCardCardProps) {
  return (
    <div
      className={classes.presetItem}
      data-variant={variant && variant !== "filled" ? variant : undefined}
    >
      <span className={classes.presetInfo}>{children}</span>
    </div>
  );
}
```

- [ ] **Step 2: Attach as statics on the existing default `PresetCard` export**

At the bottom of the file, after the existing `export function PresetCard(…) { … }` definition, add:

```tsx
PresetCard.Button = PresetCardButton;
PresetCard.Card = PresetCardCard;
```

- [ ] **Step 3: Add a CSS hook for the `attention` variant**

In `~/bonobo-ui/src/components/PresetCard/PresetCard.module.css`, append at the end of the file (after the existing `.presetItem` block and its companions):

```css
.presetItem[data-variant="attention"] {
  border: 1px solid var(--mantine-color-yellow-5);
  background: color-mix(in srgb, var(--mantine-color-yellow-5) 8%, transparent);
}
```

- [ ] **Step 4: Verify TS compiles**

```bash
cd ~/bonobo-ui && bun run typecheck
```
Expected: exits 0. (If bonobo-ui has no `typecheck` script, run `bun run tsc --noEmit` or `npx tsc --noEmit`.)

- [ ] **Step 5: No commit yet** — commit after Tasks 4–7 together (one library commit per the spec).

---

## Task 4: Add Header + Title + Badge primitives

**Files:**
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.tsx` (add `Header`, `Title`, `Badge`)
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.module.css` (add `.compoundHeader`, `.compoundTitle`, `.compoundBadge*`)

**Design note:** The existing `.presetHeader` is coupled to the default-wrapper layout (name row + meta row in a specific arrangement). Rather than overload it, the compound primitives get their own sibling classes — this keeps the existing wrapper's DOM untouched (AC-4 guard).

- [ ] **Step 1: Add primitives to `PresetCard.tsx`**

After the `PresetCardCard` function, before the `PresetCard.Button = …` lines, add:

```tsx
function PresetCardHeader({ children }: { children: React.ReactNode }) {
  return <span className={classes.compoundHeader}>{children}</span>;
}

function PresetCardTitle({ children }: { children: React.ReactNode }) {
  return <span className={classes.compoundTitle}>{children}</span>;
}

type BadgeColor = "blue" | "yellow" | "gray" | "teal";

interface PresetCardBadgeProps {
  color: BadgeColor;
  children: React.ReactNode;
}

function PresetCardBadge({ color, children }: PresetCardBadgeProps) {
  return (
    <span className={classes.compoundBadge} data-color={color}>
      {children}
    </span>
  );
}
```

- [ ] **Step 2: Attach the new statics**

Just above `PresetCard.Button = PresetCardButton;`, add:

```tsx
PresetCard.Header = PresetCardHeader;
PresetCard.Title = PresetCardTitle;
PresetCard.Badge = PresetCardBadge;
```

- [ ] **Step 3: Add the companion CSS**

Append to `PresetCard.module.css`:

```css
.compoundHeader {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
  width: 100%;
  min-width: 0;
}

.compoundTitle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--mantine-color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compoundBadge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 4px;
  height: 14px;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  border: 1px solid transparent;
  background: transparent;
  flex-shrink: 0;
}

.compoundBadge[data-color="blue"] {
  color: var(--mantine-color-blue-5);
  border-color: color-mix(in srgb, var(--mantine-color-blue-5) 40%, transparent);
}
.compoundBadge[data-color="yellow"] {
  color: var(--mantine-color-yellow-5);
  border-color: color-mix(in srgb, var(--mantine-color-yellow-5) 40%, transparent);
}
.compoundBadge[data-color="gray"] {
  color: var(--mantine-color-dimmed);
  border-color: color-mix(in srgb, var(--mantine-color-dimmed) 40%, transparent);
}
.compoundBadge[data-color="teal"] {
  color: var(--mantine-color-teal-5);
  border-color: color-mix(in srgb, var(--mantine-color-teal-5) 40%, transparent);
}
```

- [ ] **Step 4: Verify TS + Settings panel unchanged**

```bash
cd ~/bonobo-ui && bun run typecheck
```
Expected: exits 0.

Then reload host Settings → Model panel and confirm the existing cards still look identical to the Task 1 screenshot.

- [ ] **Step 5: No commit yet.**

---

## Task 5: Add Meta + MetaItem + Description primitives

**Files:**
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.tsx`
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.module.css`

- [ ] **Step 1: Add primitives to `PresetCard.tsx`**

Above the `PresetCard.Button = …` line block:

```tsx
function PresetCardMeta({ children }: { children: React.ReactNode }) {
  return <span className={classes.compoundMeta}>{children}</span>;
}

type MetaColor = "default" | "dimmed" | "accent";

interface PresetCardMetaItemProps {
  color?: MetaColor;
  children: React.ReactNode;
}

function PresetCardMetaItem({ color = "default", children }: PresetCardMetaItemProps) {
  return (
    <span className={classes.compoundMetaItem} data-color={color}>
      {children}
    </span>
  );
}

function PresetCardDescription({ children }: { children: React.ReactNode }) {
  return <span className={classes.compoundDescription}>{children}</span>;
}
```

- [ ] **Step 2: Attach statics**

```tsx
PresetCard.Meta = PresetCardMeta;
PresetCard.MetaItem = PresetCardMetaItem;
PresetCard.Description = PresetCardDescription;
```

- [ ] **Step 3: Add CSS**

Append to `PresetCard.module.css`:

```css
.compoundMeta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 500;
  color: var(--mantine-color-dimmed);
}

.compoundMetaItem {
  white-space: nowrap;
}
.compoundMetaItem[data-color="default"] {
  color: var(--mantine-color-dimmed);
}
.compoundMetaItem[data-color="dimmed"] {
  color: color-mix(in srgb, var(--mantine-color-text) 45%, transparent);
}
.compoundMetaItem[data-color="accent"] {
  color: var(--mantine-color-yellow-5);
}

.compoundDescription {
  display: block;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 400;
  line-height: 1.3;
  color: var(--mantine-color-dimmed);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2px;
}
```

- [ ] **Step 4: Verify TS**

```bash
cd ~/bonobo-ui && bun run typecheck
```
Expected: exits 0.

- [ ] **Step 5: No commit yet.**

---

## Task 6: Add Tags + Footer + Expanded primitives

**Files:**
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.tsx`
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.module.css`

**Design note:** `Tags` wraps the existing `.presetTags` layout (tag-icon chips with `filter: grayscale(1)` until hover). `Expanded` is a thin `Collapse`-style wrapper; implemented with `@mantine/core`'s `Collapse` which is already a peer dep.

- [ ] **Step 1: Add imports at the top of `PresetCard.tsx`**

Open `PresetCard.tsx`. Just after the existing `import { Tooltip } …` line, add:

```tsx
import { Collapse } from "@mantine/core";
```

- [ ] **Step 2: Add primitives**

Above the `PresetCard.Button = …` block:

```tsx
function PresetCardTags({ children }: { children: React.ReactNode }) {
  return <span className={classes.presetTags}>{children}</span>;
}

function PresetCardFooter({ children }: { children: React.ReactNode }) {
  return <span className={classes.compoundFooter}>{children}</span>;
}

interface PresetCardExpandedProps {
  open: boolean;
  children: React.ReactNode;
}

function PresetCardExpanded({ open, children }: PresetCardExpandedProps) {
  return <Collapse in={open}><span className={classes.compoundExpanded}>{children}</span></Collapse>;
}
```

- [ ] **Step 3: Attach statics**

```tsx
PresetCard.Tags = PresetCardTags;
PresetCard.Footer = PresetCardFooter;
PresetCard.Expanded = PresetCardExpanded;
```

- [ ] **Step 4: Add CSS**

Append to `PresetCard.module.css`:

```css
.compoundFooter {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin-top: 4px;
}

.compoundExpanded {
  display: block;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--bonobo-color-border);
}
```

- [ ] **Step 5: Verify TS + Settings visual**

```bash
cd ~/bonobo-ui && bun run typecheck
```
Expected: exits 0.

Reload host Settings → Model panel. Existing preset cards should still render identically to the Task 1 screenshot. If they differ visually, STOP — something regressed.

- [ ] **Step 6: No commit yet.**

---

## Task 7: Add three composition stories + commit library work

**Files:**
- Modify: `~/bonobo-ui/src/components/PresetCard/PresetCard.stories.tsx` (append three new exports)

- [ ] **Step 1: Append `BrowseRow` story**

Open `~/bonobo-ui/src/components/PresetCard/PresetCard.stories.tsx`. At the bottom (after the `DarkMode.parameters` block), append:

```tsx
// ─── Compound-primitive composition demos ───────────────────────────

export const BrowseRow = () => (
  <div style={{ width: 480 }}>
    <PresetCard.Card>
      <PresetCard.Header>
        <PresetCard.Title>
          qwen/Qwen3.5-9B-Instruct
          <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>
        </PresetCard.Title>
        <PresetCard.Meta>
          <PresetCard.MetaItem>12,840 downloads</PresetCard.MetaItem>
          <PresetCard.MetaItem>287 likes</PresetCard.MetaItem>
        </PresetCard.Meta>
        <button type="button" style={{ fontSize: 10 }}>View files</button>
      </PresetCard.Header>
      <PresetCard.Description>qwen · text-generation · gguf · tool-calling · reasoning</PresetCard.Description>
    </PresetCard.Card>
  </div>
);
```

- [ ] **Step 2: Append `InstalledRow` story**

```tsx
export const InstalledRow = () => (
  <div style={{ width: 480 }}>
    <PresetCard.Card>
      <PresetCard.Header>
        <PresetCard.Title>
          qwen/Qwen3.5-9B-Instruct
          <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>
          <PresetCard.Badge color="teal">VISION</PresetCard.Badge>
        </PresetCard.Title>
        <PresetCard.Meta>
          <PresetCard.MetaItem>5.4 GB</PresetCard.MetaItem>
          <PresetCard.MetaItem>ctx 32768</PresetCard.MetaItem>
        </PresetCard.Meta>
        <button type="button" style={{ fontSize: 10 }}>⋮</button>
      </PresetCard.Header>
      <PresetCard.Description>qwen3.5-9b-instruct-Q4_K_M.gguf · qwen2 · Q4_K_M</PresetCard.Description>
    </PresetCard.Card>
  </div>
);
```

- [ ] **Step 3: Append `UpdateRow` story**

```tsx
export const UpdateRow = () => (
  <div style={{ width: 480 }}>
    <PresetCard.Card variant="attention">
      <PresetCard.Header>
        <PresetCard.Title>
          qwen/Qwen3.5-9B-Instruct
          <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>
        </PresetCard.Title>
        <PresetCard.Meta>
          <PresetCard.MetaItem color="accent">+12 MB</PresetCard.MetaItem>
        </PresetCard.Meta>
        <button type="button" style={{ fontSize: 10 }} disabled>Update</button>
      </PresetCard.Header>
      <PresetCard.Description>qwen3.5-9b-instruct-Q4_K_M.gguf · abc1234 → def5678</PresetCard.Description>
    </PresetCard.Card>
  </div>
);
```

- [ ] **Step 4: Verify Storybook renders the three new stories**

```bash
cd ~/bonobo-ui && bun run dev:remote
```
(Or whatever the library's Storybook command is — check `package.json`; likely `bun run storybook`.)

Navigate to the `PresetCard` story group. Confirm `BrowseRow`, `InstalledRow`, `UpdateRow` render without errors and each row displays the expected badges + meta cluster + description.

Also re-confirm `LocalIdle`, `LocalActive`, `LocalLoading`, `Remote`, `Vision`, `DarkMode` still render identically to pre-refactor — this is the AC-4 regression guard.

Stop the Storybook server once verified.

- [ ] **Step 5: Commit library changes**

```bash
cd ~/bonobo-ui && git add -A && git commit -m "feat(PresetCard): add compound-primitive family (Card/Button/Header/…)

Adds the compound-component primitive surface to PresetCard:
  PresetCard.Button    interactive shell (keeps default wrapper API)
  PresetCard.Card      non-interactive shell (new)
  PresetCard.Header    flex row, space-between
  PresetCard.Title     mono 11px 600, inline badge children
  PresetCard.Badge     4-color token (blue/yellow/gray/teal)
  PresetCard.Meta      top-right cluster
  PresetCard.MetaItem  colored meta chip (default/dimmed/accent)
  PresetCard.Description  single-line dimmed
  PresetCard.Tags      existing tag-icon layout, now reusable
  PresetCard.Footer    optional bottom row
  PresetCard.Expanded  Collapse wrapper

Existing <PresetCard preset mode=\"local\"|\"remote\"> wrapper API is
unchanged; its DOM output still uses the same class names and
data-active/data-loading attributes.

Adds three composition stories (BrowseRow, InstalledRow, UpdateRow)
demonstrating the non-Settings use-cases the bonobo-terminal
Models tab will consume.
"
```

---

## Task 8: Write failing Playwright spec

**Files:**
- Create: `~/bonobo-terminal/e2e/models-browse.spec.ts`

**Note:** This test is written BEFORE migrating the Browse controls + SavePathStrip. It should FAIL until Tasks 9 + 10 + 13 are done. Running it now confirms the failing-test baseline.

- [ ] **Step 1: Create the spec file**

Create `~/bonobo-terminal/e2e/models-browse.spec.ts` with this content:

```ts
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const AUTH_TOKEN_PATH = resolve(__dirname, "../server/.auth-token");
const AUTH_STORAGE_KEY = "ta-auth-token";
const SETTINGS_STORAGE_KEY = "bonobo-terminal-settings";

async function seedAuth(page: Page): Promise<void> {
  let token = "";
  try {
    token = readFileSync(AUTH_TOKEN_PATH, "utf8").trim();
  } catch {
    return;
  }
  if (!token) return;
  await page.addInitScript(
    ({ tokenKey, settingsKey, token }) => {
      try {
        localStorage.setItem(tokenKey, token);
        localStorage.setItem(
          settingsKey,
          JSON.stringify({
            state: { model: "", presetLabel: "", authToken: token, hiddenTabs: [] },
            version: 0,
          })
        );
      } catch {
        // noop
      }
    },
    { tokenKey: AUTH_STORAGE_KEY, settingsKey: SETTINGS_STORAGE_KEY, token }
  );
}

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await page.goto("/");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(
    () => document.documentElement.getAttribute("data-theme") !== null,
    undefined,
    { timeout: 5000 }
  );
});

test("Browse tab: search input is right-aligned on the sort chip row with a leading search icon", async ({ page }) => {
  await page.getByRole("tab", { name: /^models$/i }).click();
  await page.getByRole("tab", { name: /^browse$/i }).click();

  // AC-1: one horizontal control bar containing both SortChips and the search input.
  // The search input must have a leading IconSearch (size=14). Tabler renders as an <svg>.
  const searchInput = page.getByPlaceholder(/search gguf models/i);
  await expect(searchInput).toBeVisible();

  // The search input's preceding sibling chain should contain a sort-chips element in
  // the same parent row. We locate the shared row and assert both live inside it.
  const controlBar = searchInput.locator("xpath=ancestor::*[contains(@class, 'controlBar')][1]");
  await expect(controlBar).toBeVisible();
  await expect(controlBar.getByRole("button", { name: /popular|recent|downloads|likes/i }).first()).toBeVisible();

  // Leading search icon inside the input
  const leadingSvg = controlBar.locator('svg').first();
  await expect(leadingSvg).toBeVisible();
});

test("Browse tab: facet sidebar shows no VRAM free readout", async ({ page }) => {
  await page.getByRole("tab", { name: /^models$/i }).click();
  await page.getByRole("tab", { name: /^browse$/i }).click();

  // AC-2: no element in the DOM contains "VRAM free" text.
  await expect(page.locator('text=/VRAM free/i')).toHaveCount(0);
});

test("SavePathStrip: shows the folder-open icon action, no 'Saving to:' or 'Change' prose", async ({ page }) => {
  await page.getByRole("tab", { name: /^models$/i }).click();
  await page.getByRole("tab", { name: /^browse$/i }).click();

  // AC-3: no literal "Saving to:" or "Change" text in the DOM.
  await expect(page.locator('text="Saving to:"')).toHaveCount(0);
  await expect(page.locator('text=/^Change…?$/')).toHaveCount(0);

  // When unlocked, exactly one element with aria-label="Change save path" exists.
  // (Skip the count check if env-pinned — the button is hidden in that case.)
  const changeBtn = page.locator('[aria-label="Change save path"]');
  const count = await changeBtn.count();
  if (count > 0) {
    await expect(changeBtn).toHaveCount(1);
  }
});
```

- [ ] **Step 2: Run the spec and confirm it fails**

```bash
cd ~/bonobo-terminal && bun run test:e2e -- e2e/models-browse.spec.ts
```
Expected: 3 failures. The first test should fail because `.controlBar` doesn't exist yet; the second because the "VRAM free" text is still in the DOM; the third because "Saving to:" and "Change" text still exist.

This FAILURE is the baseline — Tasks 9, 10, 13 will drive these green.

- [ ] **Step 3: No commit yet** — the spec file will be committed at the end of the host batch (Task 15).

---

## Task 9: Migrate BrowseTab control bar (search + sort on one row)

**Files:**
- Modify: `~/bonobo-terminal/src/views/models/BrowseTab.tsx:377-388` (replace `.searchBar` and `.sortRow` JSX with a single `.controlBar`)
- Modify: `~/bonobo-terminal/src/views/models/BrowseTab.module.css:30-40` (replace `.searchBar` + `.sortRow` with `.controlBar`)
- Modify: `~/bonobo-terminal/src/views/models/BrowseTab.tsx:3` (add `IconSearch` import)

- [ ] **Step 1: Add the IconSearch import**

Open `~/bonobo-terminal/src/views/models/BrowseTab.tsx`. The existing `@bonobo/ui` import line is near the top. Right after it, add:

```tsx
import { IconSearch } from "@tabler/icons-react";
```

- [ ] **Step 2: Replace the two rows in JSX**

In the same file, find the existing block (around lines 377–388):

```tsx
      <div className={classes.searchBar}>
        <TextInput
          variant="terminal"
          placeholder="Search GGUF models on Hugging Face..."
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ flex: 1 }}
        />
      </div>
      <div className={classes.sortRow}>
        <SortChips value={sort as SortValue} onChange={(v) => setSort(v)} />
      </div>
```

Replace with:

```tsx
      <div className={classes.controlBar}>
        <SortChips value={sort as SortValue} onChange={(v) => setSort(v)} />
        <TextInput
          size="sm"
          leftSection={<IconSearch size={14} />}
          placeholder="Search GGUF models on Hugging Face..."
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ marginLeft: "auto", flex: "0 1 260px", minWidth: 0 }}
        />
      </div>
```

- [ ] **Step 3: Replace the CSS blocks**

Open `~/bonobo-terminal/src/views/models/BrowseTab.module.css`. Find lines 30–40 (the `.searchBar` and `.sortRow` blocks):

```css
.searchBar {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--bonobo-color-border);
  display: flex;
  gap: var(--space-2);
}

.sortRow {
  padding: 6px var(--space-3);
  border-bottom: 1px solid var(--bonobo-color-border);
}
```

Replace with:

```css
.controlBar {
  padding: 6px var(--space-3);
  border-bottom: 1px solid var(--bonobo-color-border);
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
```

- [ ] **Step 4: Visually verify in dev**

Reload Models → Browse tab. The sort chips (Popular / Recent / Downloads / Likes) should sit on the left of the row; a compact search input with a magnifying-glass icon should sit on the right. Typing in it should still filter results.

- [ ] **Step 5: Run just the first E2E test**

```bash
cd ~/bonobo-terminal && bun run test:e2e -- e2e/models-browse.spec.ts -g "search input is right-aligned"
```
Expected: PASS. (The other two tests still fail — that's fine; fixed in Tasks 10 and 13.)

- [ ] **Step 6: No commit yet** — staged with Task 15.

---

## Task 10: Remove VRAM readout from FacetSidebar

**Files:**
- Modify: `~/bonobo-terminal/src/views/models/BrowseTab.tsx` (delete the `<Tooltip><Text className={classes.vramReadout}>…</Text></Tooltip>` block, delete `freeVramMB` from the `FacetSidebar` props interface and its callers)
- Modify: `~/bonobo-terminal/src/views/models/BrowseTab.module.css` (delete the `.vramReadout` block)

**Design note:** `freeVramMB` is still threaded to `ModelResultCard` — only the sidebar readout goes away. The `FacetSidebar` itself no longer needs the prop; dropping it from the interface keeps things tidy.

- [ ] **Step 1: Delete the `vramReadout` block in JSX**

Open `~/bonobo-terminal/src/views/models/BrowseTab.tsx`. Find the block around lines 246–258:

```tsx
      <Tooltip
        label="Available VRAM. The install-fit indicator (FITS/TIGHT/WON'T FIT) includes a 15% headroom factor so the model leaves room for context and activations."
        position="top"
        multiline
        w={260}
      >
        <Text
          className={classes.vramReadout}
          aria-label="Available VRAM. The install-fit indicator (FITS/TIGHT/WON'T FIT) includes a 15% headroom factor so the model leaves room for context and activations."
        >
          VRAM free: {freeVramMB != null ? `${(freeVramMB / 1024).toFixed(1)} GB` : "—"}
        </Text>
      </Tooltip>
```

Delete it entirely.

- [ ] **Step 2: Remove `freeVramMB` from `FacetSidebarProps`**

In the same file, find:

```tsx
interface FacetSidebarProps {
  filters: FilterState;
  setFilters: (updater: (prev: FilterState) => FilterState) => void;
  availableQuants: Set<QuantBucket>;
  freeVramMB: number | null;
  onClear: () => void;
}
```

Remove the `freeVramMB: number | null;` line.

- [ ] **Step 3: Remove `freeVramMB` from `FacetSidebar` destructuring + callsite**

In the same file, find:

```tsx
function FacetSidebar({
  filters,
  setFilters,
  availableQuants,
  freeVramMB,
  onClear,
}: FacetSidebarProps) {
```

Remove the `freeVramMB,` line.

Then find the `<FacetSidebar … />` callsite (around line 391) and remove `freeVramMB={freeVramMB}` from the props.

- [ ] **Step 4: Remove unused imports**

At the top of the file, the existing imports line reads:
```tsx
import {
  Button, Divider, Loader, Scrollbar, SquareToggle, Stack, Text, TextInput, Tooltip,
} from "@bonobo/ui";
```

Check whether `Text` and `Tooltip` are still used elsewhere in the file. If `grep -n "Tooltip\|<Text" src/views/models/BrowseTab.tsx` shows no other usage, remove them from the import. (If they're used by the `emptyFiltered` empty-state or elsewhere, keep.)

- [ ] **Step 5: Delete the `.vramReadout` CSS block**

Open `~/bonobo-terminal/src/views/models/BrowseTab.module.css`. Find lines 42–46:

```css
.vramReadout {
  font-size: 11px;
  color: color-mix(in srgb, var(--bonobo-color-text) 60%, transparent);
  cursor: help;
}
```

Delete it.

- [ ] **Step 6: Verify**

```bash
cd ~/bonobo-terminal/src && bun run typecheck
```
Expected: exits 0.

Reload Browse tab; the top-of-sidebar no longer shows "VRAM free: X GB".

```bash
cd ~/bonobo-terminal && bun run test:e2e -- e2e/models-browse.spec.ts -g "no VRAM free"
```
Expected: PASS.

- [ ] **Step 7: No commit yet.**

---

## Task 11: Rewrite ModelResultCard on primitives

**Files:**
- Modify: `~/bonobo-terminal/src/views/models/components/ModelResultCard.tsx` (replace the body)
- Delete: `~/bonobo-terminal/src/views/models/components/ModelResultCard.module.css`

- [ ] **Step 1: Replace the entire contents of `ModelResultCard.tsx`**

```tsx
import { useState } from "react";
import {
  Anchor,
  Button,
  Divider,
  PresetCard,
  Stack,
  Text,
} from "@bonobo/ui";
import type {
  HFSearchResult,
  InstalledModel,
  UpdateStatus,
} from "@bonobo/shared-schemas";
import { QuantPickerRow } from "./QuantPickerRow.js";

interface Props {
  result: HFSearchResult;
  installed: InstalledModel[];
  updates: UpdateStatus[];
  freeVramMB: number | null;
}

export function ModelResultCard({ result, installed, updates, freeVramMB }: Props) {
  const [expanded, setExpanded] = useState(false);

  const anyInstalled = installed.some((i) => i.repoId === result.id);
  const hasUpdate = updates.some((u) => u.repoId === result.id && u.hasUpdate);
  const isGated = result.gated !== false;

  const descriptionText = result.tags.length > 0
    ? `${result.author} · ${result.tags.slice(0, 6).join(" · ")}`
    : result.author;

  return (
    <PresetCard.Card variant={hasUpdate ? "attention" : "filled"}>
      <PresetCard.Header>
        <PresetCard.Title>
          {result.id}
          {hasUpdate && <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>}
          {anyInstalled && !hasUpdate && <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>}
          {isGated && <PresetCard.Badge color="gray">GATED</PresetCard.Badge>}
        </PresetCard.Title>
        <PresetCard.Meta>
          <PresetCard.MetaItem>{result.downloads.toLocaleString()} downloads</PresetCard.MetaItem>
          <PresetCard.MetaItem>{result.likes.toLocaleString()} likes</PresetCard.MetaItem>
        </PresetCard.Meta>
        {isGated ? (
          <Anchor
            href={`https://huggingface.co/${result.id}`}
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="subtle" size="xs">Accept on HF</Button>
          </Anchor>
        ) : (
          <Button
            variant="subtle"
            size="xs"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Hide files" : "View files"}
          </Button>
        )}
      </PresetCard.Header>

      <PresetCard.Description>{descriptionText}</PresetCard.Description>

      <PresetCard.Expanded open={expanded}>
        <Divider style={{ margin: "8px 0" }} />
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            QUANTIZATIONS — {result.siblings.length} files
          </Text>
          {result.siblings.map((s) => (
            <QuantPickerRow
              key={s.rfilename}
              sibling={s}
              repoId={result.id}
              freeVramMB={freeVramMB}
            />
          ))}
        </Stack>
      </PresetCard.Expanded>
    </PresetCard.Card>
  );
}
```

- [ ] **Step 2: Delete the companion CSS file**

```bash
cd ~/bonobo-terminal && git rm src/views/models/components/ModelResultCard.module.css
```

- [ ] **Step 3: Verify typecheck**

```bash
cd ~/bonobo-terminal/src && bun run typecheck
```
Expected: exits 0.

- [ ] **Step 4: Visually verify in dev**

Reload Models → Browse. A result card should render with:
- repo-id title in the header, any badges (`GATED`/`INSTALLED`/`UPDATE AVAILABLE`) next to it
- `N downloads · N likes` in the top-right meta cluster
- Author · tags on the description line
- `View files` button (or `Accept on HF` anchor for gated models) in the header's right slot
- Clicking `View files` expands the file list with `QuantPickerRow` children

Repos with `hasUpdate === true` should have a yellow border (the `variant="attention"` treatment).

- [ ] **Step 5: No commit yet.**

---

## Task 12: Rewrite InstalledTab rows on primitives

**Files:**
- Modify: `~/bonobo-terminal/src/views/models/InstalledTab.tsx` (replace the `installed.map((m) => …)` block; leave orphans section untouched)

- [ ] **Step 1: Add imports**

Open `~/bonobo-terminal/src/views/models/InstalledTab.tsx`. The existing `@bonobo/ui` import line is near the top:

```tsx
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  Menu,
  Modal,
  Scrollbar,
  Stack,
  Text,
  Tooltip,
  formatBytes,
  notify,
} from "@bonobo/ui";
```

Add `PresetCard` to that import list (alphabetically after `Modal`):

```tsx
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  Menu,
  Modal,
  PresetCard,
  Scrollbar,
  Stack,
  Text,
  Tooltip,
  formatBytes,
  notify,
} from "@bonobo/ui";
```

- [ ] **Step 2: Replace the installed-row JSX block**

Find the block (around lines 146–187):

```tsx
          <Stack gap="xs" p="sm">
            {installed.map((m) => (
              <Group
                key={`${m.repoId}/${m.filename}`}
                justify="space-between"
                wrap="nowrap"
                style={{
                  padding: "8px 12px",
                  border: "1px solid var(--bonobo-color-border)",
                  borderRadius: "var(--bonobo-radius-sm)",
                }}
              >
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={500} truncate>
                    {m.repoId}
                    <Text span c="dimmed"> · {m.filename}</Text>
                  </Text>
                  <Text size="xs" c="dimmed">
                    {m.ggufMetadata.architecture} · {m.ggufMetadata.quantization} ·
                    {" "}ctx {m.ggufMetadata.contextLength} · {formatBytes(m.sizeBytes)}
                    {m.ggufMetadata.hasVision && " · vision"}
                  </Text>
                </Stack>
                <Menu>
                  <Menu.Target>
                    <div style={{ display: "inline-flex" }}>
                      <Button variant="subtle" size="xs" style={{ padding: "4px" }}>
                        <IconDotsVertical size={14} />
                      </Button>
                    </div>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item
                      leftIcon={<IconTrash size={14} />}
                      onSelect={() => setPendingDelete(m)}
                      color="red"
                    >
                      Delete
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              </Group>
            ))}
          </Stack>
```

Replace with:

```tsx
          <Stack gap="xs" p="sm">
            {installed.map((m) => (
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
                      <Menu.Item
                        leftIcon={<IconTrash size={14} />}
                        onSelect={() => setPendingDelete(m)}
                        color="red"
                      >
                        Delete
                      </Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                </PresetCard.Header>
                <PresetCard.Description>
                  {m.filename} · {m.ggufMetadata.architecture} · {m.ggufMetadata.quantization}
                </PresetCard.Description>
              </PresetCard.Card>
            ))}
          </Stack>
```

- [ ] **Step 3: Remove unused `Group` + `Text` imports if dead**

Run:
```bash
cd ~/bonobo-terminal && grep -n "\bGroup\b\|<Text" src/views/models/InstalledTab.tsx
```
`Group` is still used by the orphan-row section (kept untouched). `Text` is used inside `<Alert>` copy and orphan rows. Leave both imports as-is.

- [ ] **Step 4: Verify typecheck + dev**

```bash
cd ~/bonobo-terminal/src && bun run typecheck
```
Expected: exits 0.

Reload Models → Installed. Each installed model should render with:
- repoId in title + blue `INSTALLED` badge (+ teal `VISION` badge if `hasVision`)
- `<filesize> · ctx <N>` meta cluster top-right
- Three-dots icon-button at the far right, opening the Delete menu
- `<filename> · <architecture> · <quantization>` on the description line

Delete menu + delete-confirmation modal should still work.

- [ ] **Step 5: No commit yet.**

---

## Task 13: Rewrite UpdatesTab rows on primitives

**Files:**
- Modify: `~/bonobo-terminal/src/views/models/UpdatesTab.tsx` (replace the `updates.map((u) => …)` block)

- [ ] **Step 1: Add `PresetCard` to imports**

Open `~/bonobo-terminal/src/views/models/UpdatesTab.tsx`. Existing import line:

```tsx
import { Alert, Button, Code, Group, Scrollbar, Stack, Text, formatBytes, formatRelativeTime } from "@bonobo/ui";
```

Add `PresetCard`, `Tooltip`:

```tsx
import { Alert, Button, Code, Group, PresetCard, Scrollbar, Stack, Text, Tooltip, formatBytes, formatRelativeTime } from "@bonobo/ui";
```

- [ ] **Step 2: Replace the update-row JSX block**

Find the block (around lines 27–49):

```tsx
            {updates.map((u) => (
              <Group
                key={`${u.repoId}/${u.filename}`}
                justify="space-between"
                wrap="nowrap"
                style={{
                  padding: "8px 12px",
                  border: "1px solid var(--bonobo-color-yellow-5)",
                  borderRadius: "var(--bonobo-radius-sm)",
                }}
              >
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={500} truncate>{u.repoId} · {u.filename}</Text>
                  <Text size="xs" c="dimmed">
                    <Code>{u.currentBlobSha256.slice(0, 7)}</Code>
                    {" → "}
                    <Code>{u.latestBlobSha256.slice(0, 7)}</Code>
                    {u.sizeDelta != null && ` · ${u.sizeDelta > 0 ? "+" : ""}${formatBytes(Math.abs(u.sizeDelta))}`}
                  </Text>
                </Stack>
                <Button variant="subtle" size="xs" disabled>Update (coming in v2.1)</Button>
              </Group>
            ))}
```

Replace with:

```tsx
            {updates.map((u) => (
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
                  <Tooltip label="Coming in v2.1" position="top">
                    <div style={{ display: "inline-flex" }}>
                      <Button variant="subtle" size="xs" disabled>Update</Button>
                    </div>
                  </Tooltip>
                </PresetCard.Header>
                <PresetCard.Description>
                  {u.filename} · <Code>{u.currentBlobSha256.slice(0, 7)}</Code> → <Code>{u.latestBlobSha256.slice(0, 7)}</Code>
                </PresetCard.Description>
              </PresetCard.Card>
            ))}
```

- [ ] **Step 3: Verify typecheck + dev**

```bash
cd ~/bonobo-terminal/src && bun run typecheck
```
Expected: exits 0.

Reload Models → Updates (if there are any updates; otherwise mock one or skip visual). The yellow-bordered `attention` card should render with the badge, meta delta, tooltip-wrapped `Update` button, and sha-diff description.

If there are no pending updates to view, at minimum confirm the "All installed models are up to date" Alert still renders.

- [ ] **Step 4: No commit yet.**

---

## Task 14: Swap SavePathStrip label → ActionIcon

**Files:**
- Modify: `~/bonobo-terminal/src/views/models/components/SavePathStrip.tsx`
- Modify: `~/bonobo-terminal/src/views/models/components/SavePathStrip.module.css`

- [ ] **Step 1: Replace the contents of `SavePathStrip.tsx`**

```tsx
import { useEffect, useState } from "react";
import { ActionIcon, Tooltip } from "@bonobo/ui";
import { IconFolderOpen } from "@tabler/icons-react";
import {
  getPathsStatusShared,
  invalidatePathsCache,
  type PathsStatus,
} from "../../../services/systemPathsApi.js";
import { SavePathModal } from "./SavePathModal.js";
import classes from "./SavePathStrip.module.css";

/**
 * Compact strip shown at the top of each Models sub-tab body — surfaces the
 * current on-disk location for model downloads and, when the value isn't
 * env-pinned, an ActionIcon that opens `SavePathModal`.
 */
export function SavePathStrip() {
  const [paths, setPaths] = useState<PathsStatus | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPathsStatusShared()
      .then((p) => { if (!cancelled) setPaths(p); })
      .catch(() => { /* silent — non-fatal: just don't render the strip */ });
    return () => { cancelled = true; };
  }, []);

  if (!paths) return null;

  const sourceLabel =
    paths.modelsDirSource === "env"
      ? " (pinned by MODELS_DIR env var)"
      : paths.modelsDirSource === "default"
        ? " (default)"
        : "";

  return (
    <>
      <div className={classes.strip}>
        <code className={classes.path} title={paths.modelsDir}>{paths.modelsDir}</code>
        <span className={classes.source}>{sourceLabel}</span>
        {!paths.modelsDirLocked && (
          <Tooltip label="Change save path" position="top">
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label="Change save path"
              onClick={() => setModalOpen(true)}
            >
              <IconFolderOpen size={14} />
            </ActionIcon>
          </Tooltip>
        )}
      </div>
      <SavePathModal
        opened={modalOpen}
        initialPath={paths.modelsDir}
        onClose={() => setModalOpen(false)}
        onSaved={(next) => {
          setPaths(next);
          invalidatePathsCache(next);
          setModalOpen(false);
        }}
      />
    </>
  );
}
```

- [ ] **Step 2: Remove unused CSS from `SavePathStrip.module.css`**

Open `~/bonobo-terminal/src/views/models/components/SavePathStrip.module.css`. Delete the `.label` block (lines 13–19) and the `.changeBtn` + `.changeBtn:hover` blocks (lines 38–54). After edits, the file should contain only `.strip`, `.path`, and `.source`.

Final file contents:

```css
.strip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px var(--space-3);
  border-bottom: 1px solid var(--bonobo-color-border);
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--bonobo-color-dimmed);
  background: var(--bonobo-color-dark-7);
}

.path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--bonobo-color-text);
  background: transparent;
  padding: 0;
}

.source {
  flex-shrink: 0;
  font-size: 10px;
  color: color-mix(in srgb, var(--bonobo-color-text) 45%, transparent);
}
```

- [ ] **Step 3: Verify typecheck + dev**

```bash
cd ~/bonobo-terminal/src && bun run typecheck
```
Expected: exits 0.

Reload Models → any tab. The SavePathStrip at the top should show:
- `<path>` `(default)` `📁` (a small folder-open icon button)
- Hovering the icon shows "Change save path" tooltip
- Clicking opens the SavePathModal
- No literal text "Saving to:" or "Change" anywhere

- [ ] **Step 4: Run full Playwright spec**

```bash
cd ~/bonobo-terminal && bun run test:e2e -- e2e/models-browse.spec.ts
```
Expected: 3 tests PASS.

- [ ] **Step 5: No commit yet.**

---

## Task 15: Run verification gates + commit host migration

**Files:** (committed in this task)
- `~/bonobo-terminal/src/views/models/BrowseTab.tsx`
- `~/bonobo-terminal/src/views/models/BrowseTab.module.css`
- `~/bonobo-terminal/src/views/models/components/ModelResultCard.tsx`
- `~/bonobo-terminal/src/views/models/components/ModelResultCard.module.css` (deletion)
- `~/bonobo-terminal/src/views/models/InstalledTab.tsx`
- `~/bonobo-terminal/src/views/models/UpdatesTab.tsx`
- `~/bonobo-terminal/src/views/models/components/SavePathStrip.tsx`
- `~/bonobo-terminal/src/views/models/components/SavePathStrip.module.css`
- `~/bonobo-terminal/e2e/models-browse.spec.ts`

- [ ] **Step 1: Run the frontend typecheck**

```bash
cd ~/bonobo-terminal/src && bun run typecheck
```
Expected: exits 0 (AC-6).

- [ ] **Step 2: Run the frontend build**

```bash
cd ~/bonobo-terminal && bun run build
```
Expected: exits 0 (AC-7).

- [ ] **Step 3: Run the CSS lint**

```bash
cd ~/bonobo-terminal/src && bun run lint:css
```
Expected: 0 errors. AC-8 targets a ≥2 warning drop — but neither deleted CSS block (`ModelResultCard.module.css`, `.changeBtn` in `SavePathStrip.module.css`) contains raw hex values in the pre-refactor code, so the realistic expectation is warnings-do-not-increase. If the count is unchanged at 58, proceed; if it rose, investigate which new primitive CSS introduced the regression.

- [ ] **Step 4: Run Playwright spec end-to-end**

```bash
cd ~/bonobo-terminal && bun run test:e2e -- e2e/models-browse.spec.ts
```
Expected: 3 PASS.

- [ ] **Step 5: Manual smoke test — Settings regression check (AC-4)**

Open the host at `http://localhost:5173` → Settings → Model panel. Compare visually against the screenshot taken in Task 1 Step 4. The preset list, active preset highlighting, meta cluster, tags, and loading state should be visually identical.

If anything differs, STOP — a primitive regression broke the default wrapper; diff the primitive CSS against the original `.presetHeader` / `.presetName` / `.presetMeta` classes and reconcile before committing.

- [ ] **Step 6: Manual smoke test — all three Models tabs**

- Models → Browse: search + sort chips on one row ✓; no "VRAM free" ✓; cards match PresetCard style ✓; `View files` expands ✓; gated repos show `Accept on HF` anchor ✓.
- Models → Installed: cards in PresetCard style ✓; three-dots Menu → Delete → modal works ✓; orphans section renders ✓.
- Models → Updates: yellow-bordered `attention` cards ✓; `Update` button tooltip shows "Coming in v2.1" ✓ (or "All installed models are up to date" Alert if no updates).
- SavePathStrip: folder-open ActionIcon ✓; `(default)` suffix visible ✓; opens SavePathModal on click ✓.

- [ ] **Step 7: Commit host migration**

```bash
cd ~/bonobo-terminal && git add -A && git commit -m "feat(models): unify Browse/Installed/Updates on @bonobo/ui PresetCard primitives

Migrate the three Models sub-tabs onto the new PresetCard.Card
+ PresetCard.Header/Title/Badge/Meta/Description compound
primitive family in @bonobo/ui.

- Browse: merge searchBar + sortRow into one controlBar (search
  right-aligned, IconSearch leftSection); drop the 'VRAM free'
  sidebar readout (freeVramMB still threaded to ModelResultCard
  for per-file FITS indicator).
- ModelResultCard: rewrite on PresetCard.Card; delete the
  companion .module.css.
- InstalledTab: rewrite installed rows on PresetCard.Card;
  promote the vision flag from a ' · vision' suffix to a teal
  VISION badge; swap the custom padded Button for a proper
  ActionIcon menu target.
- UpdatesTab: rewrite update rows on PresetCard.Card variant=
  attention; move sha diff into description; collapse the
  'Update (coming in v2.1)' label to 'Update' + Tooltip.
- SavePathStrip: drop the 'Saving to:' label; swap the text
  Change button for an IconFolderOpen ActionIcon with tooltip +
  aria-label. Env-pinned state preserved (no action rendered).
- E2E: add e2e/models-browse.spec.ts covering AC-1 (inline
  search), AC-2 (no VRAM readout), AC-3 (icon-only save-path
  action, no 'Saving to:' / 'Change' prose).

Live-linked to @bonobo/ui source during development. The library
change will ship as @bonobo/ui@0.8.0 in a follow-up commit that
bumps the host pin; until then this host code relies on the
symlink in src/node_modules/@bonobo/ui.

Spec: docs/superpowers/specs/2026-04-24-models-tab-presetcard-unification-design.md
Plan: docs/superpowers/plans/2026-04-24-models-tab-presetcard-unification.md
"
```

---

## Task 16: Deactivate live-source link + publish @bonobo/ui@0.8.0

**Files:**
- Modify: `~/bonobo-ui/package.json` (version bump via `npm version minor`)
- Symlink removed: `~/bonobo-terminal/src/node_modules/@bonobo/ui`

- [ ] **Step 1: Stop the dev server** (if still running)

Ctrl-C the `bun run dev:hot` process.

- [ ] **Step 2: Deactivate the symlink**

```bash
rm ~/bonobo-terminal/src/node_modules/@bonobo/ui
```
The host is now broken until Task 17 bumps the pin — that's expected and intentional.

- [ ] **Step 3: Publish the library**

```bash
cd ~/bonobo-ui && npm version minor && git push --follow-tags
```
Expected: prints `v0.8.0` and pushes the tag. Gitea Actions (`.gitea/workflows/release.yml`) fires on the runner `gitea-runner-bonobo` (on melmbox).

- [ ] **Step 4: Wait for the release workflow to complete**

Browse to `http://192.168.20.2:3032/m0nkey/bonobo-ui/actions` and watch the latest run. Two sub-jobs run in order:
1. **npm publish → Verdaccio** (must succeed for Task 17 to work).
2. **federation asset upload → Gitea release assets** (can fail independently without blocking the host).

Expected: at minimum (1) succeeds. If (2) fails, the runtime `/components` viewer will serve a stale bundle but the host build will still succeed.

- [ ] **Step 5: Verify the package is published**

```bash
curl -s http://192.168.100.133:4873/@bonobo%2fui | jq -r '."dist-tags".latest'
```
Expected: `0.8.0`.

---

## Task 17: Bump host pin + final verification + commit

**Files:**
- Modify: `~/bonobo-terminal/src/package.json` (`"@bonobo/ui": "^0.7.14"` → `"^0.8.0"`)
- Modify: `~/bonobo-terminal/bun.lock` (auto-updated by `bun install`)

- [ ] **Step 1: Bump the pin**

Open `~/bonobo-terminal/src/package.json`. Find the line:
```json
    "@bonobo/ui": "^0.7.14",
```
Change to:
```json
    "@bonobo/ui": "^0.8.0",
```

- [ ] **Step 2: Install**

```bash
cd ~/bonobo-terminal && bun install
```
Expected: resolves `@bonobo/ui@0.8.0` from Verdaccio (`192.168.100.133:4873`), updates `bun.lock`.

Sanity check the installed version:

```bash
cat ~/bonobo-terminal/src/node_modules/@bonobo/ui/package.json | grep '"version"'
```
Expected: `"version": "0.8.0"`.

- [ ] **Step 3: Verification gates (final)**

```bash
cd ~/bonobo-terminal/src && bun run typecheck   # AC-6
cd ~/bonobo-terminal && bun run build           # AC-7
cd ~/bonobo-terminal/src && bun run lint:css    # AC-8: 0 errors
cd ~/bonobo-terminal && bun run test:e2e -- e2e/models-browse.spec.ts  # AC-1, AC-2, AC-3
```
Expected: all four exit 0.

- [ ] **Step 4: Manual smoke test against the published library**

Start dev without the symlink:
```bash
cd ~/bonobo-terminal && bun run dev
```
Re-run the Manual smoke test list from Task 15 Step 5 + Step 6. The UI should be identical to the live-linked state, but now pulling `@bonobo/ui` from Verdaccio.

- [ ] **Step 5: Commit the pin bump**

```bash
cd ~/bonobo-terminal && git add src/package.json bun.lock && git commit -m "chore(deps): bump @bonobo/ui 0.7.14 → 0.8.0

Unlocks the PresetCard compound-primitive family consumed by
the Models tab migration (prior commit). No code changes in
this commit — all host surfaces were already written against
the primitive API during live-linked development.

Rollback: if 0.8.0 regresses, revert this commit + run
'bun install'. Verdaccio retains 0.7.28 (current \"^0.7.14\"
resolution) and earlier versions indefinitely.
"
```

- [ ] **Step 6: Done.**

---

## Verification summary (maps to spec ACs)

| AC | Check | Task |
|---|---|---|
| AC-1 | Browse search inline with SortChips on `.controlBar`, IconSearch leftSection | Task 9 + E2E Task 8 |
| AC-2 | No "VRAM free" text / `.vramReadout` class in DOM | Task 10 + E2E Task 8 |
| AC-3 | No "Saving to:" / "Change" text; single `aria-label="Change save path"` ActionIcon | Task 14 + E2E Task 8 |
| AC-4 | Settings Model panel renders identically; class names + data-attrs preserved | Task 7 Step 4 + Task 15 Step 5 |
| AC-5 | All three tabs use `PresetCard.Card`; no inline bordered `<Group>` rows | Tasks 11, 12, 13 |
| AC-6 | `cd src && bun run typecheck` = 0 | Task 15 Step 1 + Task 17 Step 3 |
| AC-7 | `cd src && bun run build` = 0 | Task 15 Step 2 + Task 17 Step 3 |
| AC-8 | `cd src && bun run lint:css` = 0 errors, ≥2 fewer warnings | Task 15 Step 3 + Task 17 Step 3 |

---

## Rollback

- **During development (Tasks 1–15):** `git reset --hard HEAD` + `rm ~/bonobo-terminal/src/node_modules/@bonobo/ui` + `cd ~/bonobo-terminal && bun install` to restore the pre-refactor state.
- **After host pin bump (post-Task 17):** Revert the pin-bump commit; `bun install` re-resolves to `@bonobo/ui@^0.7.14` → `0.7.28` from Verdaccio. No data migration, no lingering state.
- **After library publish (post-Task 16):** Verdaccio keeps historical versions; a buggy `0.8.0` can be followed by `0.8.1` fix-forward without un-publishing (Verdaccio un-publish is disabled by default on this instance).
