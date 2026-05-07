# Knowledge Module Lift-Outs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lift two misplaced files out of `server/src/services/knowledge/` so the subsequent module refactor (Plans 2-4) starts from a clean base. Move `searchService.ts` → `services/search/meilisearchClient.ts` (consumed only by `tools/web/`, not by knowledge). Move route-layer file-validation constants out of `knowledgeService.ts` → `routes/_shared/knowledgeUploadRules.ts`.

**Architecture:** Pure file moves + import-path updates + one new tiny unit test for the lifted constants. No behavior changes. Class and singleton symbol names stay the same in Plan 1 (file renamed, `SearchService` class kept) — symbol rename deferred to Plan 2 to keep the diff focused. Each phase ends in a green test suite + commit.

**Tech Stack:** Bun runtime, TypeScript, `bun:test`. No new deps.

**Companion spec:** `docs/superpowers/specs/2026-04-22-knowledge-service-refactor-design.md`
**Companion phased plan:** `docs/superpowers/plans/2026-04-22-knowledge-service-refactor.md` (this plan covers Phases 1 + 2)

**Execution context:** This plan executes in an isolated git worktree at `~/bonobo-terminal-knowledge-lift-outs/` on branch `refactor/knowledge-lift-outs` (off `main`). All paths in the plan are **repo-relative** — every `Read`/`Edit`/`Write` uses `server/src/…` etc., and every `Bash` command either uses repo-relative paths or starts with `cd ~/bonobo-terminal-knowledge-lift-outs &&`. CWD = worktree root unless explicitly stated.

**TDD note:** This is a refactor, not new behavior. The TDD discipline here is "regression coverage stays green at every step." Each move ends in `bun test` + `bun run typecheck` before the commit. One new unit test (Phase B Task 1) covers the lifted `getExtension` helper, which is currently uncovered.

---

## Pre-flight

### Task 0: Verify clean baseline

**Files:** none modified

- [ ] **Step 1: Confirm working directory is the worktree root**

Run: `pwd`
Expected: `/home/ishevchenko/bonobo-terminal-knowledge-lift-outs`. If this prints anything else, `cd ~/bonobo-terminal-knowledge-lift-outs` before continuing — every later step assumes this CWD.

- [ ] **Step 2: Confirm we are on the worktree branch**

Run: `git branch --show-current`
Expected: `refactor/knowledge-lift-outs` (the branch the worktree was created on). If this prints anything else, the worktree is in an inconsistent state — STOP and re-run the worktree-setup step before continuing.

- [ ] **Step 3: Confirm working tree is clean enough**

Run: `git status --short`
Expected: empty (no rows). The worktree was created off `main` with one cherry-picked commit (this plan file); no unstaged or untracked files should exist except the running test artefacts. If there ARE rows for files this plan touches, STOP — investigate before proceeding:
- `server/src/services/knowledge/searchService.ts`
- `server/src/services/knowledge/knowledgeService.ts`
- `server/src/__tests__/services/knowledge/searchService.test.ts`
- `server/src/tools/web/searchWebIndex.ts`
- `server/src/tools/web/internetSearch.ts`
- `server/src/routes/knowledge.ts`

- [ ] **Step 4: Capture baseline failure list**

This codebase has ~117 chronic test failures (mostly infrastructure-dependent — Meilisearch / Qdrant / Ollama unreachable). The plan can't assert "0 fail"; instead we capture the current failure set and check that we don't add to it.

Run:
```bash
cd server && bun test 2>&1 | grep -E "^\(fail\)" | sort > /tmp/baseline-failures.txt
wc -l /tmp/baseline-failures.txt
```
Expected: roughly 100-130 failing test names captured (current snapshot: ~117). The exact number is informational, not gating. If `wc -l` reports 0, the test runner failed to start at all — STOP and investigate before continuing.

- [ ] **Step 4b: Sanity-check that none of the targets we plan to refactor are already broken**

