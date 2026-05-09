# @bonobo/ui Federation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract `packages/bonobo-ui/` into `~/bonobo-ui/` on Gitea and load `.stories.tsx` into the terminal's `/components` viewer at runtime via Module Federation.

**Architecture:** The library repo gains a second Vite build (`vite.federation.config.ts`) that emits a federation remote; Gitea Actions publishes npm to Verdaccio and uploads the federation bundle to release assets on every `v*.*.*` tag. The terminal host registers remotes at runtime, resolving the URL from the Gitea releases API (`latest` or a user-picked tag). Local dev swaps in `http://localhost:5000/remoteEntry.js` via a host build flag. Only the `/components` viewer uses federation; the rest of the app keeps build-time imports from Verdaccio.

**Tech Stack:** Bun, Vite 6, React 19, Mantine 8, `@module-federation/vite`, `@module-federation/runtime`, Gitea Actions (melmbox runner), Verdaccio on cmbox:4873.

**Reference spec:** `docs/superpowers/specs/2026-04-12-bonobo-ui-federation-design.md`

---

## File Structure

### New repo `~/bonobo-ui/` — created or added in Phase 1

| File | Responsibility |
|---|---|
| `.gitea/workflows/release.yml` | CI: typecheck, build lib + federation, publish npm, upload release assets on `v*.*.*` tag |
| `vite.federation.config.ts` | Vite config that emits `dist/federation/remoteEntry.js` + chunks + CSS |
| `vite.config.ts` | Existing lib-bundle config (unchanged) |
| `scripts/build-federation-manifest.ts` | Codegen: walks `src/components/*/*.stories.tsx` + `src/components/_meta.ts`, emits `src/federation/manifest.generated.ts` |
| `scripts/build-federation-manifest.test.ts` | Unit tests for codegen against a fixture tree |
| `src/federation/manifest.ts` | Federation-exposed entry. Re-exports `components` and `version` from the generated file |
| `src/federation/manifest.generated.ts` | **Gitignored.** Codegen output: `components: ComponentBundle[]` |
| `src/federation/types.ts` | `Category`, `ComponentExampleBundle`, `ComponentBundle` types. Shared between codegen + runtime consumers |
| `src/components/_meta.ts` | Metadata source of truth: slug, name, category, description. Ported from host's `COMPONENTS` array |
| `src/utils/parseExamples.ts` | Moved from host; used by the codegen |
| `.gitignore` | Adds `src/federation/manifest.generated.ts`, `dist/federation/` |
| `README.md` | Local dev, release flow, component contribution |
| `package.json` | Adds `build:federation`, `dev:remote` scripts, `@module-federation/vite` dep |

### Terminal host `bonobo-terminal/` — modified in Phases 2–4

| File | Responsibility |
|---|---|
| `src/vite.config.ts` | Add `@module-federation/vite` plugin with empty `remotes: {}` (runtime-registered) and singleton shared deps |
| `src/package.json` | Add `@module-federation/vite` + `@module-federation/runtime` |
| `src/components/viewer/remoteResolver.ts` | Pure function: `resolveRemoteUrl(mode)` → hits Gitea releases API, returns `remoteEntry.js` URL |
| `src/components/viewer/remoteResolver.test.ts` | Tests for resolver: local, latest, tag, 404, missing asset |
| `src/components/viewer/remoteLoader.ts` | `loadManifest(url)` — wraps `registerRemotes` + `loadRemote`, with localStorage snapshot fallback |
| `src/components/viewer/remoteLoader.test.ts` | Tests for loader cache + fallback behavior |
| `src/components/viewer/VersionDropdown.tsx` | Mantine `Select` listing recent releases; persists selection to localStorage |
| `src/components/viewer/ComponentsViewer.tsx` | Refactor: remove `import.meta.glob`, consume remote module, add loading/error states |
| `src/components/viewer/ComponentPage.tsx` | Minor: accept `ComponentBundle` instead of `ComponentEntry` |
| `src/components/viewer/manifest.ts` | Shrinks to typed accessors over the live remote module; remove `COMPONENTS` array + globs |
| `src/components/viewer/parseExamples.ts` | **Deleted** — moved into library |
| `docs/component-viewer.md` | How to run viewer against local checkout |
| `CLAUDE.md` | Update library section to point at new repo |

---

## Phase 1 — Create `~/bonobo-ui/` repo with federation build

> All paths in this phase are relative to `~/bonobo-ui/` unless stated otherwise.

### Task 1: Extract subtree and push to Gitea

**Files:**
- Create: `~/bonobo-ui/` (entire directory, populated from subtree split)
- Create: Gitea repo `m0nkey/bonobo-ui`

- [ ] **Step 1: Extract package with history preserved**

```bash
cd ~/bonobo-terminal
git subtree split --prefix=packages/bonobo-ui HEAD -b bonobo-ui-extract
cd ~
git clone -b bonobo-ui-extract ~/bonobo-terminal ~/bonobo-ui
cd ~/bonobo-ui
git branch -m main
```

- [ ] **Step 2: Create the Gitea repo via API**

Confirm ownership with the user first. Then call the Gitea create-repo endpoint with curl (token in `~/.config/gitea-token`):

```bash
TOKEN=$(cat ~/.config/gitea-token)
curl -X POST "http://192.168.20.2:3032/api/v1/user/repos" \
  -H "Authorization: token $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"bonobo-ui","description":"Bonobo UI React component library","default_branch":"main","private":false}'
```

If response shows `full_name: "<different-org>/bonobo-ui"`, update all URLs in later tasks.

- [ ] **Step 3: Push to Gitea**

```bash
cd ~/bonobo-ui
git remote add origin http://192.168.20.2:3032/m0nkey/bonobo-ui.git
git push -u origin main
```

Expected: push succeeds, `main` branch visible in Gitea UI, history shows original commits from the packages/bonobo-ui/ subtree.

- [ ] **Step 4: No commit**

Task is pure git plumbing. Nothing to stage locally.

---

### Task 2: Install federation dependencies

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Add federation deps**

```bash
cd ~/bonobo-ui
bun add -d @module-federation/vite
```

Verify `package.json` shows `"@module-federation/vite"` under `devDependencies`.

- [ ] **Step 2: Commit**

```bash
git add package.json bun.lock
git commit -m "build: add @module-federation/vite dev dependency"
```

---

### Task 3: Move parseExamples utility into the library

**Files:**
- Create: `src/utils/parseExamples.ts` (copied from `bonobo-terminal/src/components/viewer/parseExamples.ts`)
- Create: `src/utils/parseExamples.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/utils/parseExamples.test.ts
import { test, expect } from "bun:test";
import { splitStorySource } from "./parseExamples";

test("splits two story exports", () => {
  const raw = [
    'export const Basic = () => <div>basic</div>;',
    '',
    'export const WithProps: StoryFn = () => <div>props</div>;',
  ].join("\n");
  const chunks = splitStorySource(raw);
  expect(chunks).toEqual([
    { name: "Basic", source: "export const Basic = () => <div>basic</div>;" },
    { name: "WithProps", source: "export const WithProps: StoryFn = () => <div>props</div>;" },
  ]);
});

test("returns empty array when no exports", () => {
  expect(splitStorySource("// just a comment\n")).toEqual([]);
});
```

- [ ] **Step 2: Run the test and verify it fails**

```bash
cd ~/bonobo-ui
bun test src/utils/parseExamples.test.ts
```

Expected: FAIL — `Cannot find module './parseExamples'`.

- [ ] **Step 3: Create the implementation**

