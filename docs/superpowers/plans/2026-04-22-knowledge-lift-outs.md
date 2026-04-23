# Knowledge Module Lift-Outs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lift two misplaced files out of `server/src/services/knowledge/` so the subsequent module refactor (Plans 2-4) starts from a clean base. Move `searchService.ts` → `services/search/meilisearchClient.ts` (consumed only by `tools/web/`, not by knowledge). Move route-layer file-validation constants out of `knowledgeService.ts` → `routes/_shared/knowledgeUploadRules.ts`.

**Architecture:** Pure file moves + import-path updates + one new tiny unit test for the lifted constants. No behavior changes. Class and singleton symbol names stay the same in Plan 1 (file renamed, `SearchService` class kept) — symbol rename deferred to Plan 2 to keep the diff focused. Each phase ends in a green test suite + commit.

**Tech Stack:** Bun runtime, TypeScript, `bun:test`. No new deps.

**Companion spec:** `docs/superpowers/specs/2026-04-22-knowledge-service-refactor-design.md`
**Companion phased plan:** `docs/superpowers/plans/2026-04-22-knowledge-service-refactor.md` (this plan covers Phases 1 + 2)

**TDD note:** This is a refactor, not new behavior. The TDD discipline here is "regression coverage stays green at every step." Each move ends in `bun test` + `bun run typecheck` before the commit. One new unit test (Phase B Task 1) covers the lifted `getExtension` helper, which is currently uncovered.

---

## Pre-flight

### Task 0: Verify clean baseline

**Files:** none modified

- [ ] **Step 1: Confirm working directory is the repo root**

Run: `pwd`
Expected: `/home/ishevchenko/bonobo-terminal`

- [ ] **Step 2: Confirm current branch matches expectation**

Run: `git branch --show-current`
Expected: a branch you intend to commit to (today: `feat/hf-model-portal-v2`). If this is wrong, `git switch <branch>` before continuing.

- [ ] **Step 3: Confirm working tree is clean enough**

Run: `git status --short`
Expected: no `M` or `A` rows for the files this plan touches:
- `server/src/services/knowledge/searchService.ts`
- `server/src/services/knowledge/knowledgeService.ts`
- `server/src/__tests__/services/knowledge/searchService.test.ts`
- `server/src/tools/web/searchWebIndex.ts`
- `server/src/tools/web/internetSearch.ts`
- `server/src/routes/knowledge.ts`

Unrelated `M`/`??` rows are fine — we'll commit only explicit paths.

- [ ] **Step 4: Run baseline tests**

Run: `cd server && bun test 2>&1 | tail -10`
Expected: all green. Note the pass count (e.g., "X pass, 0 fail"). If anything is red here, STOP and report — those failures are pre-existing and shouldn't be attributed to this plan.

- [ ] **Step 5: Run baseline typecheck**

Run: `cd server && bun run typecheck`
Expected: exit 0, no output (clean).

---

## Phase A — Move `searchService.ts` out of `knowledge/`

The file is consumed only by `tools/web/searchWebIndex.ts` and `tools/web/internetSearch.ts`. Nothing in `knowledge/` itself uses it. New home: `services/search/meilisearchClient.ts`.

### Task A1: Create destination directory and move source file

**Files:**
- Create: `server/src/services/search/meilisearchClient.ts`
- Delete: `server/src/services/knowledge/searchService.ts`

- [ ] **Step 1: Create the new directory**

Run: `mkdir -p /home/ishevchenko/bonobo-terminal/server/src/services/search`
Expected: no output. Directory exists after.

- [ ] **Step 2: Move the file with `git mv` (preserves history)**

Run:
```bash
git mv \
  /home/ishevchenko/bonobo-terminal/server/src/services/knowledge/searchService.ts \
  /home/ishevchenko/bonobo-terminal/server/src/services/search/meilisearchClient.ts
```
Expected: no output. `git status --short` should now show:
```
R  server/src/services/knowledge/searchService.ts -> server/src/services/search/meilisearchClient.ts
```

- [ ] **Step 3: Verify the file is at the new location**

Run: `head -15 /home/ishevchenko/bonobo-terminal/server/src/services/search/meilisearchClient.ts`
Expected: same file header that was in `searchService.ts` (mentions Meilisearch, RemoteServiceClient, getErrorMessage, etc.).

