# B5 — Download & Exec Merges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse `download_youtube` + `download_deviantart` into one `download_media` tool with URL-based site dispatch; absorb `batch_commands` into `exec_script` via a dual-shape signature. Net −2 tool slots, cleaner model decision space.

**Architecture:** Downloads merge factors each site's logic into a pure `dispatch(url, options, ctx)` module imported by a thin `downloadMedia.ts` handler, which routes via a shared `siteDetect.ts` URL mapper. Exec merge keeps `exec_script.ts` as the single entry point; a validation gate at the top chooses between the existing script-mode body and a new commands-mode body (extracted from `batchCommands.ts`) that preserves per-command structured output.

**Tech Stack:** Bun, Hono, TypeScript; `yt-dlp` + `gallery-dl` (external CLIs); `@bonobo/ui` for the frontend tool-group display.

**Spec:** `docs/superpowers/specs/2026-04-17-b5-download-and-exec-merges-design.md`.

---

## File Structure

**New files:**
- `server/src/tools/download/siteDetect.ts` — pure URL → site mapper.
- `server/src/tools/download/youtubeDispatch.ts` — extracted YouTube logic (yt-dlp + MeTube fallback), export `dispatch(url, options, ctx)`.
- `server/src/tools/download/deviantartDispatch.ts` — extracted DeviantArt logic (gallery-dl), export `dispatch(url, options, ctx)`.
- `server/src/tools/download/downloadMedia.ts` — top-level handler; registers `download_media`.
- `server/src/__tests__/tools/download/siteDetect.test.ts` — unit tests.
- `server/src/__tests__/tools/download/downloadMedia.test.ts` — dispatch-routing tests.
- `server/src/__tests__/tools/core/execScript.test.ts` — commands-mode tests (extend if existing file present).
- Additional tests extending `commandRisk.test.ts` (if that file exists).

**Modified files:**
- `server/src/tools/core/execScript.ts` — add commands-mode branch + validation.
- `server/src/tools/index.ts` — remove 3 imports (`batchCommands`, `downloadYoutube`, `downloadDeviantart`), add 1 (`downloadMedia`).
- `server/data/tool-definitions.json` — remove 3 entries, add `download_media`, update `exec_script` schema.
- `server/src/services/tools/commandRisk.ts` — remove `batch_commands` / `download_youtube` / `download_deviantart` entries; add `download_media: "execute"`; extend `getRiskTier` with an `exec_script` branch.
- `server/src/services/tools/toolRouter.ts` — update download-group keywords and any `batch_commands` references.
- `server/src/services/systemPrompt.ts` — remove any mentions of the three removed tool names; update if `exec_script` is referenced.
- `src/utils/toolGroups.ts` — swap display names in `TOOL_GROUPS.download`; drop `batch_commands` from `CORE_TOOLS` if present.
- `src/components/knowledge-map/knowledgeMapData.ts` — swap tool nodes.
- `CLAUDE.md` — tool tables, tool safety guardrails, discoverable tools.
- `CHANGELOG.md` — append B5 entry.

**Deleted files:**
- `server/src/tools/download/downloadYoutube.ts`
- `server/src/tools/download/downloadDeviantart.ts`
- `server/src/tools/core/batchCommands.ts`
- Any obsolete tests for the removed tools.

---

## Sequencing

Phase A — downloads (Tasks 1–5). Phase B — exec (Tasks 6–8). Phase C — docs + verify (Tasks 9–10). Each task ends with its own commit so the branch stays bisectable.

---

## Task 1: Add `siteDetect` helper (TDD)

**Files:**
- Create: `server/src/tools/download/siteDetect.ts`
- Create: `server/src/__tests__/tools/download/siteDetect.test.ts`

- [ ] **Step 1: Write the failing test.**

Write to `/home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/download/siteDetect.test.ts`:

```ts
import { describe, it, expect } from "bun:test";
import { detectSite } from "../../../tools/download/siteDetect.js";

describe("detectSite", () => {
  it("detects youtube.com", () => {
    expect(detectSite("https://www.youtube.com/watch?v=XXX")).toBe("youtube");
    expect(detectSite("https://youtube.com/watch?v=XXX")).toBe("youtube");
    expect(detectSite("https://m.youtube.com/watch?v=XXX")).toBe("youtube");
    expect(detectSite("https://music.youtube.com/watch?v=XXX")).toBe("youtube");
  });

  it("detects youtu.be", () => {
    expect(detectSite("https://youtu.be/XXX")).toBe("youtube");
  });

  it("detects deviantart.com and subdomains", () => {
    expect(detectSite("https://www.deviantart.com/artist")).toBe("deviantart");
    expect(detectSite("https://artist.deviantart.com/gallery")).toBe("deviantart");
    expect(detectSite("https://deviantart.com/foo")).toBe("deviantart");
  });

  it("returns null for unknown hosts", () => {
    expect(detectSite("https://example.com/file.mp4")).toBeNull();
    expect(detectSite("https://twitter.com/user")).toBeNull();
  });

  it("returns null for invalid URLs", () => {
    expect(detectSite("not-a-url")).toBeNull();
    expect(detectSite("")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/tools/download/siteDetect.test.ts 2>&1 | tail -10`
Expected: FAIL with module-not-found error on the import.

- [ ] **Step 3: Write the implementation.**

Write to `/home/ishevchenko/bonobo-terminal/server/src/tools/download/siteDetect.ts`:

```ts
export type DetectedSite = "youtube" | "deviantart";

export function detectSite(url: string): DetectedSite | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (/^(www\.|m\.|music\.)?youtube\.com$/.test(host) || host === "youtu.be") {
    return "youtube";
  }
  if (host === "deviantart.com" || host.endsWith(".deviantart.com")) {
    return "deviantart";
  }
  return null;
}
```

- [ ] **Step 4: Run the test to verify it passes.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/tools/download/siteDetect.test.ts 2>&1 | tail -10`
Expected: 5 pass / 0 fail.

- [ ] **Step 5: Typecheck.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -5`
Expected: no new errors in `siteDetect.ts`.

- [ ] **Step 6: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/tools/download/siteDetect.ts \
        server/src/__tests__/tools/download/siteDetect.test.ts