```ts
// src/utils/parseExamples.ts
export interface ParsedExample {
  name: string;
  source: string;
}

const EXPORT_PATTERN = /^export\s+const\s+([A-Za-z0-9_]+)\s*(?::\s*[^=]+)?=\s*/;

export function splitStorySource(raw: string): ParsedExample[] {
  const lines = raw.split("\n");
  const starts: { name: string; line: number }[] = [];

  lines.forEach((line, idx) => {
    const match = line.match(EXPORT_PATTERN);
    if (match) starts.push({ name: match[1], line: idx });
  });

  if (starts.length === 0) return [];

  const examples: ParsedExample[] = [];
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i].line;
    const to = i + 1 < starts.length ? starts[i + 1].line : lines.length;
    const body = lines.slice(from, to).join("\n").replace(/\s+$/, "");
    examples.push({ name: starts[i].name, source: body });
  }
  return examples;
}
```

- [ ] **Step 4: Run the test and verify it passes**

```bash
bun test src/utils/parseExamples.test.ts
```

Expected: PASS — 2 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/parseExamples.ts src/utils/parseExamples.test.ts
git commit -m "feat: move splitStorySource into library utils"
```

---

### Task 4: Define federation types

**Files:**
- Create: `src/federation/types.ts`

- [ ] **Step 1: Create the types file**

```ts
// src/federation/types.ts
import type { ReactNode } from "react";

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";

export interface ComponentExampleBundle {
  name: string;
  render: () => ReactNode;
  source: string;
}

export interface ComponentBundle {
  slug: string;
  name: string;
  category: Category;
  description: string;
  examples: ComponentExampleBundle[];
}
```

- [ ] **Step 2: Commit**

```bash
git add src/federation/types.ts
git commit -m "feat: federation type definitions"
```

---

### Task 5: Port component metadata from host to library

**Files:**
- Create: `src/components/_meta.ts`

Source: the 40-entry `COMPONENTS` array in `bonobo-terminal/src/components/viewer/manifest.ts:21-73`.

- [ ] **Step 1: Create `_meta.ts` with all 40 entries**

```ts
// src/components/_meta.ts
import type { Category } from "../federation/types";

export interface ComponentMeta {
  slug: string;
  name: string;
  category: Category;
  description: string;
}

export const COMPONENT_META: ComponentMeta[] = [
  // Inputs & Forms
  { slug: "copy-icon-button", name: "CopyIconButton", category: "Inputs", description: "One-click clipboard copy with tooltip feedback." },
  { slug: "directory-picker", name: "DirectoryPicker", category: "Inputs", description: "Breadcrumb-driven filesystem browser for picking a directory." },
  { slug: "file-attachment-chip", name: "FileAttachmentChip", category: "Inputs", description: "Chip summarizing an attached file with remove affordance." },
  { slug: "mcp-server-picker", name: "McpServerPicker", category: "Inputs", description: "Grid of MCP server cards with connect/register actions." },
  { slug: "path-chip", name: "PathChip", category: "Inputs", description: "Compact filesystem path chip with optional copy button." },
  { slug: "slash-command-menu", name: "SlashCommandMenu", category: "Inputs", description: "Autocomplete popup for `/command` style inputs." },
  { slug: "terminal-search", name: "TerminalSearch", category: "Inputs", description: "Find-in-terminal overlay bound to an xterm search addon." },
  // Display & Messages
  { slug: "auth-error-block", name: "AuthErrorBlock", category: "Display", description: "Banner shown when the user is unauthenticated." },
  { slug: "error-block", name: "ErrorBlock", category: "Display", description: "Styled error message with optional retry action." },
  { slug: "message-skeleton", name: "MessageSkeleton", category: "Display", description: "Placeholder shimmer for loading chat messages." },
  { slug: "sources-block", name: "SourcesBlock", category: "Display", description: "Collapsible list of cited web sources." },
  { slug: "streaming-markdown", name: "StreamingMarkdown", category: "Display", description: "Streamed markdown with Shiki highlighting, Mermaid, and tables." },
  { slug: "thinking-block", name: "ThinkingBlock", category: "Display", description: "Collapsible block for reasoning / chain-of-thought." },
  { slug: "tool-call-card", name: "ToolCallCard", category: "Display", description: "Full-width card summarizing a tool invocation." },
  { slug: "tool-call-inline", name: "ToolCallInline", category: "Display", description: "Inline tool-call pill for dense timelines." },
  { slug: "tool-call-group", name: "ToolCallGroup", category: "Display", description: "Grouped batch of related tool calls." },
  // Layout & Containers
  { slug: "chat-sidebar", name: "ChatSidebar", category: "Layout", description: "Conversation list with activity, delete, and export menus." },
  { slug: "collapsible-section", name: "CollapsibleSection", category: "Layout", description: "Toggle-header section with icon, label, and optional extra slot." },
  { slug: "error-boundary", name: "ErrorBoundary", category: "Layout", description: "React error boundary with fallback UI." },
  { slug: "modal-portal", name: "ModalPortal", category: "Layout", description: "Portal-mounted modal shell with outside-click dismiss." },
  { slug: "nav-sidebar", name: "NavSidebar", category: "Layout", description: "Categorized navigation sidebar with optional filter and active-item highlight." },
  { slug: "page-header", name: "PageHeader", category: "Layout", description: "Compact page hero: overline, title, description, and optional actions." },
  { slug: "scrollbar", name: "Scrollbar", category: "Layout", description: "Master scrollbar component. Two size variants (default/thin), vertical/horizontal/both, optional scroll buttons, hidden-scrollbar mode." },
  { slug: "split-pane-shell", name: "SplitPaneShell", category: "Layout", description: "Fixed-width sticky sidebar plus fluid content area." },
  // Status & System
  { slug: "crash-history-panel", name: "CrashHistoryPanel", category: "Status", description: "List of recent llama-server crashes with exit codes." },
  { slug: "model-status-banner", name: "ModelStatusBanner", category: "Status", description: "Top banner showing current model state and health." },
  { slug: "resource-bar", name: "ResourceBar", category: "Status", description: "CPU / memory / GPU utilization bar." },
  { slug: "sudo-prompt", name: "SudoPrompt", category: "Status", description: "Secure password prompt for sudo commands." },
  { slug: "theme-toggle", name: "ThemeToggle", category: "Status", description: "Mantine color scheme toggle (light / dark)." },
  // Specialized
  { slug: "distro-watermark", name: "DistroWatermark", category: "Specialized", description: "Linux distribution watermark and icon set." },
  { slug: "download-item-row", name: "DownloadItemRow", category: "Specialized", description: "Progress row for a single file download." },
  { slug: "knowledge-map", name: "KnowledgeMap", category: "Specialized", description: "Legend and detail panel for the React Flow knowledge map." },
  { slug: "memory-graph", name: "MemoryGraph", category: "Specialized", description: "Stats, legend, and detail panel for the 3D memory graph." },
  { slug: "poly-icons", name: "PolyIcons", category: "Specialized", description: "Polychrome icon set for tool categories." },
  { slug: "preset-card", name: "PresetCard", category: "Specialized", description: "Model preset card with metadata and actions." },
  { slug: "preset-dropdown", name: "PresetDropdown", category: "Specialized", description: "Custom blocky dropdown trigger that opens to a stack of full PresetCards for model selection." },
  { slug: "provider-group", name: "ProviderGroup", category: "Specialized", description: "Grouped provider status section." },
  { slug: "resources-overlay", name: "ResourcesOverlay", category: "Specialized", description: "Overlay enumerating available MCP resources." },
  { slug: "screenshot-item-row", name: "ScreenshotItemRow", category: "Specialized", description: "Thumbnail row for a captured screenshot." },
  { slug: "svg-pan-zoom-viewer", name: "SvgPanZoomViewer", category: "Specialized", description: "Interactive SVG viewer with pan and zoom." },
  { slug: "terminal-themes", name: "TerminalThemes", category: "Specialized", description: "Predefined xterm color palettes." },
  { slug: "tool-results", name: "ToolResults", category: "Specialized", description: "Renderers for structured tool result payloads." },
];
```

- [ ] **Step 2: Commit**

```bash
git add src/components/_meta.ts
git commit -m "feat: component metadata (slug/name/category/description)"
```

---

### Task 6: Write codegen script — manifest.generated.ts builder

**Files:**
- Create: `scripts/build-federation-manifest.ts`
- Create: `scripts/build-federation-manifest.test.ts`
- Modify: `.gitignore` (add `src/federation/manifest.generated.ts`)

- [ ] **Step 1: Write the failing test**

```ts
// scripts/build-federation-manifest.test.ts
import { test, expect } from "bun:test";
import { mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildManifest } from "./build-federation-manifest";