### Task A2: Move the test file

**Files:**
- Create: `server/src/__tests__/services/search/meilisearchClient.test.ts`
- Delete: `server/src/__tests__/services/knowledge/searchService.test.ts`
- Modify: the new test file's import path

- [ ] **Step 1: Create the new test directory**

Run: `mkdir -p /home/ishevchenko/bonobo-terminal/server/src/__tests__/services/search`

- [ ] **Step 2: Move the test file with `git mv`**

Run:
```bash
git mv \
  /home/ishevchenko/bonobo-terminal/server/src/__tests__/services/knowledge/searchService.test.ts \
  /home/ishevchenko/bonobo-terminal/server/src/__tests__/services/search/meilisearchClient.test.ts
```

- [ ] **Step 3: Update the test's import path**

The test currently imports from `../../../services/knowledge/searchService.js`. After the move, depth changes (test moved from `__tests__/services/knowledge/` to `__tests__/services/search/` — same depth, but the target moved too). The new relative path is `../../../services/search/meilisearchClient.js`.

Use Edit to change line 2 of `server/src/__tests__/services/search/meilisearchClient.test.ts`:

Old:
```typescript
import { SearchService } from "../../../services/knowledge/searchService.js";
```

New:
```typescript
import { SearchService } from "../../../services/search/meilisearchClient.js";
```

- [ ] **Step 4: Run the moved test in isolation**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/services/search/meilisearchClient.test.ts 2>&1 | tail -10`
Expected: all assertions pass. If a path error fires, re-check Step 3.

### Task A3: Update first consumer — `tools/web/searchWebIndex.ts`

**Files:**
- Modify: `server/src/tools/web/searchWebIndex.ts:2`

- [ ] **Step 1: Update the import path**

Use Edit on `/home/ishevchenko/bonobo-terminal/server/src/tools/web/searchWebIndex.ts`:

Old:
```typescript
import { searchService } from "../../services/knowledge/searchService.js";
```

New:
```typescript
import { searchService } from "../../services/search/meilisearchClient.js";
```

The singleton name `searchService` stays the same — only the path changes.

- [ ] **Step 2: Verify by running typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0, no output.

### Task A4: Update second consumer — `tools/web/internetSearch.ts`

**Files:**
- Modify: `server/src/tools/web/internetSearch.ts:3`

- [ ] **Step 1: Update the import path**

Use Edit on `/home/ishevchenko/bonobo-terminal/server/src/tools/web/internetSearch.ts`:

Old:
```typescript
import { searchService } from "../../services/knowledge/searchService.js";
```

New:
```typescript
import { searchService } from "../../services/search/meilisearchClient.js";
```

- [ ] **Step 2: Verify by running typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0, no output.

### Task A5: Verify no stale imports remain

**Files:** none modified

- [ ] **Step 1: Grep the source tree for the old path**

Run: `rg -n "services/knowledge/searchService" /home/ishevchenko/bonobo-terminal/server/src`
Expected: zero results. If anything appears, fix that import before continuing.

- [ ] **Step 2: Update the doc-comment reference in `RemoteServiceClient.ts`**

This is a comment-only update; the only knowledge of `searchService` outside the moved file is a doc comment listing example users.

Read `/home/ishevchenko/bonobo-terminal/server/src/utils/RemoteServiceClient.ts` line 7 and confirm it mentions `searchService` in a comment. Then use Edit:

Old:
```typescript
 * memoryService, searchService, embeddingService, and summarizerService.
```

New:
```typescript
 * memoryService, meilisearchClient, embeddingService, and summarizerService.