git commit -m "feat(download): add siteDetect URL mapper for download_media dispatch"
```

---

## Task 2: Extract `youtubeDispatch.ts` (mechanical extraction, no new tests)

**Files:**
- Create: `server/src/tools/download/youtubeDispatch.ts`
- Read (no edit yet): `server/src/tools/download/downloadYoutube.ts` (source of the extraction)

The existing `downloadYoutube.ts` couples tool registration (`registerTool`) with the actual download logic. Extract the logic into a pure function so `downloadMedia.ts` can call it. Keep `downloadYoutube.ts` functional for now — Task 5 removes it.

- [ ] **Step 1: Inspect the source.**

Run: `grep -n "registerTool\|async function" /home/ishevchenko/bonobo-terminal/server/src/tools/download/downloadYoutube.ts`
Expected: `registerTool("download_youtube", async (args, context) => { ... })`, and helpers like `tryMetube`, `tryYtdlp`, `parseYtdlpProgress`. The body of the `registerTool` callback is what needs extracting.

- [ ] **Step 2: Create the dispatcher module.**

Write to `/home/ishevchenko/bonobo-terminal/server/src/tools/download/youtubeDispatch.ts`:

```ts
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { runAsUser } from "../../services/tools/sandbox.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { createLogger } from "../../utils/logger.js";
import { downloadManager } from "../../services/downloadManager.js";
import { statSync } from "fs";
import { DOWNLOADS_DIR } from "../../config/paths.js";

const log = createLogger("yt-download");

export interface YoutubeDispatchContext {
  convId: string;
  cwd: string;
  onProgress?: (status: string) => void;
  signal?: AbortSignal;
  uploadedImagePath?: string;
}

export interface YoutubeDispatchOptions {
  format?: string;      // "video" | "audio"; defaults to "video"
  playlist?: boolean;   // explicit playlist opt-in
}

export async function dispatchYoutube(
  url: string,
  options: YoutubeDispatchOptions,
  ctx: YoutubeDispatchContext,
): Promise<string> {
  const format = options.format ?? "video";
  const playlistExplicit = options.playlist !== undefined;
  const playlist = options.playlist === true;

  const hasPlaylistParam = /[?&]list=/.test(url) || /\/playlist\?/.test(url);
  if (hasPlaylistParam && !playlistExplicit) {
    return "This URL contains a playlist. Please confirm with the user: do they want just the single video, or the full playlist? " +
      "Call again with options.playlist=true for the entire playlist, or options.playlist=false for just the single video.";
  }

  ctx.onProgress?.("Starting download...");
  const localResult = await tryYtdlp(url, format, playlist, (status) => ctx.onProgress?.(status));
  if (localResult.startsWith("Downloaded")) return localResult;

  log.info(`Local yt-dlp failed (${localResult.slice(0, 80)}), trying MeTube`);
  ctx.onProgress?.("Queuing on MeTube (remote)...");
  const metubeResult = await tryMetube(url, format);
  if (metubeResult) return metubeResult + " (note: file downloads to melmbox, not local)";

  return localResult;
}

// --- internal helpers: tryMetube, tryYtdlp, parseYtdlpProgress ---
// Copy VERBATIM from downloadYoutube.ts. Do NOT change any logic.
```

Copy the private helpers (`tryMetube`, `tryYtdlp`, `parseYtdlpProgress`, and any other internal functions) from `downloadYoutube.ts` into `youtubeDispatch.ts` below the exported `dispatchYoutube` function. Do NOT rewrite them — literal copy with identical behavior.

- [ ] **Step 3: Typecheck.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -10`
Expected: no new errors. Because we haven't imported `youtubeDispatch.ts` anywhere yet, it's compiled but unused — safe.

- [ ] **Step 4: Full test run (sanity).**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: baseline (~1022 pass / ~109 fail). No regressions.

- [ ] **Step 5: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/tools/download/youtubeDispatch.ts
git commit -m "refactor(download): extract YouTube dispatcher from downloadYoutube tool"
```

---

## Task 3: Extract `deviantartDispatch.ts`

**Files:**
- Create: `server/src/tools/download/deviantartDispatch.ts`
- Read: `server/src/tools/download/downloadDeviantart.ts`

Mirror of Task 2. Extract the gallery-dl body into a pure dispatch function.

- [ ] **Step 1: Inspect the source.**

Run: `grep -n "registerTool\|async function\|function " /home/ishevchenko/bonobo-terminal/server/src/tools/download/downloadDeviantart.ts`
Note the exported helpers and internal functions.

- [ ] **Step 2: Create the dispatcher.**

Write to `/home/ishevchenko/bonobo-terminal/server/src/tools/download/deviantartDispatch.ts`:

```ts
import { runAsUser } from "../../services/tools/sandbox.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { downloadManager } from "../../services/downloadManager.js";
import { DOWNLOADS_DIR } from "../../config/paths.js";

const log = createLogger("da-download");

export interface DeviantartDispatchContext {
  convId: string;
  cwd: string;
  onProgress?: (status: string) => void;
}

export interface DeviantartDispatchOptions {
  range?: string;    // gallery-dl --range
  limit?: number;    // max items (maps to --range 1-N if not explicit)
}

export async function dispatchDeviantart(
  url: string,
  options: DeviantartDispatchOptions,
  ctx: DeviantartDispatchContext,
): Promise<string> {
  // Body extracted from downloadDeviantart.ts' registerTool callback. Copy verbatim
  // from the original file — same command build, same progress parsing, same file
  // registration logic. Rename references to `args.url` -> `url`, `args.range` ->
  // `options.range`, `args.limit` -> `options.limit`. Rename `context.convId` ->
  // `ctx.convId`. No other logic changes.

  // ... (paste existing code here during implementation)
}

// --- internal helpers copied verbatim from downloadDeviantart.ts ---
```

The copy is mechanical: the existing `registerTool("download_deviantart", async (args, context) => { ... })` body becomes `dispatchDeviantart(url, options, ctx)`, with arg references updated. All helpers (progress parsing, file register, error handling) copy verbatim.

- [ ] **Step 3: Typecheck.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -10`
Expected: no new errors.

- [ ] **Step 4: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/tools/download/deviantartDispatch.ts
git commit -m "refactor(download): extract DeviantArt dispatcher from downloadDeviantart tool"
```

---

## Task 4: Create `download_media` handler + tests

**Files:**
- Create: `server/src/tools/download/downloadMedia.ts`
- Create: `server/src/__tests__/tools/download/downloadMedia.test.ts`

- [ ] **Step 1: Write the failing test.**

Write to `/home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/download/downloadMedia.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "bun:test";
import { mock } from "bun:test";