const TMP = join(import.meta.dir, "__tmp__");

function setup() {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(join(TMP, "src/components/Foo"), { recursive: true });
  mkdirSync(join(TMP, "src/federation"), { recursive: true });

  writeFileSync(
    join(TMP, "src/components/Foo/Foo.stories.tsx"),
    `export const Basic = () => <div>hi</div>;\n\nexport const Alt: StoryFn = () => <div>alt</div>;\n`
  );
  writeFileSync(
    join(TMP, "src/components/_meta.ts"),
    `export const COMPONENT_META = [\n  { slug: "foo", name: "Foo", category: "Inputs" as const, description: "Foo." },\n];\n`
  );
}

test("emits manifest.generated.ts with imports + source strings", () => {
  setup();
  buildManifest({ root: TMP });

  const out = readFileSync(join(TMP, "src/federation/manifest.generated.ts"), "utf8");
  expect(out).toContain('import * as FooStories from "../components/Foo/Foo.stories"');
  expect(out).toContain('export const components: ComponentBundle[]');
  expect(out).toContain('"Basic"');
  expect(out).toContain('"Alt"');
  expect(out).toContain('FooStories.Basic');
  expect(out).toContain('export const Alt: StoryFn');
});

test("fails when a _meta entry has no stories file", () => {
  setup();
  writeFileSync(
    join(TMP, "src/components/_meta.ts"),
    `export const COMPONENT_META = [{ slug: "gone", name: "Gone", category: "Inputs" as const, description: "" }];\n`
  );
  expect(() => buildManifest({ root: TMP })).toThrow(/Gone.*missing/i);
});
```

- [ ] **Step 2: Run the test and verify it fails**

```bash
bun test scripts/build-federation-manifest.test.ts
```

Expected: FAIL — `Cannot find module './build-federation-manifest'`.

- [ ] **Step 3: Implement the script**

```ts
// scripts/build-federation-manifest.ts
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { splitStorySource } from "../src/utils/parseExamples";

interface MetaEntry {
  slug: string;
  name: string;
  category: string;
  description: string;
}

function loadMeta(root: string): MetaEntry[] {
  const src = readFileSync(join(root, "src/components/_meta.ts"), "utf8");
  // Eval-free extraction: parse the object-literal array with a regex over each line's shape.
  const items: MetaEntry[] = [];
  const entryRe = /\{\s*slug:\s*"([^"]+)",\s*name:\s*"([^"]+)",\s*category:\s*"([^"]+)"[^,]*,\s*description:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(src)) !== null) {
    items.push({ slug: m[1], name: m[2], category: m[3], description: m[4] });
  }
  if (items.length === 0) throw new Error("No entries parsed from _meta.ts");
  return items;
}

export function buildManifest(opts: { root: string }) {
  const { root } = opts;
  const meta = loadMeta(root);
  const componentsDir = join(root, "src/components");

  const header = [
    "// AUTOGENERATED by scripts/build-federation-manifest.ts — DO NOT EDIT",
    `import type { ComponentBundle } from "./types";`,
  ];

  const importLines: string[] = [];
  const entries: string[] = [];

  for (const entry of meta) {
    const storyPath = join(componentsDir, entry.name, `${entry.name}.stories.tsx`);
    if (!existsSync(storyPath)) {
      throw new Error(`${entry.name}: missing stories file at ${storyPath}`);
    }
    const source = readFileSync(storyPath, "utf8");
    importLines.push(`import * as ${entry.name}Stories from "../components/${entry.name}/${entry.name}.stories";`);

    const chunks = splitStorySource(source);
    const examples = chunks
      .map(
        (c) =>
          `    { name: ${JSON.stringify(c.name)}, source: ${JSON.stringify(
            c.source
          )}, render: (${entry.name}Stories as any).${c.name} as any }`
      )
      .join(",\n");

    entries.push(
      `  {\n    slug: ${JSON.stringify(entry.slug)},\n    name: ${JSON.stringify(
        entry.name
      )},\n    category: ${JSON.stringify(
        entry.category
      )} as any,\n    description: ${JSON.stringify(
        entry.description
      )},\n    examples: [\n${examples}\n    ],\n  }`
    );
  }

  const out =
    header.join("\n") +
    "\n\n" +
    importLines.join("\n") +
    "\n\nexport const components: ComponentBundle[] = [\n" +
    entries.join(",\n") +
    "\n];\n";

  writeFileSync(join(root, "src/federation/manifest.generated.ts"), out);
}