Run:
```bash
grep -E "knowledge/searchService|knowledge/knowledgeService|tools/web/searchWebIndex|tools/web/internetSearch|routes/knowledge|routes/_shared/knowledge" /tmp/baseline-failures.txt
```
Expected: empty output. If any line matches, the targets we plan to touch are already in the failing set — STOP and investigate before any code moves (we'd be unable to tell our regression from the pre-existing fault).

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

Run: `mkdir -p server/src/services/search`
Expected: no output. Directory exists after.

- [ ] **Step 2: Move the file with `git mv` (preserves history)**

Run:
```bash
git mv \
  server/src/services/knowledge/searchService.ts \
  server/src/services/search/meilisearchClient.ts
```
Expected: no output. `git status --short` should now show:
```
R  server/src/services/knowledge/searchService.ts -> server/src/services/search/meilisearchClient.ts
```

- [ ] **Step 3: Verify the file is at the new location**

Run: `head -15 server/src/services/search/meilisearchClient.ts`
Expected: same file header that was in `searchService.ts` (mentions Meilisearch, RemoteServiceClient, getErrorMessage, etc.).

### Task A2: Move the test file

**Files:**
- Create: `server/src/__tests__/services/search/meilisearchClient.test.ts`
- Delete: `server/src/__tests__/services/knowledge/searchService.test.ts`
- Modify: the new test file's import path

- [ ] **Step 1: Create the new test directory**

Run: `mkdir -p server/src/__tests__/services/search`

- [ ] **Step 2: Move the test file with `git mv`**

Run:
```bash
git mv \
  server/src/__tests__/services/knowledge/searchService.test.ts \
  server/src/__tests__/services/search/meilisearchClient.test.ts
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

Run: `cd server && bun test src/__tests__/services/search/meilisearchClient.test.ts 2>&1 | tail -10`
Expected: all assertions pass. If a path error fires, re-check Step 3.

### Task A3: Update first consumer — `tools/web/searchWebIndex.ts`

**Files:**
- Modify: `server/src/tools/web/searchWebIndex.ts:2`

- [ ] **Step 1: Update the import path**

Use Edit on `server/src/tools/web/searchWebIndex.ts`:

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

Run: `cd server && bun run typecheck`
Expected: exit 0, no output.

### Task A4: Update second consumer — `tools/web/internetSearch.ts`

**Files:**
- Modify: `server/src/tools/web/internetSearch.ts:3`

- [ ] **Step 1: Update the import path**

Use Edit on `server/src/tools/web/internetSearch.ts`:

Old:
```typescript
import { searchService } from "../../services/knowledge/searchService.js";
```

New:
```typescript
import { searchService } from "../../services/search/meilisearchClient.js";
```

- [ ] **Step 2: Verify by running typecheck**

Run: `cd server && bun run typecheck`
Expected: exit 0, no output.

### Task A5: Verify no stale imports remain

**Files:** none modified

- [ ] **Step 1: Grep the source tree for the old path**

Run: `rg -n "services/knowledge/searchService" server/src`
Expected: zero results. If anything appears, fix that import before continuing.

- [ ] **Step 2: Update the doc-comment reference in `RemoteServiceClient.ts`**

This is a comment-only update; the only knowledge of `searchService` outside the moved file is a doc comment listing example users.

Read `server/src/utils/RemoteServiceClient.ts` line 7 and confirm it mentions `searchService` in a comment. Then use Edit:

Old:
```typescript
 * memoryService, searchService, embeddingService, and summarizerService.
```

New:
```typescript
 * memoryService, meilisearchClient, embeddingService, and summarizerService.
```

- [ ] **Step 3: Confirm zero stale file-path references**

Use a positive check on the OLD file path — must be empty. (Inverse-greps for the bare word `searchService` would create false negatives because the singleton name `searchService` is still used legitimately by the two web tools — the file moved, the variable name didn't.)

Run: `rg -n 'from .*services/knowledge/searchService' server/src --type ts`
Expected: zero results. If anything appears, fix that import before continuing.

Also confirm the moved file lives at the new path:

Run: `rg -n 'from .*services/search/meilisearchClient' server/src --type ts | wc -l`
Expected: `2` (the two consumers in `tools/web/`) plus possibly `1` for the test file = `3` total.

### Task A6: Run full test + typecheck

**Files:** none modified

- [ ] **Step 1: Capture post-Phase-A failure list and diff against baseline**

Run:
```bash
cd server && bun test 2>&1 | grep -E "^\(fail\)" | sort > /tmp/post-A-failures.txt
diff /tmp/baseline-failures.txt /tmp/post-A-failures.txt
```
Expected: empty diff. Phase A is a pure file move — failure set should be identical to baseline.

If the diff shows lines starting with `>`, those are NEW failures introduced by this phase — STOP, identify which import/move caused them, and fix before committing.

If the diff shows lines starting with `<`, those are previously-failing tests that now pass. Unexpected for a pure file move; investigate (likely a stale baseline if this is the only signal).

- [ ] **Step 2: Run typecheck**

Run: `cd server && bun run typecheck`
Expected: exit 0, no output.

### Task A7: Commit Phase A

**Files:** stages only the files this phase touched

- [ ] **Step 1: Confirm staged set**

Run:
```bash
git status --short -- \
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
git add \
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
git commit -m "$(cat <<'EOF'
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

Run: `git status --short -- server/src/services server/src/tools/web server/src/utils/RemoteServiceClient.ts server/src/__tests__/services`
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

Run: `mkdir -p server/src/__tests__/routes/_shared`

- [ ] **Step 2: Write failing test**

Create `server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts` with this content:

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

Run: `cd server && bun test src/__tests__/routes/_shared/knowledgeUploadRules.test.ts 2>&1 | tail -10`
Expected: failure mentioning "Cannot find module" or similar — `knowledgeUploadRules.ts` doesn't exist yet.

- [ ] **Step 4: Create the directory + file**

Run: `mkdir -p server/src/routes/_shared`

Create `server/src/routes/_shared/knowledgeUploadRules.ts` with this content (verbatim copy of lines 35-61 of the current `knowledgeService.ts`, modulo the leading comment):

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

Run: `cd server && bun test src/__tests__/routes/_shared/knowledgeUploadRules.test.ts 2>&1 | tail -10`
Expected: all assertions pass.

### Task B2: Update `routes/knowledge.ts` to import from new location

**Files:**
- Modify: `server/src/routes/knowledge.ts:14-17` (the import block)

- [ ] **Step 1: Split the import block**

Use Edit on `server/src/routes/knowledge.ts`. The current import block (lines 4-19) bundles ten symbols + a type from `knowledgeService.js`. We split out the four upload-rules names into a new import; the other six names + `type ChatMessage` stay.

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

Run: `cd server && bun run typecheck`
Expected: exit 0, no output.

### Task B3: Remove the constants from `knowledgeService.ts`

**Files:**
- Modify: `server/src/services/knowledge/knowledgeService.ts:35-61` (delete the constants block)

- [ ] **Step 1: Delete the constants block**

Use Edit on `server/src/services/knowledge/knowledgeService.ts`. Remove the block bounded by these markers (lines 35-61, ~26 lines):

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
rg -n 'from .*"knowledgeService"|from .*knowledgeService\.js"' server/src \
  | rg "MAX_FILE_SIZE|ALLOWED_EXTENSIONS|ALLOWED_NO_EXT|getExtension"
```
Expected: zero results. (If results appear, those importers also need their import paths updated before this task is done.)

- [ ] **Step 3: Run typecheck**

Run: `cd server && bun run typecheck`
Expected: exit 0, no output. If a "no exported member" error fires, an importer was missed in Step 2 — fix it.

### Task B4: Run full test + typecheck

**Files:** none modified

- [ ] **Step 1: Capture post-Phase-B failure list and diff against baseline**

Run:
```bash
cd server && bun test 2>&1 | grep -E "^\(fail\)" | sort > /tmp/post-B-failures.txt
diff /tmp/baseline-failures.txt /tmp/post-B-failures.txt
```
Expected: empty diff. Phase B added a brand-new test file (`knowledgeUploadRules.test.ts`) and moved constants — neither should add to the failing set.

- [ ] **Step 1b: Confirm the new test suite ran and all its assertions passed**

Run: `cd server && bun test src/__tests__/routes/_shared/knowledgeUploadRules.test.ts 2>&1 | tail -3`
Expected: a final line like `9 pass, 0 fail` (count may vary if test was extended). If `0 pass` or any `fail`, STOP.

- [ ] **Step 2: Run typecheck**

Run: `cd server && bun run typecheck`
Expected: exit 0, no output.

### Task B5: Commit Phase B

**Files:** stages only the files this phase touched

- [ ] **Step 1: Confirm staged set**

Run:
```bash
git status --short -- \
  server/src/routes/_shared/knowledgeUploadRules.ts \
  server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts \
  server/src/routes/knowledge.ts \
  server/src/services/knowledge/knowledgeService.ts
```

Expected: two `??` for the new files (rules + test) and two `M` for the modified files.

- [ ] **Step 2: Stage explicitly**

Run:
```bash
git add \
  server/src/routes/_shared/knowledgeUploadRules.ts \
  server/src/__tests__/routes/_shared/knowledgeUploadRules.test.ts \
  server/src/routes/knowledge.ts \
  server/src/services/knowledge/knowledgeService.ts
```

- [ ] **Step 3: Commit**

Run:
```bash
git commit -m "$(cat <<'EOF'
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
git status --short -- \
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

- [ ] **Step 1: Full test suite — final delta check**

Run:
```bash
cd server && bun test 2>&1 | grep -E "^\(fail\)" | sort > /tmp/final-failures.txt
diff /tmp/baseline-failures.txt /tmp/final-failures.txt
```
Expected: empty diff. End-state failure set === baseline failure set. (Plan 1 adds a test suite of new passes; subtractions and additions both indicate something to investigate.)

- [ ] **Step 2: Server-side typecheck**

Run: `cd server && bun run typecheck`
Expected: exit 0.

- [ ] **Step 3: Frontend typecheck (no frontend files changed; quick safety net)**

Run: `cd src && bun run typecheck`
Expected: exit 0.

- [ ] **Step 4: Optional — boot the dev server briefly**

Run: `timeout 30 bun run dev:server 2>&1 | tail -25`
Expected: server starts, prints "Listening on …", no thrown errors related to missing exports. `timeout 30` accommodates Bun cold start (typically 5-15s); the timeout kills it after 30s — that's intentional, we just want boot success. **Skip this step if it consistently times out before printing "Listening on …" — typecheck + tests are the load-bearing checks.**

If the boot prints "Cannot find module … searchService" or "MAX_FILE_SIZE is not exported", a step was missed — likely an import the grep didn't catch. Re-grep widely:
```bash
rg -n "services/knowledge/searchService|knowledgeService.*MAX_FILE_SIZE" .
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