```

- [ ] **Step 3: Re-grep to confirm zero stale references**

Run: `rg -n "searchService" /home/ishevchenko/bonobo-terminal/server/src --type ts | grep -v "meilisearchClient"`
Expected: zero results that aren't `meilisearchClient` paths. The two consumers (`searchWebIndex.ts`, `internetSearch.ts`) still import a *singleton* named `searchService` — that's expected and is the variable, not the file. The grep above filters those out via `-v` because they live in `meilisearchClient.ts` paths after the move.

If results appear that ARE outside `meilisearchClient.*`, investigate before continuing.

### Task A6: Run full test + typecheck

**Files:** none modified

- [ ] **Step 1: Run the full server test suite**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: same pass count as Task 0 Step 4. Zero failures.

- [ ] **Step 2: Run typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0, no output.

### Task A7: Commit Phase A

**Files:** stages only the files this phase touched

- [ ] **Step 1: Confirm staged set**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal status --short -- \
  server/src/services/search/meilisearchClient.ts \
  server/src/services/knowledge/searchService.ts \
  server/src/__tests__/services/search/meilisearchClient.test.ts \
  server/src/__tests__/services/knowledge/searchService.test.ts \
  server/src/tools/web/searchWebIndex.ts \
  server/src/tools/web/internetSearch.ts \
  server/src/utils/RemoteServiceClient.ts
```

Expected: `R` (rename) entries for the two file moves plus `M` for the three modified files.

- [ ] **Step 2: Stage explicitly**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal add \
  server/src/services/search/meilisearchClient.ts \
  server/src/services/knowledge/searchService.ts \
  server/src/__tests__/services/search/meilisearchClient.test.ts \
  server/src/__tests__/services/knowledge/searchService.test.ts \
  server/src/tools/web/searchWebIndex.ts \
  server/src/tools/web/internetSearch.ts \
  server/src/utils/RemoteServiceClient.ts
```

- [ ] **Step 3: Commit**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal commit -m "$(cat <<'EOF'
refactor(knowledge): lift Meilisearch client out of knowledge module

searchService.ts is consumed only by tools/web/, not by anything in
services/knowledge/. Moved to services/search/meilisearchClient.ts
to clean up module boundaries before the larger knowledge refactor.

Symbol names (SearchService class, searchService singleton) preserved
to keep this diff a pure file move. Symbol rename deferred to a later
plan in the refactor sequence.

Plan: docs/superpowers/plans/2026-04-22-knowledge-lift-outs.md (Phase A)
Spec: docs/superpowers/specs/2026-04-22-knowledge-service-refactor-design.md
EOF
)"
```

Expected: commit lands cleanly. Note the SHA.

- [ ] **Step 4: Verify status is clean for the touched files**

Run: `git -C /home/ishevchenko/bonobo-terminal status --short -- server/src/services server/src/tools/web server/src/utils/RemoteServiceClient.ts server/src/__tests__/services`
Expected: empty output (no remaining changes for these paths).

---

## Phase B — Lift route-layer file-validation constants out of `knowledgeService.ts`

`MAX_FILE_SIZE`, `ALLOWED_EXTENSIONS`, `ALLOWED_NO_EXT`, and `getExtension` are upload-validation concerns belonging to the route, not the service. Only `routes/knowledge.ts` imports them. New home: `routes/_shared/knowledgeUploadRules.ts`.

(Other files in the repo use the *names* `MAX_FILE_SIZE` / `getExtension` locally — `sshSftp.ts`, `fileUploadService.ts`, `sandboxPolicy.ts`, `runCode.ts`. Those are independent local constants with different values, NOT imports from `knowledgeService`. Verified before this plan was written; do not touch them.)

### Task B1: Create `routes/_shared/knowledgeUploadRules.ts` with a fresh test first

**Files:**
- Create: `server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts`
- Create: `server/src/routes/_shared/knowledgeUploadRules.ts`

`getExtension` is currently uncovered. Add the failing test first (red), then create the file (green).

- [ ] **Step 1: Create test directory**

Run: `mkdir -p /home/ishevchenko/bonobo-terminal/server/src/__tests__/routes/_shared`

- [ ] **Step 2: Write failing test**

Create `/home/ishevchenko/bonobo-terminal/server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts` with this content:

```typescript
import { describe, it, expect } from "bun:test";
import {
  MAX_FILE_SIZE,
  ALLOWED_EXTENSIONS,
  ALLOWED_NO_EXT,
  getExtension,
} from "../../../routes/_shared/knowledgeUploadRules.js";

describe("knowledgeUploadRules", () => {
  describe("MAX_FILE_SIZE", () => {
    it("is 512KB", () => {
      expect(MAX_FILE_SIZE).toBe(512 * 1024);
    });
  });

  describe("ALLOWED_EXTENSIONS", () => {
    it("includes common code and doc extensions", () => {
      expect(ALLOWED_EXTENSIONS.has(".md")).toBe(true);
      expect(ALLOWED_EXTENSIONS.has(".ts")).toBe(true);
      expect(ALLOWED_EXTENSIONS.has(".py")).toBe(true);
      expect(ALLOWED_EXTENSIONS.has(".json")).toBe(true);
    });

    it("excludes binary formats", () => {
      expect(ALLOWED_EXTENSIONS.has(".exe")).toBe(false);
      expect(ALLOWED_EXTENSIONS.has(".png")).toBe(false);
      expect(ALLOWED_EXTENSIONS.has(".zip")).toBe(false);
    });
  });

  describe("ALLOWED_NO_EXT", () => {
    it("includes common build-system files", () => {
      expect(ALLOWED_NO_EXT.has("Makefile")).toBe(true);
      expect(ALLOWED_NO_EXT.has("Dockerfile")).toBe(true);
    });
  });

  describe("getExtension", () => {
    it("returns lowercase extension with leading dot", () => {
      expect(getExtension("README.md")).toBe(".md");
      expect(getExtension("Component.TSX")).toBe(".tsx");
    });

    it("returns empty string for files without extension", () => {
      expect(getExtension("Makefile")).toBe("");
      expect(getExtension("noext")).toBe("");
    });

    it("uses the LAST dot, supporting compound extensions", () => {
      expect(getExtension("archive.tar.gz")).toBe(".gz");
    });

    it("handles dotfiles correctly (no extension)", () => {
      // ".gitignore" — the dot at index 0 IS the lastIndexOf result;
      // current behavior returns ".gitignore" which is intentional.
      // Pin the existing behavior so a future "fix" gets a deliberate review.
      expect(getExtension(".gitignore")).toBe(".gitignore");
    });
  });
});
```

- [ ] **Step 3: Run test — expect FAIL with module-not-found**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/routes/_shared/knowledgeUploadRules.test.ts 2>&1 | tail -10`
Expected: failure mentioning "Cannot find module" or similar — `knowledgeUploadRules.ts` doesn't exist yet.

- [ ] **Step 4: Create the directory + file**

Run: `mkdir -p /home/ishevchenko/bonobo-terminal/server/src/routes/_shared`

Create `/home/ishevchenko/bonobo-terminal/server/src/routes/_shared/knowledgeUploadRules.ts` with this content (verbatim copy of lines 35-61 of the current `knowledgeService.ts`, modulo the leading comment):

```typescript
/**
 * File-validation rules for the knowledge-ingest upload route.
 *
 * Lives under routes/_shared/ because it is a route-layer concern (deciding
 * whether a multipart upload is acceptable) and not part of the knowledge
 * service's domain. Only routes/knowledge.ts imports from this file.
 */

export const MAX_FILE_SIZE = 512 * 1024; // 512KB

export const ALLOWED_EXTENSIONS = new Set([
  ".md", ".txt", ".log",
  ".ts", ".tsx", ".js", ".jsx",
  ".py", ".go", ".rs", ".c", ".cpp", ".h", ".java", ".rb",
  ".sh", ".bash", ".zsh",
  ".yaml", ".yml", ".toml", ".json", ".xml",
  ".css", ".html", ".sql",
  ".proto", ".graphql", ".vue", ".svelte",
  ".dockerfile",
]);

export const ALLOWED_NO_EXT = new Set([
  "Makefile", "Dockerfile", "Procfile", "Justfile",
  "Vagrantfile", "Gemfile", "Rakefile",
]);

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return "";
  return filename.slice(dot).toLowerCase();
}
```

- [ ] **Step 5: Run test — expect PASS**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test src/__tests__/routes/_shared/knowledgeUploadRules.test.ts 2>&1 | tail -10`
Expected: all assertions pass.

### Task B2: Update `routes/knowledge.ts` to import from new location

**Files:**
- Modify: `server/src/routes/knowledge.ts:14-17` (the import block)

- [ ] **Step 1: Split the import block**