if (import.meta.main) {
  buildManifest({ root: process.cwd() });
  console.log("federation manifest generated");
}
```

- [ ] **Step 4: Run the test and verify it passes**

```bash
bun test scripts/build-federation-manifest.test.ts
```

Expected: PASS — 2 tests.

- [ ] **Step 5: Add gitignore entries**

Append to `.gitignore`:

```
src/federation/manifest.generated.ts
dist/federation/
scripts/__tmp__/
```

- [ ] **Step 6: Commit**

```bash
git add scripts/build-federation-manifest.ts scripts/build-federation-manifest.test.ts .gitignore
git commit -m "feat: codegen for federation manifest.generated.ts"
```

---

### Task 7: Write federation entry (manifest.ts)

**Files:**
- Create: `src/federation/manifest.ts`

- [ ] **Step 1: Create the entry**

```ts
// src/federation/manifest.ts
export type { Category, ComponentBundle, ComponentExampleBundle } from "./types";
export { components } from "./manifest.generated";
// Version is inlined at build time by vite define; fallback to "unknown" if misused.
declare const __BONOBO_UI_VERSION__: string;
export const version: string = typeof __BONOBO_UI_VERSION__ !== "undefined" ? __BONOBO_UI_VERSION__ : "unknown";
```

- [ ] **Step 2: Commit**

Generated file does not exist yet — typecheck will fail until Task 9 runs codegen. Skip typecheck for now.

```bash
git add src/federation/manifest.ts
git commit -m "feat: federation entry (manifest.ts)"
```

---

### Task 8: Add vite.federation.config.ts

**Files:**
- Create: `vite.federation.config.ts`

- [ ] **Step 1: Create the config**

```ts
// vite.federation.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { federation } from "@module-federation/vite";
import pkg from "./package.json" with { type: "json" };

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "bonobo_ui",
      filename: "remoteEntry.js",
      exposes: {
        "./manifest": "./src/federation/manifest.ts",
        "./styles": "./src/index.css",
      },
      shared: {
        react: { singleton: true, requiredVersion: "^19.0.0" },
        "react-dom": { singleton: true, requiredVersion: "^19.0.0" },
        "@mantine/core": { singleton: true },
        "@mantine/hooks": { singleton: true },
        "@tabler/icons-react": { singleton: true },
      },
    }),
  ],
  base: "./",
  define: {
    __BONOBO_UI_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: "dist/federation",
    target: "esnext",
    modulePreload: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        entryFileNames: "[name].js",
      },
    },
  },
  server: {
    port: 5000,
    cors: true,
    strictPort: true,
  },
});
```

- [ ] **Step 2: Commit**

```bash
git add vite.federation.config.ts
git commit -m "feat: vite federation build config"
```

---

### Task 9: Add build/dev scripts and do first federation build

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Update scripts**

Edit `package.json` so the scripts block reads:

```json
{
  "scripts": {
    "dev": "vite build --watch",
    "dev:remote": "bun run scripts/build-federation-manifest.ts && vite --config vite.federation.config.ts",
    "build": "vite build",
    "build:federation": "bun run scripts/build-federation-manifest.ts && vite build --config vite.federation.config.ts",
    "typecheck": "tsc --noEmit",
    "ladle": "ladle serve",
    "ladle:build": "ladle build"
  }
}
```

- [ ] **Step 2: Run the federation build**

```bash
bun run build:federation
```

Expected: no errors. `dist/federation/` contains `remoteEntry.js`, `*.js` chunks, and a CSS file. List with:

```bash
ls dist/federation
```

- [ ] **Step 3: Smoke-test the dev remote server**

In one terminal:

```bash
bun run dev:remote
```

In another:

```bash
curl -sSf http://localhost:5000/remoteEntry.js | head -20
```

Expected: JavaScript output, no 404. Ctrl-C the dev server.

- [ ] **Step 4: Commit**

```bash
git add package.json
git commit -m "build: add build:federation and dev:remote scripts"
```

---

### Task 10: Add Gitea Actions release workflow

**Files:**
- Create: `.gitea/workflows/release.yml`

- [ ] **Step 1: Add secrets on the Gitea repo**

Via Gitea UI: Settings → Actions → Secrets. Add:
- `GITEA_TOKEN` — personal access token with `write:repository` scope.
- `VERDACCIO_TOKEN` — bonobo publish token (copy from existing `~/bonobo-terminal/.npmrc` or cmbox Verdaccio config).

- [ ] **Step 2: Create the workflow**

```yaml
# .gitea/workflows/release.yml
name: release
on:
  push:
    tags: ["v*.*.*"]

jobs:
  release:
    runs-on: melmbox
    steps:
      - uses: actions/checkout@v4

      - name: Install Bun
        run: |
          curl -fsSL https://bun.sh/install | bash
          echo "$HOME/.bun/bin" >> $GITHUB_PATH

      - run: bun install --frozen-lockfile
      - run: bun run typecheck
      - run: bun run build
      - run: bun run build:federation

      - name: Verify tag matches package.json
        run: test "v$(jq -r .version package.json)" = "${GITHUB_REF_NAME}"

      - name: Publish to Verdaccio
        run: |
          printf "//192.168.100.133:4873/:_authToken=%s\n" "${{ secrets.VERDACCIO_TOKEN }}" > /tmp/.npmrc
          npm publish --registry http://192.168.100.133:4873/ --userconfig /tmp/.npmrc
          rm /tmp/.npmrc

      - name: Upload federation bundle to release
        uses: akkuman/gitea-release-action@v1
        with:
          files: dist/federation/**/*
          token: ${{ secrets.GITEA_TOKEN }}
```

- [ ] **Step 3: Commit and push**

```bash
git add .gitea/workflows/release.yml
git commit -m "ci: release workflow for npm + federation bundle"
git push origin main
```

---

### Task 11: Cut first federation release (v0.5.0)

- [ ] **Step 1: Bump version**

```bash
cd ~/bonobo-ui
npm version 0.5.0 --no-git-tag-version
```

Verify `package.json` shows `"version": "0.5.0"`.

- [ ] **Step 2: Commit + tag**

```bash
git add package.json
git commit -m "chore: release v0.5.0 (first federation-aware release)"
git tag v0.5.0
git push origin main --follow-tags
```

- [ ] **Step 3: Watch CI**

Open `http://192.168.20.2:3032/m0nkey/bonobo-ui/actions`. Wait for `release` workflow to complete. Expected: green check in ~60s.

- [ ] **Step 4: Verify artifacts**

```bash
# npm tarball
curl -sSfI http://192.168.100.133:4873/@bonobo/ui/-/ui-0.5.0.tgz

# federation remote
curl -s "http://192.168.20.2:3032/api/v1/repos/m0nkey/bonobo-ui/releases/tags/v0.5.0" \
  | jq '.assets[] | .name'
```

Expected: tarball returns `200 OK`; release assets include `remoteEntry.js` and chunk files.

- [ ] **Step 5: Test fetch**

```bash
REMOTE_URL=$(curl -s "http://192.168.20.2:3032/api/v1/repos/m0nkey/bonobo-ui/releases/tags/v0.5.0" \
  | jq -r '.assets[] | select(.name == "remoteEntry.js") | .browser_download_url')
curl -sSfI "$REMOTE_URL"
```

Expected: `200 OK`. If CORS headers are missing, document a Gitea config fix and add as a follow-up (not a blocker — host will fetch it through its own origin).

---

## Phase 2 — Host consumption (in `bonobo-terminal/`)

> All paths relative to `~/bonobo-terminal/` unless stated otherwise.

### Task 12: Install host federation deps

**Files:**
- Modify: `src/package.json`

- [ ] **Step 1: Install**

```bash
cd ~/bonobo-terminal/src
bun add @module-federation/vite @module-federation/runtime
```

- [ ] **Step 2: Commit**

```bash
cd ~/bonobo-terminal
git add src/package.json bun.lock
git commit -m "build: add module federation deps to frontend"
```

---

### Task 13: Add federation plugin to host vite.config.ts

**Files:**
- Modify: `src/vite.config.ts`

- [ ] **Step 1: Read current config**

```bash
cat src/vite.config.ts
```

Note existing plugin array.

- [ ] **Step 2: Add federation plugin**

Insert at the top of the imports:

```ts
import { federation } from "@module-federation/vite";
```

Add to the plugins array (after `react()`):

```ts
federation({
  name: "bonobo_terminal_host",
  remotes: {},
  shared: {
    react: { singleton: true, requiredVersion: "^19.0.0" },
    "react-dom": { singleton: true, requiredVersion: "^19.0.0" },
    "@mantine/core": { singleton: true },
    "@mantine/hooks": { singleton: true },
    "@tabler/icons-react": { singleton: true },
  },
}),
```

- [ ] **Step 3: Verify the build still works**

```bash
bun run build
```

Expected: successful build, no new errors.

- [ ] **Step 4: Commit**

```bash
git add src/vite.config.ts
git commit -m "build: add module federation plugin (empty remotes)"
```

---

### Task 14: Implement remoteResolver with tests