// Stub the dispatchers before the handler module loads so registerTool sees our stubs.
let youtubeCalls: Array<{ url: string; options: unknown }> = [];
let deviantartCalls: Array<{ url: string; options: unknown }> = [];

mock.module("../../../tools/download/youtubeDispatch.js", () => ({
  dispatchYoutube: async (url: string, options: unknown) => {
    youtubeCalls.push({ url, options });
    return "Downloaded (stub): youtube";
  },
}));

mock.module("../../../tools/download/deviantartDispatch.js", () => ({
  dispatchDeviantart: async (url: string, options: unknown) => {
    deviantartCalls.push({ url, options });
    return "Downloaded (stub): deviantart";
  },
}));

// Importing the handler triggers registerTool; we call it via the registry.
import "../../../tools/download/downloadMedia.js";
import { registerTool } from "../../../services/tools/toolExecutor.js";
void registerTool;  // keep import alive

// Re-export the registry lookup via a helper to get a callable handler.
import * as toolExec from "../../../services/tools/toolExecutor.js";

describe("download_media handler", () => {
  beforeEach(() => {
    youtubeCalls = [];
    deviantartCalls = [];
  });

  async function callDownloadMedia(args: Record<string, unknown>) {
    const toolCall = { id: "test", name: "download_media", arguments: args };
    // Use skipApproval to bypass the WS approval flow during tests.
    const result = await toolExec.executeTool("test-conv", toolCall, undefined, { skipApproval: true });
    return result.content;
  }

  it("routes auto-detected YouTube URL to youtubeDispatch", async () => {
    const result = await callDownloadMedia({ url: "https://www.youtube.com/watch?v=XXX" });
    expect(youtubeCalls).toHaveLength(1);
    expect(youtubeCalls[0].url).toBe("https://www.youtube.com/watch?v=XXX");
    expect(deviantartCalls).toHaveLength(0);
    expect(String(result)).toContain("youtube");
  });

  it("routes auto-detected DeviantArt URL to deviantartDispatch", async () => {
    const result = await callDownloadMedia({ url: "https://www.deviantart.com/artist" });
    expect(deviantartCalls).toHaveLength(1);
    expect(youtubeCalls).toHaveLength(0);
    expect(String(result)).toContain("deviantart");
  });

  it("uses explicit site override when URL host is unknown", async () => {
    const result = await callDownloadMedia({ url: "https://proxy.example/yt?v=XXX", site: "youtube" });
    expect(youtubeCalls).toHaveLength(1);
    expect(deviantartCalls).toHaveLength(0);
  });

  it("returns an error for unknown URL with no override", async () => {
    const result = await callDownloadMedia({ url: "https://example.com/video.mp4" });
    expect(String(result).toLowerCase()).toContain("supported");
    expect(youtubeCalls).toHaveLength(0);
    expect(deviantartCalls).toHaveLength(0);
  });

  it("passes limit and options through to dispatcher", async () => {
    await callDownloadMedia({
      url: "https://www.youtube.com/watch?v=XXX",
      limit: 5,
      options: { format: "audio" },
    });
    expect(youtubeCalls[0].options).toEqual({ format: "audio", limit: 5 });
  });
});
```

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/tools/download/downloadMedia.test.ts 2>&1 | tail -10`
Expected: FAIL with `downloadMedia.js` module-not-found.

- [ ] **Step 2: Write the handler.**

Write to `/home/ishevchenko/bonobo-terminal/server/src/tools/download/downloadMedia.ts`:

```ts
import { registerTool } from "../../services/tools/toolExecutor.js";
import { detectSite, type DetectedSite } from "./siteDetect.js";
import { dispatchYoutube } from "./youtubeDispatch.js";
import { dispatchDeviantart } from "./deviantartDispatch.js";
import { str } from "../../utils/toolArgs.js";

registerTool("download_media", async (args, context) => {
  const url = str(args, "url").trim();
  if (!url) return "Error: url is required.";

  const siteOverride = typeof args.site === "string" ? (args.site as string) : undefined;
  const detected = detectSite(url);
  const site: DetectedSite | null =
    siteOverride === "youtube" || siteOverride === "deviantart"
      ? siteOverride
      : detected;

  if (!site) {
    return `Error: URL is not from a supported site. Supported: youtube, deviantart. ` +
      `Override with site="youtube" or site="deviantart" if using a proxied frontend.`;
  }

  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const userOptions = (args.options && typeof args.options === "object" && !Array.isArray(args.options))
    ? (args.options as Record<string, unknown>)
    : {};
  const options = limit !== undefined ? { ...userOptions, limit } : userOptions;

  const ctx = {
    convId: context.convId,
    cwd: context.cwd,
    onProgress: context.onProgress,
    signal: context.signal,
  };

  if (site === "youtube") {
    return dispatchYoutube(url, options as Record<string, unknown>, ctx);
  }
  return dispatchDeviantart(url, options as Record<string, unknown>, ctx);
});
```

- [ ] **Step 3: Run tests.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/tools/download/downloadMedia.test.ts 2>&1 | tail -15`
Expected: 5 pass / 0 fail.

- [ ] **Step 4: Typecheck + full suite.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -5`
Expected: no new errors in `downloadMedia.ts`.

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: 5 additional passes, no new failures.

- [ ] **Step 5: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/tools/download/downloadMedia.ts \
        server/src/__tests__/tools/download/downloadMedia.test.ts