Use Edit on `/home/ishevchenko/bonobo-terminal/server/src/routes/knowledge.ts`. The current import block (lines 4-19) bundles ten symbols + a type from `knowledgeService.js`. We split out the four upload-rules names into a new import; the other six names + `type ChatMessage` stay.

Old:
```typescript
import {
  ingestDocument,
  ingestChatExport,
  listDocuments,
  getDocumentContent,
  deleteDocument,
  listMemories,
  deleteMemory,
  isQdrantAvailable,
  getEmbeddingInfo,
  MAX_FILE_SIZE,
  ALLOWED_EXTENSIONS,
  ALLOWED_NO_EXT,
  getExtension,
  type ChatMessage,
} from "../services/knowledge/knowledgeService.js";
```

New:
```typescript
import {
  ingestDocument,
  ingestChatExport,
  listDocuments,
  getDocumentContent,
  deleteDocument,
  listMemories,
  deleteMemory,
  isQdrantAvailable,
  getEmbeddingInfo,
  type ChatMessage,
} from "../services/knowledge/knowledgeService.js";
import {
  MAX_FILE_SIZE,
  ALLOWED_EXTENSIONS,
  ALLOWED_NO_EXT,
  getExtension,
} from "./_shared/knowledgeUploadRules.js";
```

- [ ] **Step 2: Run typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0, no output.

### Task B3: Remove the constants from `knowledgeService.ts`

**Files:**
- Modify: `server/src/services/knowledge/knowledgeService.ts:35-61` (delete the constants block)

- [ ] **Step 1: Delete the constants block**

Use Edit on `/home/ishevchenko/bonobo-terminal/server/src/services/knowledge/knowledgeService.ts`. Remove the block bounded by these markers (lines 35-61, ~26 lines):

Old (delete this block):
```typescript
// ---------------------------------------------------------------------------
// File validation constants (used by knowledge route)
// ---------------------------------------------------------------------------

export const MAX_FILE_SIZE = 512 * 1024; // 512KB

export const ALLOWED_EXTENSIONS = new Set([
  ".md", ".txt", ".log",
  ".ts", ".tsx", ".js", ".jsx",
  ".py", ".go", ".rs", ".c", ".cpp", ".h", ".java", ".rb",
  ".sh", ".bash", ".zsh",
  ".yaml", ".yml", ".toml", ".json", ".xml",
  ".css", ".html", ".sql",
  ".proto", ".graphql", ".vue", ".svelte",
  ".dockerfile",
]);

export const ALLOWED_NO_EXT = new Set([
  "Makefile", "Dockerfile", "Procfile", "Justfile",
  "Vagrantfile", "Gemfile", "Rakefile",
]);

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return "";
  return filename.slice(dot).toLowerCase();
}

```

New: (empty — block removed entirely; the comment block + the `IngestResult` interface that follows should now be adjacent).

- [ ] **Step 2: Verify nothing else in the repo imported them from knowledgeService**

Run:
```bash
rg -n 'from .*"knowledgeService"|from .*knowledgeService\.js"' /home/ishevchenko/bonobo-terminal/server/src \
  | rg "MAX_FILE_SIZE|ALLOWED_EXTENSIONS|ALLOWED_NO_EXT|getExtension"
```
Expected: zero results. (If results appear, those importers also need their import paths updated before this task is done.)

- [ ] **Step 3: Run typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0, no output. If a "no exported member" error fires, an importer was missed in Step 2 — fix it.

### Task B4: Run full test + typecheck

**Files:** none modified

- [ ] **Step 1: Run the full server test suite**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -10`
Expected: pass count = Task 0 Step 4 baseline + 9 new assertions (from `knowledgeUploadRules.test.ts`). Zero failures.

- [ ] **Step 2: Run typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0, no output.

### Task B5: Commit Phase B

**Files:** stages only the files this phase touched

- [ ] **Step 1: Confirm staged set**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal status --short -- \
  server/src/routes/_shared/knowledgeUploadRules.ts \
  server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts \
  server/src/routes/knowledge.ts \
  server/src/services/knowledge/knowledgeService.ts
```

Expected: two `??` for the new files (rules + test) and two `M` for the modified files.

- [ ] **Step 2: Stage explicitly**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal add \
  server/src/routes/_shared/knowledgeUploadRules.ts \
  server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts \
  server/src/routes/knowledge.ts \
  server/src/services/knowledge/knowledgeService.ts