**Files:**
- Create: `src/components/viewer/remoteResolver.ts`
- Create: `src/components/viewer/remoteResolver.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// src/components/viewer/remoteResolver.test.ts
import { test, expect, beforeEach, mock } from "bun:test";
import { resolveRemoteUrl, __setConfig } from "./remoteResolver";

beforeEach(() => {
  __setConfig({ giteaBase: "http://gitea.test", org: "ilya" });
});

test("local mode returns env override when set", async () => {
  const url = await resolveRemoteUrl("local", { localOverride: "http://localhost:9999/remoteEntry.js" });
  expect(url).toBe("http://localhost:9999/remoteEntry.js");
});

test("local mode falls back to default localhost:5000", async () => {
  const url = await resolveRemoteUrl("local", {});
  expect(url).toBe("http://localhost:5000/remoteEntry.js");
});

test("latest mode fetches /releases/latest and picks remoteEntry.js asset", async () => {
  const fetchMock = mock(async () => new Response(JSON.stringify({
    tag_name: "v0.5.0",
    assets: [
      { name: "remoteEntry.js", browser_download_url: "http://gitea.test/dl/v0.5.0/remoteEntry.js" },
      { name: "chunk-abc.js",   browser_download_url: "http://gitea.test/dl/v0.5.0/chunk-abc.js" },
    ],
  })));
  const url = await resolveRemoteUrl("latest", { fetchImpl: fetchMock });
  expect(fetchMock).toHaveBeenCalledWith("http://gitea.test/api/v1/repos/ilya/bonobo-ui/releases/latest");
  expect(url).toBe("http://gitea.test/dl/v0.5.0/remoteEntry.js");
});

test("tag mode targets /releases/tags/<tag>", async () => {
  const fetchMock = mock(async () => new Response(JSON.stringify({
    tag_name: "v0.4.0",
    assets: [{ name: "remoteEntry.js", browser_download_url: "http://gitea.test/dl/v0.4.0/remoteEntry.js" }],
  })));
  await resolveRemoteUrl({ tag: "v0.4.0" }, { fetchImpl: fetchMock });
  expect(fetchMock).toHaveBeenCalledWith("http://gitea.test/api/v1/repos/ilya/bonobo-ui/releases/tags/v0.4.0");
});

test("throws when remoteEntry.js asset is missing", async () => {
  const fetchMock = mock(async () => new Response(JSON.stringify({
    tag_name: "v0.5.0",
    assets: [{ name: "something-else.js", browser_download_url: "x" }],
  })));
  await expect(resolveRemoteUrl("latest", { fetchImpl: fetchMock })).rejects.toThrow(/remoteEntry.js.*missing/);
});

test("throws on non-200 response", async () => {
  const fetchMock = mock(async () => new Response("not found", { status: 404 }));
  await expect(resolveRemoteUrl("latest", { fetchImpl: fetchMock })).rejects.toThrow(/404/);
});
```

- [ ] **Step 2: Run and verify failure**

```bash
cd ~/bonobo-terminal/src
bun test components/viewer/remoteResolver.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement resolver**

```ts
// src/components/viewer/remoteResolver.ts
export type ResolveMode = "local" | "latest" | { tag: string };

interface Config {
  giteaBase: string;
  org: string;
  repo: string;
}

let config: Config = {
  giteaBase: import.meta.env.VITE_GITEA_BASE ?? "http://192.168.20.2:3032",
  org: import.meta.env.VITE_BONOBO_UI_ORG ?? "m0nkey",
  repo: "bonobo-ui",
};

export function __setConfig(partial: Partial<Config>) {
  config = { ...config, ...partial };
}

interface ResolveOpts {
  localOverride?: string;
  fetchImpl?: typeof fetch;
}

interface GiteaAsset {
  name: string;
  browser_download_url: string;
}

interface GiteaRelease {
  tag_name: string;
  assets: GiteaAsset[];
}

export async function resolveRemoteUrl(mode: ResolveMode, opts: ResolveOpts = {}): Promise<string> {
  if (mode === "local") {
    return opts.localOverride
      ?? import.meta.env.VITE_BONOBO_UI_LOCAL_URL
      ?? "http://localhost:5000/remoteEntry.js";
  }

  const path = mode === "latest"
    ? `/api/v1/repos/${config.org}/${config.repo}/releases/latest`
    : `/api/v1/repos/${config.org}/${config.repo}/releases/tags/${mode.tag}`;

  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${config.giteaBase}${path}`);
  if (!res.ok) throw new Error(`Gitea releases API returned ${res.status}`);
  const release = (await res.json()) as GiteaRelease;
  const asset = release.assets.find((a) => a.name === "remoteEntry.js");
  if (!asset) throw new Error(`remoteEntry.js missing from release ${release.tag_name}`);
  return asset.browser_download_url;
}

export async function listReleases(limit = 20, fetchImpl: typeof fetch = fetch): Promise<{ tag: string; publishedAt: string }[]> {
  const res = await fetchImpl(`${config.giteaBase}/api/v1/repos/${config.org}/${config.repo}/releases?limit=${limit}`);
  if (!res.ok) throw new Error(`Gitea releases API returned ${res.status}`);
  const releases = (await res.json()) as Array<{ tag_name: string; published_at: string }>;
  return releases.map((r) => ({ tag: r.tag_name, publishedAt: r.published_at }));
}
```

- [ ] **Step 4: Run and verify pass**

```bash
bun test components/viewer/remoteResolver.test.ts
```

Expected: PASS — 6 tests.

- [ ] **Step 5: Commit**

```bash
cd ~/bonobo-terminal
git add src/components/viewer/remoteResolver.ts src/components/viewer/remoteResolver.test.ts
git commit -m "feat(viewer): remoteResolver for module federation URL"
```

---

### Task 15: Implement remoteLoader with tests

**Files:**
- Create: `src/components/viewer/remoteLoader.ts`
- Create: `src/components/viewer/remoteLoader.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// src/components/viewer/remoteLoader.test.ts
import { test, expect, beforeEach } from "bun:test";

const storage = new Map<string, string>();
// @ts-expect-error shim for bun:test
globalThis.localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
  clear: () => storage.clear(),
  get length() { return storage.size; },
  key: (i: number) => Array.from(storage.keys())[i] ?? null,
};

beforeEach(() => storage.clear());

test("caches successful manifest to localStorage by URL", async () => {
  const { loadManifest, __setBackend } = await import("./remoteLoader");
  const manifest = { components: [{ slug: "foo", name: "Foo", category: "Inputs" as const, description: "", examples: [] }], version: "0.5.0" };
  __setBackend({ register: () => {}, load: async () => manifest });

  const got = await loadManifest("http://test/remoteEntry.js");
  expect(got.version).toBe("0.5.0");
  expect(storage.get("bonobo-ui.viewer.manifest-cache:http://test/remoteEntry.js")).toBeTruthy();
});

test("returns cached manifest when backend throws and cache exists", async () => {
  const { loadManifest, __setBackend } = await import("./remoteLoader");
  storage.set(
    "bonobo-ui.viewer.manifest-cache:http://test/remoteEntry.js",
    JSON.stringify({ components: [], version: "cached" })
  );
  __setBackend({ register: () => {}, load: async () => { throw new Error("boom"); } });

  const got = await loadManifest("http://test/remoteEntry.js", { fallbackToCache: true });
  expect(got.version).toContain("cached");
});

test("re-throws when no cache and fallback not requested", async () => {
  const { loadManifest, __setBackend } = await import("./remoteLoader");
  __setBackend({ register: () => {}, load: async () => { throw new Error("boom"); } });
  await expect(loadManifest("http://test/remoteEntry.js")).rejects.toThrow("boom");
});
```

- [ ] **Step 2: Run and verify failure**

```bash
bun test components/viewer/remoteLoader.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement loader**

```ts
// src/components/viewer/remoteLoader.ts
import { init, registerRemotes, loadRemote } from "@module-federation/runtime";

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";

export interface ComponentExampleBundle {
  name: string;
  render: () => unknown;
  source: string;
}

export interface ComponentBundle {
  slug: string;
  name: string;
  category: Category;
  description: string;
  examples: ComponentExampleBundle[];
}

export interface ManifestModule {
  components: ComponentBundle[];
  version: string;
}

interface Backend {
  register: (entry: string) => void;
  load: () => Promise<ManifestModule>;
}

let backend: Backend = {
  register(entry) {
    registerRemotes(
      [{ name: "bonobo_ui", entry, type: "module" }],
      { force: true }
    );
  },
  async load() {
    const mod = await loadRemote<ManifestModule>("bonobo_ui/manifest");
    if (!mod) throw new Error("loadRemote returned null");
    return mod;
  },
};

export function __setBackend(b: Backend) {
  backend = b;
}

let initialized = false;
function ensureInit() {
  if (initialized) return;
  init({ name: "bonobo_terminal_host", remotes: [] });
  initialized = true;
}

const CACHE_PREFIX = "bonobo-ui.viewer.manifest-cache:";

// Cache strips render() functions (not serializable); restored as no-ops for fallback.
interface SerializedExample { name: string; source: string; }
interface SerializedBundle { slug: string; name: string; category: Category; description: string; examples: SerializedExample[]; }
interface SerializedManifest { components: SerializedBundle[]; version: string; }

function writeCache(key: string, manifest: ManifestModule) {
  try {
    const serial: SerializedManifest = {
      version: manifest.version,
      components: manifest.components.map((c) => ({
        slug: c.slug, name: c.name, category: c.category, description: c.description,
        examples: c.examples.map((e) => ({ name: e.name, source: e.source })),
      })),
    };
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(serial));
  } catch { /* quota exceeded etc. */ }
}