git commit -m "feat(download): add download_media handler with site dispatch"
```

---

## Task 5: Remove old download tools + wire new registration

**Files:**
- Delete: `server/src/tools/download/downloadYoutube.ts`
- Delete: `server/src/tools/download/downloadDeviantart.ts`
- Modify: `server/src/tools/index.ts`
- Modify: `server/data/tool-definitions.json`
- Modify: `server/src/services/tools/commandRisk.ts`
- Modify: `server/src/services/tools/toolRouter.ts` (download-group keywords, if applicable)
- Modify: `src/utils/toolGroups.ts`
- Modify: `src/components/knowledge-map/knowledgeMapData.ts`
- Delete: any `downloadYoutube.test.ts` / `downloadDeviantart.test.ts` if they exist

- [ ] **Step 1: Inventory references.**

Run: `grep -rn "download_youtube\|download_deviantart\|downloadYoutube\|downloadDeviantart" /home/ishevchenko/bonobo-terminal/server /home/ishevchenko/bonobo-terminal/src /home/ishevchenko/bonobo-terminal/CLAUDE.md --include="*.ts" --include="*.tsx" --include="*.json" --include="*.md" | grep -v "docs/superpowers/specs/2026-04-17" | grep -v "docs/superpowers/plans/2026-04-17" | grep -v "server/dumps/"`

Note all matching files. The plan files are allowed to remain; all other refs must be updated.

- [ ] **Step 2: Delete old tool source files.**

Run:
```bash
rm /home/ishevchenko/bonobo-terminal/server/src/tools/download/downloadYoutube.ts
rm /home/ishevchenko/bonobo-terminal/server/src/tools/download/downloadDeviantart.ts
```

- [ ] **Step 3: Update the tools barrel.**

Edit `/home/ishevchenko/bonobo-terminal/server/src/tools/index.ts`. Replace the Download block:

```ts
// Download: files, YouTube, DeviantArt
import "./download/downloadFile.js";
import "./download/downloadYoutube.js";
import "./download/downloadDeviantart.js";
```

with:

```ts
// Download: generic file + media (YouTube, DeviantArt)
import "./download/downloadFile.js";
import "./download/downloadMedia.js";
```

- [ ] **Step 4: Update `tool-definitions.json`.**

Open `/home/ishevchenko/bonobo-terminal/server/data/tool-definitions.json`. In the `download` array, remove the objects with `"name": "download_youtube"` and `"name": "download_deviantart"`. Add a new entry:

```json
{
  "name": "download_media",
  "description": "Download media from a supported site (YouTube, DeviantArt). URL-based auto-detection; explicit site override for proxied/alternate frontends. Pass site-specific options via options (e.g., { format: \"best\", range: \"1-10\" }).",
  "parameters": {
    "type": "object",
    "properties": {
      "url":     { "type": "string", "description": "URL to download from" },
      "site":    { "type": "string", "enum": ["youtube", "deviantart"], "description": "Optional override; auto-detected from URL hostname if omitted" },
      "limit":   { "type": "integer", "description": "Optional cap on items for albums/playlists" },
      "options": { "type": "object", "additionalProperties": true, "description": "Site-specific options (e.g., { format: \"best\", range: \"1-10\" })" }
    },
    "required": ["url"]
  },
  "riskTier": "execute"
}
```

Verify JSON still parses: `bun -e "JSON.parse(require('fs').readFileSync('server/data/tool-definitions.json','utf8')); console.log('ok')"`.

- [ ] **Step 5: Update `commandRisk.ts`.**

Edit `/home/ishevchenko/bonobo-terminal/server/src/services/tools/commandRisk.ts`. In the `RISK_TIERS` map:
- Delete the `download_youtube` entry.
- Delete the `download_deviantart` entry.
- Add `download_media: "execute",`.

- [ ] **Step 6: Update `toolRouter.ts` download-group triggers.**

Run: `grep -n "download_youtube\|download_deviantart\|download_media\|download" /home/ishevchenko/bonobo-terminal/server/src/services/tools/toolRouter.ts | head -20`

In any array literal or Set that lists download tools by name, replace `"download_youtube"` / `"download_deviantart"` with `"download_media"`. Preserve ordering where possible. If only trigger keywords change (no name list), make sure "youtube" / "deviantart" / "media" still trigger the download group.

- [ ] **Step 7: Update `systemPrompt.ts` references.**

Run: `grep -n "download_youtube\|download_deviantart" /home/ishevchenko/bonobo-terminal/server/src/services/systemPrompt.ts`
For each match, replace with `download_media` if the context is a tool-name listing, or rephrase if the context is prose describing a specific site's behavior (favor the merged description).

- [ ] **Step 8: Update frontend toolGroups.**

Edit `/home/ishevchenko/bonobo-terminal/src/utils/toolGroups.ts`. In `TOOL_GROUPS.download.tools`:
Before:
```ts
tools: ["download_file", "download_youtube", "download_deviantart"],
```
After:
```ts
tools: ["download_file", "download_media"],
```

- [ ] **Step 9: Update frontend knowledge-map.**

Edit `/home/ishevchenko/bonobo-terminal/src/components/knowledge-map/knowledgeMapData.ts`. Remove any item/node referencing `download_youtube` or `download_deviantart`. Add one for `download_media` if the file tracks individual tools. If the file tracks groups with counts, update the count on the download group to reflect the new count (-2, +1 = -1 net).

- [ ] **Step 10: Remove any obsolete test files.**

Run: `ls /home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/download/`
If you see `downloadYoutube.test.ts` or `downloadDeviantart.test.ts`, delete them: `rm /home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/download/downloadYoutube.test.ts` (and likewise for deviantart).

- [ ] **Step 11: Grep verify.**

Run: `grep -rn "download_youtube\|download_deviantart" server/ src/ CLAUDE.md README.md 2>/dev/null | grep -v "server/dumps/"`
Expected: empty output. If anything remains outside allowed locations, open it and remove.

- [ ] **Step 12: Typecheck + test.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -10`
Expected: no new errors.

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: no new failures beyond baseline. `download_media` tests still pass.

Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck 2>&1 | tail -5`
Expected: no new errors.

- [ ] **Step 13: Commit with explicit paths.**

```bash
cd /home/ishevchenko/bonobo-terminal
git status  # verify only your files are modified
git add server/src/tools/index.ts \
        server/data/tool-definitions.json \
        server/src/services/tools/commandRisk.ts \
        server/src/services/tools/toolRouter.ts \
        server/src/services/systemPrompt.ts \
        src/utils/toolGroups.ts \
        src/components/knowledge-map/knowledgeMapData.ts
# Explicitly stage the deletions:
git add -u server/src/tools/download/downloadYoutube.ts \
           server/src/tools/download/downloadDeviantart.ts
# Remove any obsolete test files you deleted in Step 10:
# git add -u server/src/__tests__/tools/download/downloadYoutube.test.ts
git commit -m "chore(download): remove download_youtube/download_deviantart in favor of download_media

Part of B5 audit bundle. Site-specific dispatchers now live in
youtubeDispatch.ts / deviantartDispatch.ts; download_media handles
the registration and URL-based site detection."
```

---

## Task 6: Extend `commandRisk.ts` for `exec_script` commands-mode (TDD)

**Files:**
- Modify: `server/src/services/tools/commandRisk.ts`
- Modify (or create): `server/src/__tests__/services/tools/commandRisk.test.ts`

- [ ] **Step 1: Write failing tests.**

If `server/src/__tests__/services/tools/commandRisk.test.ts` exists, extend it. Otherwise create it. Append these cases:

```ts
import { describe, it, expect } from "bun:test";
import { getRiskTier } from "../../../services/tools/commandRisk.js";