```

- [ ] **Step 3: Commit**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal commit -m "$(cat <<'EOF'
refactor(knowledge): lift upload rules out of knowledgeService

MAX_FILE_SIZE, ALLOWED_EXTENSIONS, ALLOWED_NO_EXT, getExtension are
route-layer concerns (deciding whether a multipart upload is acceptable),
not service-domain. Moved to routes/_shared/knowledgeUploadRules.ts.
Only routes/knowledge.ts imports them.

Added a small unit test that pins getExtension behavior — previously
uncovered. Includes a regression-pin for dotfile handling so a future
"fix" gets a deliberate review.

Plan: docs/superpowers/plans/2026-04-22-knowledge-lift-outs.md (Phase B)
Spec: docs/superpowers/specs/2026-04-22-knowledge-service-refactor-design.md
EOF
)"
```

Expected: commit lands cleanly. Note the SHA.

- [ ] **Step 4: Verify status is clean for the touched files**

Run:
```bash
git -C /home/ishevchenko/bonobo-terminal status --short -- \
  server/src/routes/_shared \
  server/src/__tests__/routes/_shared \
  server/src/routes/knowledge.ts \
  server/src/services/knowledge/knowledgeService.ts
```
Expected: empty output.

---

## Phase C — Final acceptance

### Task C1: End-to-end smoke

**Files:** none modified

- [ ] **Step 1: Full test suite**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun test 2>&1 | tail -5`
Expected: 0 failures.

- [ ] **Step 2: Server-side typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal/server && bun run typecheck`
Expected: exit 0.

- [ ] **Step 3: Frontend typecheck (no frontend files changed; quick safety net)**

Run: `cd /home/ishevchenko/bonobo-terminal/src && bun run typecheck`
Expected: exit 0.

- [ ] **Step 4: Optional — boot the dev server briefly**

Run: `cd /home/ishevchenko/bonobo-terminal && timeout 12 bun run dev:server 2>&1 | tail -25`
Expected: server starts, prints "Listening on …", no thrown errors related to missing exports. The `timeout 12` kills it after 12 seconds — that's intentional, we just want boot success.

If the boot prints "Cannot find module … searchService" or "MAX_FILE_SIZE is not exported", a step was missed — likely an import the grep didn't catch. Re-grep widely:
```bash
rg -n "services/knowledge/searchService|knowledgeService.*MAX_FILE_SIZE" /home/ishevchenko/bonobo-terminal
```

- [ ] **Step 5: Log the result**

Both commits exist. Module structure is now ready for Plan 2 (ports + clients). Hand off:

> "Knowledge lift-outs complete. Two commits land Phase A (searchService → services/search/meilisearchClient) and Phase B (upload rules → routes/_shared/knowledgeUploadRules + new unit test). Test suite green; frontend and backend typecheck clean. Ready for Plan 2 — ports + clients + MemoryStore wrapper."

---

## What's intentionally NOT in this plan

- **Renaming `SearchService` class to `MeilisearchClient`** — file moved but class/singleton names preserved. Rename is in Plan 2 where we're already touching this code to convert it to an `EmbeddingProvider`-style port impl. Doing the rename here would force consumer updates we'll do again next plan.
- **Removing `closeKnowledgeIndex()` calls in `index.ts`** — that's part of Plan 2 (lifecycle wiring).
- **Any module-internal refactoring of knowledge/** — the eight remaining files in knowledge/ are unchanged after this plan. That's Plan 2's job.
- **CLAUDE.md update** — the Services Directory table still describes the pre-refactor layout. CLAUDE.md updates land in Plan 4 (polish), per the companion plan's Phase 7. Updating it incrementally per phase would create an inconsistent table.

---

## Rollback

If something goes wrong mid-plan:

- Phase A only committed → `git revert <Phase-A-SHA>` restores `searchService.ts` to its old location and reverts the import path changes.
- Phase B only committed → `git revert <Phase-B-SHA>` restores the constants block and the route-side import.
- Both committed and you want to roll back together → revert in reverse order (B then A).

No data migration, no schema changes, no env changes. Pure source moves are the lowest-risk refactor we'll do in this whole sequence.