function readCache(key: string): ManifestModule | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SerializedManifest;
    return {
      version: parsed.version + " (cached)",
      components: parsed.components.map((c) => ({
        ...c,
        examples: c.examples.map((e) => ({ ...e, render: () => null })),
      })),
    };
  } catch { return null; }
}

export async function loadManifest(
  remoteUrl: string,
  opts: { fallbackToCache?: boolean } = {}
): Promise<ManifestModule> {
  ensureInit();
  try {
    backend.register(remoteUrl);
    const manifest = await backend.load();
    writeCache(remoteUrl, manifest);
    return manifest;
  } catch (err) {
    if (opts.fallbackToCache) {
      const cached = readCache(remoteUrl);
      if (cached) return cached;
    }
    throw err;
  }
}
```

- [ ] **Step 4: Run and verify pass**

```bash
bun test components/viewer/remoteLoader.test.ts
```

Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
cd ~/bonobo-terminal
git add src/components/viewer/remoteLoader.ts src/components/viewer/remoteLoader.test.ts
git commit -m "feat(viewer): remoteLoader with localStorage fallback"
```

---

### Task 16: Build VersionDropdown component

**Files:**
- Create: `src/components/viewer/VersionDropdown.tsx`

- [ ] **Step 1: Create component**

```tsx
// src/components/viewer/VersionDropdown.tsx
import { useEffect, useState } from "react";
import { Select, Badge, Group } from "@mantine/core";
import { listReleases } from "./remoteResolver";
import type { ResolveMode } from "./remoteResolver";
import { formatRelativeTime } from "@bonobo/ui";

interface Props {
  mode: ResolveMode;
  onChange: (mode: ResolveMode) => void;
  disabled?: boolean;
  activeVersion?: string;
}

interface Release {
  tag: string;
  publishedAt: string;
}

export function VersionDropdown({ mode, onChange, disabled, activeVersion }: Props) {
  const [releases, setReleases] = useState<Release[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (disabled) return;
    listReleases(20)
      .then(setReleases)
      .catch((e) => setError(String(e.message ?? e)));
  }, [disabled]);

  const options = [
    { value: "latest", label: "latest" },
    ...releases.map((r) => ({
      value: `tag:${r.tag}`,
      label: `${r.tag} · ${formatRelativeTime(new Date(r.publishedAt).getTime())}`,
    })),
  ];

  const selectedValue = mode === "latest" ? "latest" : typeof mode === "object" ? `tag:${mode.tag}` : "";

  return (
    <Group gap="xs">
      <Select
        size="xs"
        w={220}
        data={options}
        value={selectedValue}
        disabled={disabled || !!error}
        onChange={(v) => {
          if (!v) return;
          if (v === "latest") onChange("latest");
          else if (v.startsWith("tag:")) onChange({ tag: v.slice(4) });
        }}
        placeholder={error ?? "Loading…"}
      />
      {activeVersion && <Badge size="sm" variant="light" color="gray">{activeVersion}</Badge>}
      {disabled && <Badge size="sm" variant="filled" color="orange">local</Badge>}
    </Group>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add src/components/viewer/VersionDropdown.tsx
git commit -m "feat(viewer): VersionDropdown over Gitea releases API"
```

---

### Task 17: Refactor ComponentsViewer to use the remote

> **Deviation from spec:** the spec called for a `VITE_BONOBO_UI_FEDERATION=1` feature flag that kept the old `import.meta.glob` path working alongside the new federation path. This plan omits the flag because (a) Phase 1 Task 11 has already cut a federation release before this task runs, (b) `VITE_BONOBO_UI_LOCAL=1` is still an escape hatch pointing at a local remote, and (c) the `packages/bonobo-ui` workspace remains intact until Phase 3, so if something is wrong the engineer can revert the viewer diff. If you want the flag, add a `VITE_BONOBO_UI_FEDERATION` check at the top of `ComponentsViewer.tsx` that branches between the new code and the old `import.meta.glob` version kept in a sibling file.

**Files:**
- Modify: `src/components/viewer/ComponentsViewer.tsx`
- Modify: `src/components/viewer/manifest.ts`
- Modify: `src/components/viewer/ComponentPage.tsx`
- Modify: `src/components/viewer/ViewerSidebar.tsx`
- Delete: `src/components/viewer/parseExamples.ts`

- [ ] **Step 1: Rewrite `manifest.ts` as thin accessors**

```ts
// src/components/viewer/manifest.ts
import type { ComponentBundle } from "./remoteLoader";

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";
export const CATEGORIES: Category[] = ["Inputs", "Display", "Layout", "Status", "Specialized"];

export function findComponent(bundles: ComponentBundle[], slug: string): ComponentBundle | undefined {
  return bundles.find((c) => c.slug === slug);
}
```

- [ ] **Step 2: Rewrite `ComponentsViewer.tsx`**