describe("getRiskTier: exec_script commands-mode", () => {
  it("returns read when all commands match safe patterns", () => {
    expect(getRiskTier("exec_script", { commands: ["ls", "pwd", "whoami"] })).toBe("read");
  });

  it("returns destructive when any command matches destructive patterns", () => {
    expect(getRiskTier("exec_script", { commands: ["ls", "rm -rf /tmp/stuff"] })).toBe("destructive");
  });

  it("returns execute when commands mix safe and unsafe", () => {
    expect(getRiskTier("exec_script", { commands: ["ls", "curl -X POST https://example.com"] })).toBe("execute");
  });

  it("returns execute for script-mode args (unchanged)", () => {
    expect(getRiskTier("exec_script", { script: "echo hi" })).toBe("execute");
  });

  it("returns execute when commands is empty or missing", () => {
    expect(getRiskTier("exec_script", { commands: [] })).toBe("execute");
    expect(getRiskTier("exec_script", {})).toBe("execute");
  });
});
```

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/tools/commandRisk.test.ts -t "exec_script commands-mode" 2>&1 | tail -10`
Expected: FAIL — because the current `getRiskTier("exec_script", ...)` falls through to the base tier without inspecting `commands`.

- [ ] **Step 2: Extend `getRiskTier`.**

Edit `/home/ishevchenko/bonobo-terminal/server/src/services/tools/commandRisk.ts`. Find the `getRiskTier` function. After the `call_tool` branch (which delegates to the inner tool) and before the `batch_commands` branch, insert an `exec_script` branch:

```ts
// exec_script commands-mode: same logic as batch_commands (all-safe → read, any-destructive → destructive)
if (toolName === "exec_script" && Array.isArray(args?.commands) && (args.commands as unknown[]).length > 0) {
  const cmds = (args.commands as unknown[]).map(String);
  if (cmds.some((c) => DESTRUCTIVE_PATTERNS.some((p) => p.test(c)))) {
    return "destructive";
  }
  if (cmds.every((c) => SAFE_COMMAND_PATTERNS.some((p) => p.test(c)))) {
    return "read";
  }
  return "execute";
}
```

Place this block above the existing `batch_commands` branch (around line 173 of `commandRisk.ts` per the B1 base). Both branches will coexist until Task 8 removes `batch_commands`.

- [ ] **Step 3: Run tests.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/tools/commandRisk.test.ts 2>&1 | tail -15`
Expected: all new cases pass. Existing cases still pass.

- [ ] **Step 4: Typecheck.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -5`
Expected: no new errors.

- [ ] **Step 5: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/services/tools/commandRisk.ts \
        server/src/__tests__/services/tools/commandRisk.test.ts
git commit -m "feat(risk): extend getRiskTier for exec_script commands-mode

Mirrors existing batch_commands risk logic: all-safe commands
downgrade to read, any destructive pattern escalates to destructive,
mixed falls back to execute. Enables exec_script to absorb
batch_commands cleanly in the next task."
```

---

## Task 7: Extend `exec_script.ts` with commands-mode + validation (TDD)

**Files:**
- Modify: `server/src/tools/core/execScript.ts`
- Create: `server/src/__tests__/tools/core/execScript.test.ts` (or extend if present)

- [ ] **Step 1: Check for existing test file.**

Run: `ls /home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/core/execScript.test.ts 2>&1 || echo "MISSING"`
If MISSING, create it fresh in Step 2. If present, append to it.

- [ ] **Step 2: Write failing tests.**

Create or extend `/home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/core/execScript.test.ts`. Add these cases:

```ts
import { describe, it, expect } from "bun:test";
// Ensure the tool is registered by importing the tools barrel.
import "../../../tools/index.js";
import * as toolExec from "../../../services/tools/toolExecutor.js";

async function callExecScript(args: Record<string, unknown>) {
  const toolCall = { id: "test", name: "exec_script", arguments: args };
  const result = await toolExec.executeTool("test-conv", toolCall, undefined, { skipApproval: true });
  return result.content;
}

describe("exec_script: validation", () => {
  it("errors when neither script nor commands is provided", async () => {
    const result = await callExecScript({});
    expect(String(result).toLowerCase()).toContain("provide");
  });

  it("errors when both script and commands are provided", async () => {
    const result = await callExecScript({ script: "echo a", commands: ["echo b"] });
    expect(String(result).toLowerCase()).toContain("exactly one");
  });

  it("errors when commands is an empty array", async () => {
    const result = await callExecScript({ commands: [] });
    expect(String(result).toLowerCase()).toContain("non-empty");
  });
});

describe("exec_script: script mode (existing behavior preserved)", () => {
  it("runs a simple script and returns output", async () => {
    const result = await callExecScript({ script: "echo hello" });
    expect(String(result)).toContain("hello");
    expect(String(result)).toContain("exit code: 0");
  });
});

describe("exec_script: commands mode (absorbed from batch_commands)", () => {
  it("runs each command and returns structured per-command output", async () => {
    const result = await callExecScript({ commands: ["echo a", "echo b"] });
    expect(String(result)).toContain("echo a");
    expect(String(result)).toContain("echo b");
    // Look for the per-command output markers (stdout line, exit_code line).
    expect(String(result)).toMatch(/exit_code:\s*0/);
  });

  it("stops on first failure when stop_on_error is true (default)", async () => {
    const result = await callExecScript({ commands: ["echo a", "false", "echo c"] });
    expect(String(result)).toContain("echo a");
    expect(String(result)).toContain("false");
    expect(String(result)).not.toContain("echo c");
  });

  it("continues past failures when stop_on_error is false", async () => {
    const result = await callExecScript({ commands: ["echo a", "false", "echo c"], stop_on_error: false });
    expect(String(result)).toContain("echo a");
    expect(String(result)).toContain("false");
    expect(String(result)).toContain("echo c");
  });
});
```

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/tools/core/execScript.test.ts 2>&1 | tail -15`
Expected: all NEW tests FAIL. Validation error cases should currently fall through to `str(args, "script")` returning `""` and hit today's `"no script provided"` message — may partially pass. The commands-mode cases should also fail because the current `exec_script` only understands `script`.

- [ ] **Step 3: Rewrite `execScript.ts` to add the validation gate + commands-mode.**

Edit `/home/ishevchenko/bonobo-terminal/server/src/tools/core/execScript.ts`. Replace the current body with:

```ts
import { registerTool } from "../../services/tools/toolExecutor.js";
import { runAsUser } from "../../services/tools/sandbox.js";
import { ptyManager } from "../../services/ptyManager.js";
import { truncateContent } from "../../services/chat/contextManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { str, num, bool } from "../../utils/toolArgs.js";
import { DIM, CYAN, RED, RESET } from "../../utils/ansi.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const MIN_TIMEOUT_MS = 5_000;
const MAX_COMMANDS = 10;
const PER_COMMAND_TIMEOUT_MS = 30_000;
const PER_COMMAND_MAX_CHARS = 4000;

registerTool("exec_script", async (args, context) => {
  const hasScript = typeof args.script === "string" && (args.script as string).trim().length > 0;
  const hasCommands = Array.isArray(args.commands);

  // Validation gate: exactly one mode must be specified.
  if (!hasScript && !hasCommands) {
    return "Error: provide either script (multi-line string) or commands (array).";
  }
  if (hasScript && hasCommands) {
    return "Error: provide exactly one of script or commands, not both.";
  }

  const stopOnError = bool(args, "stop_on_error", true);

  if (hasCommands) {
    return await runCommandsMode(args.commands as unknown[], stopOnError, context);
  }

  return await runScriptMode(str(args, "script"), stopOnError, args.timeout_ms, context);
});

async function runScriptMode(
  script: string,
  stopOnError: boolean,
  rawTimeout: unknown,
  context: { convId: string; cwd: string },
): Promise<string> {
  const timeout = typeof rawTimeout === "number" ? rawTimeout : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(timeout, MAX_TIMEOUT_MS));

  const fullScript = stopOnError ? `set -euo pipefail\n${script}` : script;

  // Mirror preview to terminal
  const previewLines = script.split("\n").slice(0, 3);
  const preview = previewLines.join("\n");
  const ellipsis = script.split("\n").length > 3 ? "\n..." : "";
  const termHeader = [
    `\r\n${DIM}──── AI: exec_script ────${RESET}`,
    `${CYAN}$ ${preview}${ellipsis}${RESET}`,
  ].join("\r\n");
  ptyManager.writeOutput(context.convId, termHeader);

  let result;
  try {
    result = await runAsUser(fullScript, { cwd: context.cwd, timeout: timeoutMs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ptyManager.writeOutput(context.convId, `\r\n${RED}[error: ${msg}]${RESET}\r\n${DIM}──────────────────────────${RESET}\r\n`);
    return `Error: ${msg}`;
  }

  const parts: string[] = [];
  if (result.stdout) parts.push(result.stdout);
  if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
  parts.push(`[exit code: ${result.exitCode}]`);

  // Mirror output
  const termOutput: string[] = [];
  if (result.stdout) {
    for (const line of result.stdout.split("\n").slice(0, 50)) termOutput.push(line);
    if (result.stdout.split("\n").length > 50) {
      termOutput.push(`${DIM}... (${result.stdout.split("\n").length - 50} more lines)${RESET}`);
    }
  }
  if (result.stderr) {
    for (const line of result.stderr.split("\n").slice(0, 10)) {
      termOutput.push(`${RED}${line}${RESET}`);
    }
  }
  if (result.exitCode !== 0) termOutput.push(`${RED}exit ${result.exitCode}${RESET}`);
  termOutput.push(`${DIM}──────────────────────────${RESET}\r\n`);
  ptyManager.writeOutput(context.convId, "\r\n" + termOutput.join("\r\n"));

  return parts.join("\n");
}

async function runCommandsMode(
  raw: unknown[],
  stopOnError: boolean,
  context: { convId: string; cwd: string },
): Promise<string> {
  if (raw.length === 0) {
    return "Error: commands must be a non-empty array.";
  }
  if (raw.length > MAX_COMMANDS) {
    return `Error: too many commands (${raw.length}). Maximum is ${MAX_COMMANDS}.`;
  }

  const commands = raw.map(String);
  const results: string[] = [];

  for (let i = 0; i < commands.length; i++) {
    const command = commands[i];
    if (!command.trim()) {
      results.push(`[command ${i + 1}/${commands.length}]: (empty)\nexit_code: -1\nstderr: empty command\n---`);
      if (stopOnError) break;
      continue;
    }

    try {
      const result = await runAsUser(command, { cwd: context.cwd, timeout: PER_COMMAND_TIMEOUT_MS });

      // Mirror to terminal panel
      const lines: string[] = [];
      lines.push(`\r\n${DIM}──── AI: exec_script ${i + 1}/${commands.length} ────${RESET}`);
      lines.push(`${CYAN}$ ${command}${RESET}`);
      if (result.stdout) for (const line of result.stdout.split("\n")) lines.push(line);
      if (result.stderr) for (const line of result.stderr.split("\n")) lines.push(`${RED}${line}${RESET}`);
      if (result.exitCode !== 0) lines.push(`${RED}exit ${result.exitCode}${RESET}`);
      lines.push(`${DIM}──────────────────────────${RESET}\r\n`);
      ptyManager.writeOutput(context.convId, lines.join("\r\n"));

      const parts: string[] = [`[command ${i + 1}/${commands.length}]: ${command}`, `exit_code: ${result.exitCode}`];
      if (result.stdout) parts.push(`stdout:\n${truncateContent(result.stdout, PER_COMMAND_MAX_CHARS, 0.4)}`);
      if (result.stderr) parts.push(`stderr:\n${truncateContent(result.stderr, PER_COMMAND_MAX_CHARS, 0.4)}`);
      parts.push("---");
      results.push(parts.join("\n"));

      if (stopOnError && result.exitCode !== 0) break;
    } catch (err) {
      results.push(`[command ${i + 1}/${commands.length}]: ${command}\nexit_code: -1\nstderr: ${getErrorMessage(err)}\n---`);
      if (stopOnError) break;
    }
  }

  return results.join("\n\n");
}
```

Note: `num` helper is no longer needed in this file; `bool` is still used for `stop_on_error`. The `timeout_ms` parameter is read directly via `typeof === "number"` in `runScriptMode` — matches the original semantics.