```tsx
// src/components/viewer/ComponentsViewer.tsx
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Skeleton, Stack } from "@mantine/core";
import { PageHeader, SplitPaneShell, ErrorBlock } from "@bonobo/ui";
import { ViewerSidebar } from "./ViewerSidebar";
import { ComponentPage } from "./ComponentPage";
import { VersionDropdown } from "./VersionDropdown";
import { findComponent } from "./manifest";
import { resolveRemoteUrl, type ResolveMode } from "./remoteResolver";
import { loadManifest, type ManifestModule } from "./remoteLoader";
import styles from "./viewer.module.css";

const LOCAL_MODE = import.meta.env.VITE_BONOBO_UI_LOCAL === "1";
const STORAGE_KEY = "bonobo-ui.viewer.version";

function slugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/components\/?([^/]*)\/?$/);
  if (!match) return null;
  return match[1] || null;
}

function loadStoredMode(): ResolveMode {
  if (LOCAL_MODE) return "local";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return "latest";
    const parsed = JSON.parse(raw);
    if (parsed === "latest" || (parsed && typeof parsed === "object" && "tag" in parsed)) return parsed;
  } catch { /* noop */ }
  return "latest";
}

function persistMode(mode: ResolveMode) {
  if (LOCAL_MODE) return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(mode));
}

export function ComponentsViewer() {
  const [slug, setSlug] = useState<string | null>(() => slugFromPath(window.location.pathname));
  const [mode, setMode] = useState<ResolveMode>(() => loadStoredMode());
  const [manifest, setManifest] = useState<ManifestModule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadToken = useRef(0);

  useEffect(() => {
    const handler = () => setSlug(slugFromPath(window.location.pathname));
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);

  useEffect(() => {
    const token = ++loadToken.current;
    setError(null);
    setManifest(null);
    (async () => {
      try {
        const url = await resolveRemoteUrl(mode);
        const m = await loadManifest(url, { fallbackToCache: true });
        if (loadToken.current === token) setManifest(m);
      } catch (e) {
        if (loadToken.current === token) setError(String((e as Error).message ?? e));
      }
    })();
  }, [mode]);

  const select = (next: string) => {
    window.history.pushState({}, "", `/components/${next}`);
    setSlug(next);
  };

  const setModeAndPersist = (next: ResolveMode) => {
    persistMode(next);
    setMode(next);
  };

  const bundles = manifest?.components ?? [];
  const entry = slug ? findComponent(bundles, slug) : null;

  const header: ReactNode = (
    <VersionDropdown
      mode={mode}
      onChange={setModeAndPersist}
      disabled={LOCAL_MODE}
      activeVersion={manifest?.version}
    />
  );

  return (
    <SplitPaneShell
      sidebar={<ViewerSidebar activeSlug={slug} onSelect={select} bundles={bundles} />}
      mainClassName={styles.mainBg}
    >
      {error && (
        <ErrorBlock
          title="Could not load component library"
          message={error}
          onRetry={() => setMode({ ...mode } as ResolveMode)}
        />
      )}
      {!error && !manifest && (
        <Stack p="xl" gap="md">
          <Skeleton height={40} width="40%" />
          <Skeleton height={200} />
          <Skeleton height={200} />
        </Stack>
      )}
      {manifest && entry && <ComponentPage entry={entry} headerExtra={header} />}
      {manifest && !entry && <Landing total={bundles.length} headerExtra={header} />}
    </SplitPaneShell>
  );
}

function Landing({ total, headerExtra }: { total: number; headerExtra: ReactNode }) {
  return (
    <div className={styles.content}>
      <PageHeader
        overline="Component Library"
        title="Bonobo UI"
        description="Internal React component library powering the Bonobo terminal. Pick a component from the left to see its stories, toggle the code block, and copy snippets to your clipboard."
        actions={headerExtra}
      />
      <p className={styles.landingStats}>
        {total} components &middot; grouped by Inputs, Display, Layout, Status, and Specialized.
      </p>
    </div>
  );
}
```

- [ ] **Step 3: Update `ComponentPage.tsx`**

```tsx
// src/components/viewer/ComponentPage.tsx
import type { ReactNode } from "react";
import { PageHeader } from "@bonobo/ui";
import type { ComponentBundle } from "./remoteLoader";
import { ExampleBlock } from "./ExampleBlock";
import styles from "./viewer.module.css";

interface Props {
  entry: ComponentBundle;
  headerExtra?: ReactNode;
}

export function ComponentPage({ entry, headerExtra }: Props) {
  return (
    <div className={styles.content}>
      <PageHeader
        overline={entry.category}
        title={entry.name}
        description={entry.description}
        actions={headerExtra}
      />

      {entry.examples.length === 0 ? (
        <div className={styles.empty}>
          No stories yet for <code>{entry.name}</code>.
        </div>
      ) : (
        entry.examples.map((example) => (
          <ExampleBlock
            key={example.name}
            name={example.name}
            source={example.source}
            render={example.render}
          />
        ))
      )}
    </div>
  );
}
```

- [ ] **Step 4: Update `ViewerSidebar.tsx` to accept bundles**

```bash
grep -n "COMPONENTS" src/components/viewer/ViewerSidebar.tsx
```

Replace any reference to the old `COMPONENTS` const with a `bundles: ComponentBundle[]` prop. The fix typically looks like:

```tsx
import type { ComponentBundle } from "./remoteLoader";

interface Props {
  activeSlug: string | null;
  onSelect: (slug: string) => void;
  bundles: ComponentBundle[];
}

export function ViewerSidebar({ activeSlug, onSelect, bundles }: Props) {
  // ...existing render logic, iterating over `bundles` grouped by category...
}
```

- [ ] **Step 5: Delete the old parseExamples.ts**

```bash
rm src/components/viewer/parseExamples.ts
```

- [ ] **Step 6: Typecheck**

```bash
cd ~/bonobo-terminal/src
bun run typecheck
```

Expected: clean. Fix any `COMPONENTS`/`getExamples`/`hasStories` references that still point at the old manifest.

- [ ] **Step 7: Commit**

```bash
cd ~/bonobo-terminal
git add src/components/viewer
git commit -m "feat(viewer): consume federation remote at runtime"
```

---

### Task 18: Manual smoke test — three modes

- [ ] **Step 1: Smoke-test "latest" mode against Gitea**

```bash
cd ~/bonobo-terminal
bun run dev
```

Open `http://localhost:5173/components`. Expected:
- Sidebar populates with components from v0.5.0.
- Badge shows `0.5.0` in header.
- Clicking a component renders its stories.
- Version dropdown shows `v0.5.0` + any earlier tags.

- [ ] **Step 2: Smoke-test version pinning**

Pick `v0.4.1` (earlier Verdaccio release) from the dropdown. Expected: viewer reloads; might show older component set (may have fewer components). If `v0.4.1` predates federation assets, viewer shows an error — acceptable, that's the expected "no federation remote in old release" behavior. Document the minimum supported tag as `v0.5.0`.

- [ ] **Step 3: Smoke-test local mode**

Terminal A:
```bash
cd ~/bonobo-ui
bun run dev:remote
```

Terminal B:
```bash
cd ~/bonobo-terminal
VITE_BONOBO_UI_LOCAL=1 bun run dev
```

Open `/components`. Expected: `[local]` pill; dropdown disabled; components render from localhost:5000 source. Edit a component file, save. Expected: HMR picks up the change and re-exposes the module. Browser refresh shows the update. (Federation does not HMR components automatically in all cases — a page refresh after save is acceptable for this iteration.)

- [ ] **Step 4: Smoke-test error state**

Stop the local dev server. Keep the terminal in `VITE_BONOBO_UI_LOCAL=1` mode. Reload. Expected: `ErrorBlock` displays, "Retry" offered.

- [ ] **Step 5: No commit — this is a manual validation gate.**

If all four steps pass, proceed. If any fail, file issues and fix before moving to Phase 3.

---

## Phase 3 — Remove the workspace package

### Task 19: Remove `packages/bonobo-ui` from monorepo ✅ Completed 2026-04-13 (commit `dd515a4`)

**Files:**
- Modify: `package.json` (root)
- Delete: `packages/bonobo-ui/` (entire directory)

- [ ] **Step 1: Remove workspace from root package.json**

In `~/bonobo-terminal/package.json`, change:

```json
"workspaces": ["server", "src", "packages/bonobo-ui"],
```

to:

```json
"workspaces": ["server", "src"],
```

And remove `packages/bonobo-ui` from the `dev` script:

```json
"dev": "(cd server && bun run dev) & (cd src && bun run dev) & wait",
```

- [ ] **Step 2: Delete the package directory**

```bash
cd ~/bonobo-terminal
rm -rf packages/bonobo-ui
rmdir packages 2>/dev/null || true  # remove packages/ if now empty
```

- [ ] **Step 3: Reinstall**

```bash
bun install
```

Expected: `@bonobo/ui` resolves from Verdaccio. Confirm:

```bash
ls node_modules/@bonobo/ui/dist
```

Should see the published `dist/bonobo-ui.js` and friends.

- [ ] **Step 4: Verify build + typecheck still pass**

```bash
cd src && bun run typecheck
bun run build
```

Expected: clean.

- [ ] **Step 5: Commit**

```bash
cd ~/bonobo-terminal
git add package.json bun.lock
git add -u packages
git commit -m "refactor: remove packages/bonobo-ui workspace — package now lives at 192.168.20.2:3032/m0nkey/bonobo-ui"
```

---

### Task 20: Final end-to-end regression ✅ Typecheck + build verified 2026-04-13; full `bun run dev` / E2E run not performed yet

- [ ] **Step 1: Full dev run**

```bash
bun run dev
```

Expected: server on :3000, frontend on :5173, no failing imports. Open `http://localhost:5173` and verify:
- Chat UI loads.
- `/components` route loads and displays components via federation.
- No console errors about missing `@bonobo/ui` exports.

- [ ] **Step 2: Playwright E2E**

```bash
bun run test:e2e
```

Expected: all tests pass.

- [ ] **Step 3: No commit unless fixes are required.**

---

## Phase 4 — Documentation

### Task 21: Write `~/bonobo-ui/README.md`

**Files:**
- Create: `~/bonobo-ui/README.md`

- [ ] **Step 1: Write README**

````markdown
# @bonobo/ui

React component library for the Bonobo terminal and related projects.

## Installation

```bash
echo "@bonobo:registry=http://192.168.100.133:4873/" >> ~/.npmrc
bun add @bonobo/ui
```

## Local development

```bash
bun install
bun run dev          # watches lib bundle
bun run dev:remote   # serves federation remote on http://localhost:5000
bun run ladle        # story browser
```

Point the terminal's `/components` route at your local remote:

```bash
cd ~/bonobo-terminal
VITE_BONOBO_UI_LOCAL=1 bun run dev
```

## Release

```bash
npm version patch    # or minor/major
git push --follow-tags
```

Tag push triggers `.gitea/workflows/release.yml` which:
1. Publishes npm tarball to Verdaccio (`cmbox:4873`).
2. Uploads federation bundle (`remoteEntry.js` + chunks + CSS) as release assets.

Terminal viewers pick up the new release immediately via "latest" or the version dropdown.

## Adding a component

1. Create `src/components/Foo/Foo.tsx`, `Foo.module.css`, `index.ts`, `Foo.stories.tsx`.
2. Export from `src/index.ts`.
3. Add an entry to `src/components/_meta.ts` (slug, name, category, description).
4. `bun run typecheck && bun run build:federation` to validate.
5. Cut a release.
````

- [ ] **Step 2: Commit**

```bash
cd ~/bonobo-ui
git add README.md
git commit -m "docs: local dev, release, and contribution guide"
git push
```

---

### Task 22: Write `bonobo-terminal/docs/component-viewer.md`

**Files:**
- Create: `bonobo-terminal/docs/component-viewer.md`

- [ ] **Step 1: Write guide**

````markdown
# Component viewer (`/components`)

The `/components` route in the terminal renders `@bonobo/ui` stories via
Module Federation at runtime. Components are NOT imported from
`node_modules` — they're fetched from `192.168.20.2:3032/m0nkey/bonobo-ui` release
assets.

## Modes

| Mode | How to activate | Remote |
|---|---|---|
| `latest` (default) | no env vars | Gitea `/releases/latest` |
| pinned tag | pick from version dropdown | Gitea `/releases/tags/<tag>` |
| local dev | `VITE_BONOBO_UI_LOCAL=1 bun run dev` (host) + `bun run dev:remote` in `~/bonobo-ui/` | `http://localhost:5000/remoteEntry.js` |

The last non-local selection is persisted to `localStorage["bonobo-ui.viewer.version"]`.

## Environment variables

| Variable | Purpose |
|---|---|
| `VITE_GITEA_BASE` | Gitea base URL (default `http://192.168.20.2:3032`) |
| `VITE_BONOBO_UI_ORG` | Gitea org/user that owns the repo (default `m0nkey`) |
| `VITE_BONOBO_UI_LOCAL` | `1` → force local remote, disable dropdown |
| `VITE_BONOBO_UI_LOCAL_URL` | Override the default `http://localhost:5000/remoteEntry.js` |

## Error recovery

If a release is broken, pick a prior tag from the dropdown. The viewer
also caches the last successfully loaded manifest in localStorage and
will fall back to it (with a `(cached)` suffix on the version badge) if
the remote is unreachable.

## Minimum supported release

Federation bundles are produced from `v0.5.0` onward. Selecting an
earlier tag shows an error.
````

- [ ] **Step 2: Commit**

```bash
cd ~/bonobo-terminal
git add docs/component-viewer.md
git commit -m "docs: component viewer modes and env vars"
```

---

### Task 23: Update CLAUDE.md and auto-memory

**Files:**
- Modify: `CLAUDE.md`
- Modify: `~/.claude/projects/-home-ishevchenko-bonobo-terminal/memory/project_bonobo_ui_library.md`
- Modify: `~/.claude/projects/-home-ishevchenko-bonobo-terminal/memory/MEMORY.md` (if title/description changes)

- [ ] **Step 1: Update CLAUDE.md Component Library section**

Find the `### Component Library (@bonobo/ui)` heading. Replace the "Location" sentence with:

```
**Location**: Standalone repo at `192.168.20.2:3032/m0nkey/bonobo-ui` (no longer a workspace in this monorepo).
**Runtime**: Federation bundle loaded at runtime by `/components` viewer from Gitea release assets.
**Build-time**: Normal Verdaccio install (`@bonobo:registry=http://192.168.100.133:4873/`).
```

Also remove any sentence that mentions `packages/bonobo-ui/` — replace file paths with `192.168.20.2:3032/m0nkey/bonobo-ui` references.

- [ ] **Step 2: Update memory file**

Rewrite `project_bonobo_ui_library.md` to reflect: standalone repo, federation path for viewer, Verdaccio path for app, release workflow.

- [ ] **Step 3: Commit**

```bash
cd ~/bonobo-terminal
git add CLAUDE.md
git commit -m "docs(CLAUDE): reflect @bonobo/ui standalone repo"
```

Memory file is outside the repo — save it directly with the memory system.

---

## Done when

- [ ] `~/bonobo-ui/` exists, is a Gitea repo, has `v0.5.0` or higher tagged.
- [ ] `http://192.168.20.2:3032/m0nkey/bonobo-ui/releases/latest` returns a release with `remoteEntry.js` asset.
- [ ] `http://192.168.100.133:4873/-/web/detail/@bonobo/ui` shows the latest version.
- [ ] `packages/bonobo-ui/` is gone from `~/bonobo-terminal/`.
- [ ] `/components` route loads against Gitea by default and has a working version dropdown.
- [ ] `VITE_BONOBO_UI_LOCAL=1` + local `dev:remote` yields a working iteration loop.
- [ ] `bun run test:e2e` passes.
- [ ] CLAUDE.md and auto-memory reflect the new layout.