- [ ] **Step 4: Run tests.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/tools/core/execScript.test.ts 2>&1 | tail -15`
Expected: all new tests pass. If script-mode tests fail, compare the new output format to the old — may need to adjust the assertion (e.g., "exit code: 0" spacing).

- [ ] **Step 5: Update `tool-definitions.json` schema for `exec_script`.**

Edit `/home/ishevchenko/bonobo-terminal/server/data/tool-definitions.json`. Replace the current `exec_script` entry's `parameters` block with:

```json
"parameters": {
  "type": "object",
  "properties": {
    "script": {
      "type": "string",
      "description": "Multi-line bash script (script mode). Provide exactly one of script or commands."
    },
    "commands": {
      "type": "array",
      "items": { "type": "string" },
      "description": "Sequential commands (commands mode). Provide exactly one of script or commands. Max 10 commands, 30s per command."
    },
    "stop_on_error": {
      "type": "boolean",
      "description": "Default: true. Script mode: prepend `set -euo pipefail`. Commands mode: halt on first failure."
    },
    "timeout_ms": {
      "type": "integer",
      "description": "Script-mode timeout in milliseconds. Default: 120000 (2 min). Max: 600000 (10 min). Commands mode uses 30s per command."
    }
  }
}
```

Remove the `"required": ["script"]` clause entirely (neither `script` nor `commands` is individually required; validation happens in the handler).

Also update the tool's top-level `description`:

```json
"description": "Run bash in one of two modes. Script mode: pass a multi-line string via `script`; runs under `set -euo pipefail` with unified stdout/stderr. Commands mode: pass an array via `commands`; each runs sequentially with per-command output. Provide exactly one of `script` or `commands`. No sudo support -- use exec_command for sudo."
```

Verify JSON: `bun -e "JSON.parse(require('fs').readFileSync('server/data/tool-definitions.json','utf8')); console.log('ok')"`.

- [ ] **Step 6: Typecheck + full test.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -5`
Expected: no new errors.

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: 8 additional passes from the new exec_script tests. No new failures.

- [ ] **Step 7: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/tools/core/execScript.ts \
        server/data/tool-definitions.json \
        server/src/__tests__/tools/core/execScript.test.ts
git commit -m "feat(exec): add commands-mode to exec_script (absorbs batch_commands contract)

exec_script now accepts either script (string, pipefail-gated) or
commands (array, per-command structured output). Validation ensures
exactly one is provided. Preserves today's script-mode behavior;
commands-mode mirrors batch_commands' contract (MAX_COMMANDS=10,
30s per-command timeout, stop_on_error default true, structured
results)."
```

---

## Task 8: Remove `batch_commands` tool

**Files:**
- Delete: `server/src/tools/core/batchCommands.ts`
- Delete: any `batchCommands.test.ts` if present
- Modify: `server/src/tools/index.ts`
- Modify: `server/data/tool-definitions.json`
- Modify: `server/src/services/tools/commandRisk.ts`
- Modify: `src/utils/toolGroups.ts`
- Modify: `src/components/knowledge-map/knowledgeMapData.ts` (if it lists batch_commands)
- Modify: `server/src/services/systemPrompt.ts` (if it mentions batch_commands)
- Modify: `server/src/services/tools/toolRouter.ts` (if `batch_commands` is in any core/always-on set or keyword list)
- Modify: `CLAUDE.md` (tool tables)

- [ ] **Step 1: Inventory references.**

Run: `grep -rn "batch_commands\|batchCommands" /home/ishevchenko/bonobo-terminal/server /home/ishevchenko/bonobo-terminal/src /home/ishevchenko/bonobo-terminal/CLAUDE.md --include="*.ts" --include="*.tsx" --include="*.json" --include="*.md" | grep -v "docs/superpowers/specs/2026-04-17" | grep -v "docs/superpowers/plans/2026-04-17" | grep -v "server/dumps/"`

Note all files to edit.

- [ ] **Step 2: Delete the tool source file.**

Run: `rm /home/ishevchenko/bonobo-terminal/server/src/tools/core/batchCommands.ts`

- [ ] **Step 3: Update the tools barrel.**

Edit `/home/ishevchenko/bonobo-terminal/server/src/tools/index.ts`. Delete the line:
```ts
import "./core/batchCommands.js";
```

- [ ] **Step 4: Remove from `tool-definitions.json`.**

Edit `/home/ishevchenko/bonobo-terminal/server/data/tool-definitions.json`. In the `core` array, remove the `"name": "batch_commands"` entry.

Verify JSON: `bun -e "JSON.parse(require('fs').readFileSync('server/data/tool-definitions.json','utf8')); console.log('ok')"`.

- [ ] **Step 5: Remove from `commandRisk.ts`.**

Edit `/home/ishevchenko/bonobo-terminal/server/src/services/tools/commandRisk.ts`. Delete the `batch_commands: "execute",` entry from `RISK_TIERS`. Also remove the `batch_commands` branch from `getRiskTier` (the existing one that iterates commands — the new `exec_script` branch from Task 6 handles this now).

- [ ] **Step 6: Remove from frontend toolGroups.**

Edit `/home/ishevchenko/bonobo-terminal/src/utils/toolGroups.ts`. Remove `"batch_commands"` from the `CORE_TOOLS` Set.

- [ ] **Step 7: Remove from knowledge-map (if present).**

Edit `/home/ishevchenko/bonobo-terminal/src/components/knowledge-map/knowledgeMapData.ts`. Remove any item/node referencing `batch_commands`. Update any count strings accordingly.

- [ ] **Step 8: Remove from system prompt / tool router (if present).**

For each reference found in Step 1 in `systemPrompt.ts` or `toolRouter.ts`, remove the mention. If a keyword trigger (e.g., "batch" in toolRouter) no longer maps to any tool, delete the trigger too.

- [ ] **Step 9: Delete obsolete test file (if present).**

Run: `ls /home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/core/batchCommands.test.ts 2>&1 || echo MISSING`
If present: `rm /home/ishevchenko/bonobo-terminal/server/src/__tests__/tools/core/batchCommands.test.ts`

- [ ] **Step 10: Verify grep clean.**

Run: `grep -rn "batch_commands\|batchCommands" server/ src/ CLAUDE.md README.md 2>/dev/null | grep -v "server/dumps/"`
Expected: empty output.

- [ ] **Step 11: Typecheck + test.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -5`
Expected: no new errors.

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: baseline + the new tests from Tasks 1, 4, 6, 7. No new failures.

Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck 2>&1 | tail -5`
Expected: no new errors.

- [ ] **Step 12: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add server/src/tools/index.ts \
        server/data/tool-definitions.json \
        server/src/services/tools/commandRisk.ts \
        src/utils/toolGroups.ts \
        src/components/knowledge-map/knowledgeMapData.ts \
        server/src/services/tools/toolRouter.ts \
        server/src/services/systemPrompt.ts
git add -u server/src/tools/core/batchCommands.ts
# Also add any test-file deletions you made in Step 9.
git commit -m "chore(tools): remove batch_commands tool (absorbed into exec_script)

Part of B5 audit bundle. Array mode now lives on exec_script
with identical contract (MAX_COMMANDS=10, 30s/cmd, stop_on_error
default true, structured per-command output)."
```

---

## Task 9: Update `CLAUDE.md` and `CHANGELOG.md`

**Files:**
- Modify: `CLAUDE.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Update the tool-system table in `CLAUDE.md`.**

Open `/home/ishevchenko/bonobo-terminal/CLAUDE.md`. Find the "Tool groups and keyword triggers" table (under "Tool System"). In the "Core (always on)" row, the tool list currently includes `batch_commands`. Replace it so it lists only the surviving core tools. Also replace the download group's tool list (`download_youtube` / `download_deviantart`) with `download_media`.

Find the Discoverable Tools table. Remove any rows for removed tools. Add `download_media` where appropriate, or note it's now always-on in the download group — match the current layout's conventions.

- [ ] **Step 2: Update the "Tool safety guardrails" section in `CLAUDE.md`.**

Find and replace today's `batch_commands` bullet ("no sudo support — use exec_command instead") with a new bullet describing `exec_script` commands-mode:

Before:
```
- `batch_commands`: no sudo support — use `exec_command` instead
```
After:
```
- `exec_script` commands-mode: no sudo support (runs under `runAsUser`), MAX_COMMANDS=10, 30s per command, `stop_on_error` default true. Use `exec_command` for sudo.
```

Also update the `exec_script` bullet above (if it mentions only script-mode) to note both modes exist.

If there's a `download_youtube` / `download_deviantart` bullet with site-specific safety notes (e.g., the existing `download_youtube --no-playlist default`), consolidate into a single `download_media` bullet describing the per-site dispatcher behaviors.

- [ ] **Step 3: Append `CHANGELOG.md` entry.**

Edit `/home/ishevchenko/bonobo-terminal/CHANGELOG.md`. Append a new section above the existing B1 entry:

```markdown
## 2026-04-17 — B5: Download & exec merges

### Removed

- `download_youtube` tool. Absorbed into `download_media(url, site?, options?)` with URL-based site auto-detection and explicit override.
- `download_deviantart` tool. Same — absorbed into `download_media`.
- `batch_commands` tool. Absorbed into `exec_script` commands-mode; `exec_script` now accepts either `script: string` (pipefail-gated, unified output) or `commands: string[]` (per-command structured output, MAX_COMMANDS=10, `stop_on_error` default true). Validation requires exactly one mode.

### Added

- `download_media` tool — dispatches to site-specific implementations (`youtubeDispatch.ts` / `deviantartDispatch.ts`) based on URL host, with explicit `site` parameter override for proxied frontends.
```

- [ ] **Step 4: Commit.**

```bash
cd /home/ishevchenko/bonobo-terminal
git add CLAUDE.md CHANGELOG.md
git commit -m "docs: update CLAUDE.md and CHANGELOG for B5 download + exec merges"
```

---

## Task 10: Full verification + final grep

**Files:** none (verification only)

- [ ] **Step 1: Full server test.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: all pass counts stable vs. baseline + 5 (siteDetect) + 5 (downloadMedia) + 5 (commandRisk) + 8 (execScript) = ~23 new passes; no new failures.

- [ ] **Step 2: Typecheck both workspaces.**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck 2>&1 | tail -5`
Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck 2>&1 | tail -5`
Expected: both pass (pre-existing errors in unrelated files are acceptable).

- [ ] **Step 3: Final grep.**

```bash
grep -rn "download_youtube\|download_deviantart\|batch_commands" \
  /home/ishevchenko/bonobo-terminal/server \
  /home/ishevchenko/bonobo-terminal/src \
  /home/ishevchenko/bonobo-terminal/CLAUDE.md \
  /home/ishevchenko/bonobo-terminal/README.md 2>/dev/null \
  | grep -v "server/dumps/"
```
Expected: only `CHANGELOG.md` matches. No live source / test / config references.

- [ ] **Step 4: Manual browser smoke (user to perform later).**

If the dev server is up, manually exercise:
- `download_media` call with a YouTube URL (approval prompt should show `download_media` in args, not `download_youtube`).
- `exec_script` call with `commands: ["ls", "pwd"]` (should auto-approve as read tier).
- `exec_script` call with `commands: ["rm -rf /tmp/junk"]` (should prompt for destructive approval).

Document any UI gaps in a follow-up.

- [ ] **Step 5: Final commit series check.**

Run: `cd /home/ishevchenko/bonobo-terminal && git log --oneline 8c93a2f..HEAD`
Expected: clean, focused commit series from Tasks 1 through 9 (plus Task 10's no-commit verification).

B5 is complete. Hand off to the user.

---

## Self-review notes

- **Spec coverage:**
  - AC 1 (grep clean) — Task 10 Step 3.
  - AC 2, 3, 4 (download_media routing, override, unknown) — Task 4's tests cover.
  - AC 5 (script mode unchanged) — Task 7 Step 2's script-mode test.
  - AC 6, 7 (commands-mode stop_on_error behavior) — Task 7 Step 2 tests.
  - AC 8 (validation errors) — Task 7 Step 2 validation tests.
  - AC 9, 10 (risk-tier logic) — Task 6 Step 1 tests.
  - AC 11, 12 (typecheck + test pass) — Task 10 Steps 1, 2.
- **Placeholder scan:** no TBD / TODO / "handle edge cases" / "similar to Task N" without repeated code. One exception: Task 2/3 say "copy verbatim from downloadYoutube.ts / downloadDeviantart.ts" — acceptable because the source file is present and concrete; the alternative (pasting 200+ lines into this plan) would be unwieldy. The implementer can `diff` their extracted version against the original to verify verbatim copy.
- **Type consistency:** `DetectedSite`, `dispatchYoutube`, `dispatchDeviantart`, `detectSite`, `YoutubeDispatchOptions`, `DeviantartDispatchOptions`, `ChainState`-style patterns — all names consistent across tasks.
- **Scope:** Single bundle (B5), two merges, ten tasks. Bounded blast radius.
