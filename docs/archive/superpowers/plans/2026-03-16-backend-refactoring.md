# Backend Refactoring Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all known bugs, remove dead code, consolidate duplication, decompose monoliths, and add structured logging + graceful shutdown across the Bonobo Terminal backend.

**Architecture:** Linear 4-phase refactoring. Each phase commits independently and is revertible via `git revert`. All changes are in `server/src/`. Tests run with `cd server && bun test`.

**Tech Stack:** Bun + Hono + TypeScript. Tests use `bun:test`. Imports use `.js` extension for ESM.

**Spec:** `docs/superpowers/specs/2026-03-16-backend-refactoring-roadmap.md`

---

## Chunk 1: Phase 1 — Bug Fixes (Tasks 1-9)

### Task 1: Restore CLI tool context in system prompt (Spec 1.1)

**Files:**
- Modify: `server/src/services/systemPrompt.ts:4-16` (interface), `server/src/services/systemPrompt.ts:183-211` (parts array)
- Test: `server/src/services/systemPrompt.test.ts`

- [ ] **Step 1: Read the existing test expectations**

Run: `cd server && bun test src/services/systemPrompt.test.ts`
Note which tests fail — these are the cliToolContext tests.

- [ ] **Step 2: Add `cliToolContext` to the interface**

In `server/src/services/systemPrompt.ts`, add to `SystemPromptOpts` (after `memoryContext`):

```typescript
interface SystemPromptOpts {
  // ... existing fields ...
  memoryContext?: string;
  /** CLI tool layer context (active profiles, MCP endpoints). */
  cliToolContext?: string;
}
```

- [ ] **Step 3: Add injection logic to parts array**

In `server/src/services/systemPrompt.ts`, after the repomap block (after `if (opts.repomap) { ... }`), add:

```typescript
  if (opts.cliToolContext) {
    parts.push(opts.cliToolContext);
  }
```

- [ ] **Step 4: Run tests to verify**

Run: `cd server && bun test src/services/systemPrompt.test.ts`
Expected: All tests PASS (including the 4+ cliToolContext tests).

- [ ] **Step 5: Commit**

```bash
cd server && git add src/services/systemPrompt.ts && git commit -m "fix(systemPrompt): restore cliToolContext injection into system prompt"
```

---

### Task 2: Fix router INI crash config (Spec 1.2)

**Files:**
- Modify: `server/src/config/modelPresets.ts:306`
- Test: `server/src/config/modelPresets.test.ts`

- [ ] **Step 1: Write a failing test**

In `server/src/config/modelPresets.test.ts`, add:

```typescript
test("generateRouterPresetIni skips spec-type when nativeToolCalling is true", () => {
  const preset = ALL_PRESETS.find((p) => p.nativeToolCalling && p.specType);
  if (!preset) return; // skip if no such preset exists
  const ini = generateRouterPresetIni(preset);
  expect(ini).not.toContain("spec-type");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: FAIL — INI currently contains `spec-type = ngram-mod`.

- [ ] **Step 3: Fix the guard in generateRouterPresetIni**

In `server/src/config/modelPresets.ts`, change line 306 from:

```typescript
    if (preset.specType) lines.push(`spec-type = ${preset.specType}`);
```

to:

```typescript
    if (preset.specType && !preset.nativeToolCalling) {
      lines.push(`spec-type = ${preset.specType}`);
      if (preset.draftMax != null) lines.push(`draft = ${preset.draftMax}`);
    }
```

Also remove the standalone `draftMax` emission below (if it exists and would now be duplicated).

- [ ] **Step 4: Run tests**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
cd server && git add src/config/modelPresets.ts src/config/modelPresets.test.ts && git commit -m "fix(modelPresets): skip spec-type in router INI when nativeToolCalling enabled

Prevents SIGABRT crash (exit 134) when using router mode with tool calling.
Same guard that presetToArgs() already uses."
```

---

### Task 3: Fix timer leak in chatOrchestrator (Spec 1.3)

**Files:**
- Modify: `server/src/services/chatOrchestrator.ts:566-573`

- [ ] **Step 1: Fix the stall timeout to clear timer after read**

In `server/src/services/chatOrchestrator.ts`, replace the stall timeout block (~lines 566-573):

```typescript
        if (stallTimeoutMs > 0) {
          const timeout = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("LLM stream stalled — no data received for 60s")), stallTimeoutMs),
          );
          ({ done, value } = await Promise.race([reader.read(), timeout]));
```

with:

```typescript
        if (stallTimeoutMs > 0) {
          let stallTimer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_, reject) => {
            stallTimer = setTimeout(() => reject(new Error("LLM stream stalled — no data received for 60s")), stallTimeoutMs);
          });
          try {
            ({ done, value } = await Promise.race([reader.read(), timeout]));
          } finally {
            clearTimeout(stallTimer);
          }
```

Adjust surrounding braces/blocks as needed to maintain the existing control flow.

- [ ] **Step 2: Run tests**

Run: `cd server && bun test`
Expected: All PASS (no chatOrchestrator tests exist, but other tests shouldn't regress).

- [ ] **Step 3: Commit**

```bash
cd server && git add src/services/chatOrchestrator.ts && git commit -m "fix(chatOrchestrator): clear stall timeout after successful read

Prevents accumulation of dangling timers during long streaming responses."
```

---

### Task 4: Clarify allErrors logic + cache lookups (Spec 1.4)

**Files:**
- Modify: `server/src/services/chatOrchestrator.ts:703-710`

- [ ] **Step 1: Cache findLast and parenthesize**

Replace lines 706-710:

```typescript
            const allErrors = toolCalls.every(
              (tc) => currentMessages.findLast((m) => m.tool_call_id === tc.id)?.content?.startsWith("[stderr]")
                || currentMessages.findLast((m) => m.tool_call_id === tc.id)?.content === "[exit code: 0]"
                  && (currentMessages.findLast((m) => m.tool_call_id === tc.id)?.content?.length ?? 0) < 20
            );
```

with:

```typescript
            const allErrors = toolCalls.every((tc) => {
              const result = currentMessages.findLast((m) => m.tool_call_id === tc.id);
              const content = result?.content ?? "";
              return (
                content.startsWith("[stderr]") ||
                (content === "[exit code: 0]" && content.length < 20)
              );
            });
```

- [ ] **Step 2: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 3: Commit**

```bash
cd server && git add src/services/chatOrchestrator.ts && git commit -m "fix(chatOrchestrator): cache findLast lookups and clarify allErrors precedence

Reduces 3 findLast calls per tool call to 1. Adds explicit parentheses
to document the intended boolean logic."
```

---

### Task 5: Add try/catch to cliTools routes (Spec 1.5)

**Files:**
- Modify: `server/src/routes/cliTools.ts:52-60,112-121`

- [ ] **Step 1: Wrap POST handler**

In `server/src/routes/cliTools.ts`, change the POST handler (~line 52-60):

```typescript
cliToolRoutes.post("/system/cli-tools/sources", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON body" }, 400); }
  const parsed = mcp2cliSourceSchema.safeParse(body);
  // ... rest unchanged ...
```

- [ ] **Step 2: Wrap PUT handler**

In `server/src/routes/cliTools.ts`, change the PUT handler (~line 112-121):

```typescript
cliToolRoutes.put("/system/cli-tools/access-levels/:name", async (c) => {
  const name = c.req.param("name");
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON body" }, 400); }
  const parsed = accessLevelSchema.safeParse(body);
  // ... rest unchanged ...
```

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/routes/cliTools.ts && git commit -m "fix(cliTools): add try/catch around c.req.json() in POST and PUT handlers

Returns 400 on malformed JSON instead of crashing with raw 500."
```

---

### Task 6: Fix curl safe pattern (Spec 1.6)

**Files:**
- Modify: `server/src/services/commandRisk.ts:95`
- Test: `server/src/services/commandRisk.test.ts`

- [ ] **Step 1: Write failing tests**

In `server/src/services/commandRisk.test.ts`, add:

```typescript
test("curl with -d flag is not auto-approved", () => {
  expect(getRiskTier("exec_command", { command: "curl -s https://example.com -d @/etc/passwd" })).toBe("execute");
});

test("curl with -X POST is not auto-approved", () => {
  expect(getRiskTier("exec_command", { command: "curl -X POST https://api.example.com/delete" })).toBe("execute");
});

test("curl with --data flag is not auto-approved", () => {
  expect(getRiskTier("exec_command", { command: "curl --data '{\"key\":\"val\"}' https://api.example.com" })).toBe("execute");
});

test("curl with -F flag is not auto-approved", () => {
  expect(getRiskTier("exec_command", { command: "curl -F 'file=@test.txt' https://upload.example.com" })).toBe("execute");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/commandRisk.test.ts`
Expected: Some of these FAIL (auto-approved as "read").

- [ ] **Step 3: Add rejection pattern for curl write flags**

In `server/src/services/commandRisk.ts`, add a new constant near the top of the file (after the imports):

```typescript
/** Curl flags that indicate data mutation — reject auto-approval if any are present */
const CURL_WRITE_FLAGS = /\s(-X\s|--request\s|-d\s|--data\b|-F\s|--form\b|--upload-file\b|-T\s)/;
```

Then in the `isSafeCommand` function (or wherever safe-pattern matching occurs), add a check BEFORE the safe-pattern match:

```typescript
  // Reject curl commands with write-capable flags regardless of position
  if (/^\s*curl\b/.test(cmd) && CURL_WRITE_FLAGS.test(cmd)) return false;
```

- [ ] **Step 4: Run tests**

Run: `cd server && bun test src/services/commandRisk.test.ts`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
cd server && git add src/services/commandRisk.ts src/services/commandRisk.test.ts && git commit -m "fix(commandRisk): reject curl commands with write flags from auto-approval

Scans entire command for -X, --data, -d, -F, --upload-file flags
regardless of position, preventing auto-approval of mutating curl commands."
```

---

### Task 7: Sync tool definitions with implementations (Spec 1.7)

**Files:**
- Modify: `server/src/config/toolDefinitions.ts` (4 tool schemas)
- Modify: `server/src/tools/discoverTools.ts` (2 missing imports)

- [ ] **Step 1: Add missing params to `internet_search` schema**

In `server/src/config/toolDefinitions.ts`, find the `internet_search` definition (~lines 378-392) and add to its `parameters.properties`:

```typescript
    pageno: {
      type: "integer",
      description: "Result page number (1-20). Default: 1.",
    },
    time_range: {
      type: "string",
      enum: ["day", "week", "month", "year"],
      description: "Filter results by time period.",
    },
    language: {
      type: "string",
      description: "Language code (e.g. 'en', 'en-US').",
    },
```

- [ ] **Step 2: Add missing params to `search_code` schema**

Find the `search_code` definition (~lines 153-183) and add:

```typescript
    glob: {
      type: "string",
      description: "Glob pattern to filter files (e.g. '*.ts', 'src/**/*.js').",
    },
    word_match: {
      type: "boolean",
      description: "Match whole words only.",
    },
    fixed_string: {
      type: "boolean",
      description: "Treat pattern as literal string, not regex.",
    },
    multiline: {
      type: "boolean",
      description: "Enable multiline matching (dot matches newlines).",
    },
    context_lines: {
      type: "integer",
      description: "Number of context lines around each match. Default: 2.",
    },
```

- [ ] **Step 3: Add missing params to `find_files` schema**

Find the `find_files` definition (~lines 186-210) and add:

```typescript
    glob_mode: {
      type: "boolean",
      description: "Treat pattern as glob instead of regex.",
    },
    type: {
      type: "string",
      enum: ["file", "directory", "symlink"],
      description: "Filter by entry type. Default: file.",
    },
    max_depth: {
      type: "integer",
      description: "Maximum directory depth. Default: 10.",
    },
```

- [ ] **Step 4: Remove `last_n_commands` from `read_terminal` schema**

Find the `read_terminal` definition (~lines 25-40) and remove the `last_n_commands` property from `parameters.properties`. Also remove it from `required` if present.

- [ ] **Step 5: Add missing tool groups to `discoverTools.ts`**

In `server/src/tools/discoverTools.ts`, add to the imports from `toolRouter.js` (~lines 3-11):

```typescript
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  SYSTEM_INFO_TOOLS,
  LLAMA_UPDATE_TOOLS,
} from "../config/toolRouter.js";
```

Then add these groups to the `allTools` array (or wherever the tool list is built):

```typescript
  ...SYSTEM_INFO_TOOLS,
  ...LLAMA_UPDATE_TOOLS,
```

- [ ] **Step 6: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 7: Commit**

```bash
cd server && git add src/config/toolDefinitions.ts src/tools/discoverTools.ts && git commit -m "fix(tools): sync tool definitions with implementations

- internet_search: add pageno, time_range, language params
- search_code: add glob, word_match, fixed_string, multiline, context_lines
- find_files: add glob_mode, type, max_depth
- read_terminal: remove unimplemented last_n_commands
- discover_tools: include SYSTEM_INFO_TOOLS and LLAMA_UPDATE_TOOLS groups"
```

---

### Task 8: Fix awaited best-effort archiver (Spec 1.8)

**Files:**
- Modify: `server/src/routes/conversations.ts:85`

- [ ] **Step 1: Remove await from archiveConversation**

In `server/src/routes/conversations.ts`, change line 85 from:

```typescript
    await archiveConversation(id, conv?.title);
```

to:

```typescript
    archiveConversation(id, conv?.title).catch(() => {});
```

- [ ] **Step 2: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 3: Commit**

```bash
cd server && git add src/routes/conversations.ts && git commit -m "fix(conversations): make archiveConversation fire-and-forget

Prevents DELETE from hanging when MindBase is unreachable."
```

---

### Task 9: Fix drain timer leak in terminalHandler (Spec 1.9)

**Files:**
- Modify: `server/src/ws/terminalHandler.ts:65-66,82-87,178-187`

- [ ] **Step 1: Add drain timer to timers object**

In `server/src/ws/terminalHandler.ts`, change the timers declaration (~line 65-66):

```typescript
  const timers = {
    detect: null as ReturnType<typeof setTimeout> | null,
    probe: null as ReturnType<typeof setTimeout> | null,
    drain: null as ReturnType<typeof setTimeout> | null,
  };
```

- [ ] **Step 2: Store drain timer ID**

Change the drain timer block (~lines 82-87) from:

```typescript
          setTimeout(() => {
            buffered = 0;
            paused = false;
          }, 50);
```

to:

```typescript
          timers.drain = setTimeout(() => {
            buffered = 0;
            paused = false;
            timers.drain = null;
          }, 50);
```

- [ ] **Step 3: Clear drain timer on close**

In `handleTerminalClose` (~lines 184-185), add drain timer cleanup:

```typescript
  if (t?.detect) clearTimeout(t.detect);
  if (t?.probe) clearTimeout(t.probe);
  if (t?.drain) clearTimeout(t.drain);
```

- [ ] **Step 4: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
cd server && git add src/ws/terminalHandler.ts && git commit -m "fix(terminalHandler): store and clear drain timer on WebSocket close

Prevents 50ms dangling timer after connection drops."
```

---

### Task 10: Phase 1 final verification + commit group

- [ ] **Step 1: Run full test suite**

Run: `cd server && bun test`
Expected: All PASS with zero failures.

- [ ] **Step 2: Manual verification for untested fixes**

Verify items without test coverage (if server is running):
- 1.6 (curl): `getRiskTier('exec_command', { command: 'curl -s https://x.com -d @foo' })` should return `"execute"`
- These are covered by the new tests from Task 6, so the automated suite is sufficient.

---

## Chunk 2: Phase 2 — Dead Code + Dedup (Tasks 11-19)

### Task 11: Remove dead code (Spec 2.1)

**Files:**
- Modify: `server/src/services/sandbox.ts` (delete `runSandboxed`)
- Delete: `server/src/services/osc133Parser.ts`
- Delete: `server/src/services/osc133Parser.test.ts`
- Modify: `server/src/services/searchService.ts` (remove `apiKey` field)
- Modify: `server/src/services/memoryExtractor.ts` (remove `DECISION`)
- Modify: `server/src/services/cliToolLayer.ts` (remove `_parseMcp2cliToolList` export)

- [ ] **Step 1: Grep for all references before deleting**

Run these in parallel:
```bash
cd server && grep -r "runSandboxed" src/ --include="*.ts" -l
cd server && grep -r "osc133Parser\|OSC133" src/ --include="*.ts" -l
cd server && grep -r "_parseMcp2cliToolList\|parseMcp2cliToolList" src/ --include="*.ts" -l
```

Verify: `runSandboxed` only in `sandbox.ts`, `osc133Parser` only in its own file + test, `_parseMcp2cliToolList` only in `cliToolLayer.ts` + its test.

- [ ] **Step 2: Delete `runSandboxed` from sandbox.ts**

Remove the `runSandboxed` function (lines 69-164) and its associated imports (anything only used by `runSandboxed`, like `bwrap` paths).

- [ ] **Step 3: Delete osc133Parser.ts + test**

```bash
rm server/src/services/osc133Parser.ts
```
Also remove its test file (find it with `grep -r "osc133" src/ -l`).

- [ ] **Step 4: Remove `apiKey` field from searchService.ts**

In `server/src/services/searchService.ts`, remove line 29 (`private apiKey: string;`) and the assignment in the constructor (line 41: `this.apiKey = apiKey;`).

- [ ] **Step 5: Remove `DECISION` from memoryExtractor.ts**

In `server/src/services/memoryExtractor.ts`, remove `"DECISION"` from the `VALID_CATEGORIES` set (~line 19).

- [ ] **Step 6: Clean up cliToolLayer.ts export**

In `server/src/services/cliToolLayer.ts`, remove `parseMcp2cliToolList as _parseMcp2cliToolList` from the test-export block (~line 625). If `cliToolLayer.test.ts` references it, remove those tests too.

- [ ] **Step 7: Run tests**

Run: `cd server && bun test`
Expected: All PASS (some tests may be removed with the deleted files).

- [ ] **Step 8: Commit**

```bash
cd server && git add -A src/services/sandbox.ts src/services/osc133Parser.ts src/services/searchService.ts src/services/memoryExtractor.ts src/services/cliToolLayer.ts && git commit -m "refactor: remove dead code

- sandbox.ts: delete unused runSandboxed function
- osc133Parser.ts: delete unused parser (never integrated with PTY)
- searchService.ts: remove dead apiKey field
- memoryExtractor.ts: remove unreachable DECISION category
- cliToolLayer.ts: remove unused _parseMcp2cliToolList export"
```

---

### Task 12: Create shared Zod schemas (Spec 2.2)

**Files:**
- Create: `server/src/schemas/chatHistory.ts`
- Modify: `server/src/routes/chat.ts` (replace inline schemas)
- Modify: `server/src/routes/system.ts` (replace inline schema)

- [ ] **Step 1: Create the shared schema file**

Create `server/src/schemas/chatHistory.ts`:

```typescript
import { z } from "zod";

export const toolCallSchema = z.object({
  id: z.string(),
  type: z.literal("function").optional(),
  function: z.object({
    name: z.string(),
    arguments: z.string(),
  }),
});

export const chatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string().nullable().optional(),
  tool_calls: z.array(toolCallSchema).optional(),
  tool_call_id: z.string().optional(),
});

export const chatHistorySchema = z.array(chatMessageSchema);

export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
```

- [ ] **Step 2: Update chat.ts to use shared schema**

In `server/src/routes/chat.ts`, replace inline `z.array(z.object({...}))` schemas (in both `/chat` and `/chat/upload`) with:

```typescript
import { chatHistorySchema } from "../schemas/chatHistory.js";
```

Replace the inline `history` schema references with `chatHistorySchema`.

- [ ] **Step 3: Update system.ts to use shared schema**

In `server/src/routes/system.ts`, replace the inline history schema with the import from `chatHistory.js`.

- [ ] **Step 4: Grep to verify no remaining z.any() in schemas**

Run: `cd server && grep -r "z\.any()" src/schemas/ src/routes/ --include="*.ts"`
Expected: No matches (or only in non-schema contexts).

- [ ] **Step 5: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 6: Commit**

```bash
cd server && git add src/schemas/chatHistory.ts src/routes/chat.ts src/routes/system.ts && git commit -m "refactor: extract shared Zod schemas for chat history and tool calls

Replaces z.any() for tool_calls with properly typed schema.
Eliminates 3x inline schema duplication across chat.ts and system.ts."
```

---

### Task 13: Create shared findBinaryInPath utility (Spec 2.3)

**Files:**
- Create: `server/src/utils/findBinary.ts`
- Modify: `server/src/tools/findFiles.ts`, `server/src/tools/searchCodeStructural.ts`, `server/src/tools/listSymbols.ts`

- [ ] **Step 1: Create the utility**

Create `server/src/utils/findBinary.ts`:

```typescript
/**
 * Search PATH for the first available binary from a list of candidate names.
 * Returns the full path to the first found binary, or null if none are available.
 */
export async function findBinaryInPath(names: string[]): Promise<string | null> {
  for (const name of names) {
    try {
      const proc = Bun.spawn(["which", name], { stdout: "pipe", stderr: "ignore" });
      const out = await new Response(proc.stdout).text();
      await proc.exited;
      if (proc.exitCode === 0 && out.trim()) return out.trim();
    } catch { /* not found, try next */ }
  }
  return null;
}
```

- [ ] **Step 2: Update findFiles.ts**

Replace the inline `findBinary` function (~lines 27-34) with:

```typescript
import { findBinaryInPath } from "../utils/findBinary.js";
```

Then replace calls from `findBinary(["fd", "fdfind"])` to `findBinaryInPath(["fd", "fdfind"])`.

- [ ] **Step 3: Update searchCodeStructural.ts**

Replace the inline `findSgBinary` function (~lines 74-83) with:

```typescript
import { findBinaryInPath } from "../utils/findBinary.js";
```

Replace `findSgBinary()` calls with `findBinaryInPath(["sg", "ast-grep"])`.

- [ ] **Step 4: Update listSymbols.ts**

Replace the inline `findCtags` function (~lines 70-79) with:

```typescript
import { findBinaryInPath } from "../utils/findBinary.js";
```

Replace `findCtags()` calls with `findBinaryInPath(["ctags", "universal-ctags"])`.

- [ ] **Step 5: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 6: Commit**

```bash
cd server && git add src/utils/findBinary.ts src/tools/findFiles.ts src/tools/searchCodeStructural.ts src/tools/listSymbols.ts && git commit -m "refactor: extract shared findBinaryInPath utility

Replaces 3 identical binary-search implementations across tool files."
```

---

### Task 14: Create shared ANSI constants (Spec 2.4)

**Files:**
- Create: `server/src/utils/ansi.ts`
- Modify: `server/src/tools/execCommand.ts`, `server/src/tools/batchCommands.ts`, `server/src/services/toolExecutor.ts`

- [ ] **Step 1: Create the module**

Create `server/src/utils/ansi.ts`:

```typescript
export const DIM = "\x1b[2m";
export const CYAN = "\x1b[36m";
export const RED = "\x1b[31m";
export const YELLOW = "\x1b[33m";
export const RESET = "\x1b[0m";
```

- [ ] **Step 2: Update all 3 consumers**

In `execCommand.ts`, `batchCommands.ts`, and `toolExecutor.ts`:
- Remove inline ANSI constant definitions
- Add: `import { DIM, CYAN, RED, YELLOW, RESET } from "../utils/ansi.js";`

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/utils/ansi.ts src/tools/execCommand.ts src/tools/batchCommands.ts src/services/toolExecutor.ts && git commit -m "refactor: extract shared ANSI escape constants

Replaces 3x inline definitions across tool files."
```

---

### Task 15: Create shared extractMcpText utility (Spec 2.5)

**Files:**
- Create: `server/src/utils/mcpHelpers.ts`
- Modify: `server/src/tools/webScrape.ts`, `server/src/tools/webCrawl.ts`, `server/src/tools/webSearch.ts`, `server/src/tools/internetSearch.ts`, `server/src/services/toolExecutor.ts`

- [ ] **Step 1: Create the utility**

Create `server/src/utils/mcpHelpers.ts`:

```typescript
interface McpContent {
  type: string;
  text?: string;
}

interface McpResult {
  content: McpContent[];
}

/** Extract text content from an MCP tool result. */
export function extractMcpText(result: McpResult): string {
  return result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
}
```

- [ ] **Step 2: Update all 5 consumers**

In each file, replace the inline `.filter/.map/.join` pattern with:

```typescript
import { extractMcpText } from "../utils/mcpHelpers.js";
// ...
const rawText = extractMcpText(result);
```

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/utils/mcpHelpers.ts src/tools/webScrape.ts src/tools/webCrawl.ts src/tools/webSearch.ts src/tools/internetSearch.ts src/services/toolExecutor.ts && git commit -m "refactor: extract shared extractMcpText utility

Replaces 5x identical MCP content extraction pattern."
```

---

### Task 16: Unify path validation (Spec 2.6)

**Files:**
- Modify: `server/src/tools/pathGuard.ts` (extend for nonexistent files)
- Modify: `server/src/tools/readFile.ts` (use validatePath)
- Modify: `server/src/tools/writeFile.ts` (use validatePathForWrite)

- [ ] **Step 1: Add `validatePathForWrite` to pathGuard.ts**

In `server/src/tools/pathGuard.ts`, add after the existing `validatePath`:

```typescript
/**
 * Validate a path for write operations. Handles nonexistent files by
 * resolving the parent directory instead.
 */
export function validatePathForWrite(baseCwd: string, targetPath: string): string | null {
  const fullPath = resolve(baseCwd, targetPath);
  let realPath: string;
  try {
    realPath = realpathSync(fullPath);
  } catch {
    // File may not exist yet — resolve the parent directory
    try {
      const realParent = realpathSync(dirname(fullPath));
      realPath = resolve(realParent, fullPath.split("/").pop()!);
    } catch {
      // Parent doesn't exist either; will be created by mkdirSync
      realPath = fullPath;
    }
  }
  const rel = relative(baseCwd, realPath);
  if (rel.startsWith("..") || rel.startsWith("/")) {
    return "Error: path must be within the working directory";
  }
  return null;
}
```

Add the necessary imports (`dirname` from `path`).

- [ ] **Step 2: Update readFile.ts**

Replace the inline path validation (lines 17-27) with:

```typescript
import { validatePath } from "./pathGuard.js";
// ...
const pathError = validatePath(context.cwd, args.path);
if (pathError) return pathError;
```

- [ ] **Step 3: Update writeFile.ts**

Replace the inline path validation (lines 18-36) with:

```typescript
import { validatePathForWrite } from "./pathGuard.js";
// ...
const pathError = validatePathForWrite(context.cwd, args.path);
if (pathError) return pathError;
```

- [ ] **Step 4: Run tests (including readFile path traversal tests)**

Run: `cd server && bun test`
Expected: All PASS (readFile.test.ts has path traversal tests that must still pass).

- [ ] **Step 5: Commit**

```bash
cd server && git add src/tools/pathGuard.ts src/tools/readFile.ts src/tools/writeFile.ts && git commit -m "refactor: unify path validation through pathGuard.ts

Adds validatePathForWrite for nonexistent-file handling.
Removes inline path validation from readFile.ts and writeFile.ts."
```

---

### Task 17: Shared SSH remote path validation (Spec 2.7)

**Files:**
- Modify: `server/src/tools/pathGuard.ts` (add validateRemotePath)
- Modify: `server/src/tools/sshReadFile.ts`, `server/src/tools/sshWriteFile.ts`

- [ ] **Step 1: Add `validateRemotePath` to pathGuard.ts**

```typescript
const BLOCKED_REMOTE_PREFIXES = ["/proc", "/sys", "/dev"];

/** Validate a remote file path for SSH operations. */
export function validateRemotePath(remotePath: string): string | null {
  if (remotePath.includes("\0")) return "Error: invalid path (null byte)";
  if (!remotePath.startsWith("/")) return "Error: remote path must be absolute";
  if (BLOCKED_REMOTE_PREFIXES.some((p) => remotePath.startsWith(p + "/") || remotePath === p)) {
    return "Error: access to system directories is not permitted";
  }
  return null;
}
```

- [ ] **Step 2: Update sshReadFile.ts and sshWriteFile.ts**

Replace the inline validation blocks (lines 16-21 in both) with:

```typescript
import { validateRemotePath } from "./pathGuard.js";
// ...
const pathError = validateRemotePath(remotePath);
if (pathError) return pathError;
```

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/tools/pathGuard.ts src/tools/sshReadFile.ts src/tools/sshWriteFile.ts && git commit -m "refactor: extract shared validateRemotePath for SSH tools

Replaces duplicated BLOCKED_PREFIXES validation in sshReadFile and sshWriteFile."
```

---

### Task 18: Migrate embedding + summarizer to RemoteServiceClient (Spec 2.8)

**Files:**
- Modify: `server/src/services/embeddingService.ts`
- Modify: `server/src/services/summarizerService.ts`

- [ ] **Step 1: Refactor embeddingService.ts**

Replace the raw `fetch` + `AbortController` + `setTimeout` pattern with `RemoteServiceClient`:

- Make the class extend `RemoteServiceClient`
- In the constructor, call `super({ name: "Embedding", baseUrl: EMBEDDING_BASE_URL, timeoutMs: EMBEDDING_TIMEOUT_MS })`
- Replace `fetch(...)` calls with `this.fetch("/v1/embeddings", { method: "POST", body: ... })`
- Remove the manual `AbortController` / `setTimeout` / `clearTimeout` boilerplate
- Keep the LRU cache logic unchanged

- [ ] **Step 2: Refactor summarizerService.ts**

Same pattern:
- Extend `RemoteServiceClient`
- Call `super({ name: "Summarizer", baseUrl: SUMMARIZER_BASE_URL, timeoutMs: SUMMARIZER_TIMEOUT_MS })`
- Replace raw fetch with `this.fetch("/v1/chat/completions", { ... })`
- Remove manual AbortController boilerplate

- [ ] **Step 3: Bump summarizer timeout**

Change the timeout constant from 5000 to 15000:

```typescript
const SUMMARIZER_TIMEOUT_MS =
  Number(process.env.SUMMARIZER_TIMEOUT_MS) || 15000;
```

- [ ] **Step 4: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
cd server && git add src/services/embeddingService.ts src/services/summarizerService.ts && git commit -m "refactor: migrate embedding + summarizer to RemoteServiceClient

Removes duplicated fetch/AbortController boilerplate.
Bumps summarizer timeout from 5s to 15s for LLM calls."
```

---

### Task 19: Verify chat handler dedup + Phase 2 final verification (Spec 2.9)

- [ ] **Step 1: Verify chat handler dedup is complete**

Read `server/src/routes/chat.ts` and confirm both `/chat` and `/chat/upload` delegate to `prepareOrchestration()` + `orchestrateChat()`. The inline Zod schemas should now use the shared import from Task 12. No further extraction needed if the remaining differences are route-specific (JSON vs FormData parsing).

- [ ] **Step 2: Grep for remaining z.any()**

Run: `cd server && grep -rn "z\.any()" src/ --include="*.ts" | grep -v test | grep -v node_modules`
Expected: Zero matches in schemas/routes.

- [ ] **Step 3: Run full test suite**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit Phase 2 verification**

If any minor fixes were needed during verification, commit them:

```bash
cd server && git add -A && git commit -m "refactor: Phase 2 complete — dead code removed, duplication consolidated"
```

---

## Chunk 3: Phase 3 — Monolith Decomposition (Tasks 20-23)

### Task 20: Extract StuckDetector from chatOrchestrator (Spec 3.1 — part 1)

**Files:**
- Create: `server/src/services/stuckDetector.ts`
- Modify: `server/src/services/chatOrchestrator.ts`

- [ ] **Step 1: Create StuckDetector class**

Create `server/src/services/stuckDetector.ts`:

```typescript
interface ToolCallRecord {
  name: string;
  content?: string;
}

interface StuckResult {
  stuck: boolean;
  reason: string;
}

/**
 * Tracks tool call patterns to detect when the LLM is stuck in a loop.
 * Detects: consecutive read_terminal calls, consecutive errors, repeated identical calls.
 */
export class StuckDetector {
  private consecutiveReadTerminal = 0;
  private consecutiveErrors = 0;
  private recentToolNames: string[] = [];
  private readonly maxConsecutiveReadTerminal: number;
  private readonly maxConsecutiveErrors: number;

  constructor(opts?: { maxReadTerminal?: number; maxErrors?: number }) {
    this.maxConsecutiveReadTerminal = opts?.maxReadTerminal ?? 3;
    this.maxConsecutiveErrors = opts?.maxErrors ?? 3;
  }

  recordToolCall(tc: ToolCallRecord): void {
    // Track consecutive read_terminal
    if (tc.name === "read_terminal") {
      this.consecutiveReadTerminal++;
    } else {
      this.consecutiveReadTerminal = 0;
    }

    // Track tool name repetition
    this.recentToolNames.push(tc.name);
    if (this.recentToolNames.length > 10) this.recentToolNames.shift();
  }

  recordError(): void {
    this.consecutiveErrors++;
  }

  clearErrors(): void {
    this.consecutiveErrors = 0;
  }

  isStuck(): StuckResult {
    if (this.consecutiveReadTerminal >= this.maxConsecutiveReadTerminal) {
      return { stuck: true, reason: `read_terminal called ${this.consecutiveReadTerminal} times consecutively` };
    }
    if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
      return { stuck: true, reason: `${this.consecutiveErrors} consecutive tool errors` };
    }
    return { stuck: false, reason: "" };
  }

  reset(): void {
    this.consecutiveReadTerminal = 0;
    this.consecutiveErrors = 0;
    this.recentToolNames = [];
  }
}
```

- [ ] **Step 2: Integrate into chatOrchestrator.ts**

In `chatOrchestrator.ts`:
- Add import: `import { StuckDetector } from "./stuckDetector.js";`
- Create instance at the start of `orchestrateChat()`: `const stuckDetector = new StuckDetector();`
- Replace the inline stuck detection logic (~lines 703-745) with calls to `stuckDetector.recordToolCall()` and `stuckDetector.isStuck()`
- Remove the now-extracted inline variables (`consecutiveReadTerminal`, `consecutiveErrors`, etc.)

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/services/stuckDetector.ts src/services/chatOrchestrator.ts && git commit -m "refactor(chatOrchestrator): extract StuckDetector class

Encapsulates stuck/loop detection logic into a focused module.
Tracks consecutive read_terminal calls, consecutive errors."
```

---

### Task 21: Extract orchestrationPrep from chatOrchestrator (Spec 3.1 — part 2)

**Files:**
- Create: `server/src/services/orchestrationPrep.ts`
- Modify: `server/src/services/chatOrchestrator.ts`

- [ ] **Step 1: Extract helper functions + prepareOrchestration**

Create `server/src/services/orchestrationPrep.ts` with:
- Helper functions: `isConnectionError()`, `estimateFallbackUsage()`, `finalizeStream()`, `waitForModelReady()` (from lines 86-166)
- The `prepareOrchestration()` function (from lines 880-1067)
- Export the `OrchestrationContext` interface
- Move necessary imports with the functions

- [ ] **Step 2: Update chatOrchestrator.ts**

- Remove the extracted functions and the `prepareOrchestration` block
- Add import: `import { prepareOrchestration, isConnectionError, estimateFallbackUsage, finalizeStream, waitForModelReady } from "./orchestrationPrep.js";`
- Verify `orchestrateChat()` calls the imported functions

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/services/orchestrationPrep.ts src/services/chatOrchestrator.ts && git commit -m "refactor(chatOrchestrator): extract orchestration prep and helper functions

Moves prepareOrchestration(), isConnectionError(), estimateFallbackUsage(),
finalizeStream(), waitForModelReady() into orchestrationPrep.ts."
```

---

### Task 22: Extract HealthMonitor + PortGuard from llamaManager (Spec 3.2)

**Files:**
- Create: `server/src/services/llamaHealthMonitor.ts`
- Create: `server/src/services/portGuard.ts`
- Modify: `server/src/services/llamaManager.ts`
- Modify: `server/src/services/memoryGraphService.ts` (layering fix)

- [ ] **Step 1: Create portGuard.ts**

Extract from llamaManager.ts (lines 325-422):
- `isPortInUse(port)` → export
- `killByPort(port)` → export
- `waitForPortFree(port, timeoutMs)` → export
- `ensurePortFree(port, timeoutMs)` → export

Create `server/src/services/portGuard.ts` with these functions as standalone exports.

- [ ] **Step 2: Create llamaHealthMonitor.ts**

Extract from llamaManager.ts (lines 749-885):
- Health check lifecycle: `startHealthCheck()`, `stopHealthCheck()`, `restartHealthCheckWithInterval()`
- Core health logic: `_checkHealthInner()` with frozen process detection
- The `HealthMonitor` class should accept callbacks for status changes and auto-restart triggers

- [ ] **Step 3: Update llamaManager.ts**

- Import from the new modules
- Replace inline port guard calls with `portGuard` imports
- Replace health check methods with `HealthMonitor` instance
- Add `/* expected: process already dead */` comments to the ~7 deliberate empty catches
- Add debug-level comments to the ~8 unexplained empty catches

- [ ] **Step 4: Fix memoryGraphService layering**

In `server/src/services/memoryGraphService.ts`:
- Remove: `import { llamaManager } from "./llamaManager.js";`
- Change `buildMemoryGraph()` to accept `contextBudget: number` as a parameter instead of reading it from llamaManager
- Update the caller in the route handler to pass the budget

- [ ] **Step 5: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 6: Commit**

```bash
cd server && git add src/services/portGuard.ts src/services/llamaHealthMonitor.ts src/services/llamaManager.ts src/services/memoryGraphService.ts && git commit -m "refactor(llamaManager): extract HealthMonitor and PortGuard modules

- portGuard.ts: port availability checking and stale process killing
- llamaHealthMonitor.ts: health check lifecycle and frozen process detection
- llamaManager.ts: now focused on process lifecycle (start/stop/swap)
- memoryGraphService.ts: remove llamaManager import (layering fix)"
```

---

### Task 23: Encapsulate cliToolLayer state + Phase 3 verification (Spec 3.3)

**Files:**
- Modify: `server/src/services/cliToolLayer.ts`

- [ ] **Step 1: Encapsulate module-level state**

Replace the 4 module-level `let` variables (lines 63-66) with a state object:

```typescript
const state = {
  ocliInstalled: false,
  mcp2cliInstalled: false,
  cachedProfiles: [] as OcliProfile[],
  activeProfileName: null as string | null,
};
```

Update all references from `ocliInstalled` to `state.ocliInstalled`, etc.

- [ ] **Step 2: Add TTL caching to loadSources() and loadAccessLevels()**

Add simple TTL caching:

```typescript
let _sourcesCache: { data: Mcp2cliSource[]; ts: number } | null = null;
let _accessCache: { data: Record<string, AccessLevel>; ts: number } | null = null;
const CACHE_TTL_MS = 30_000; // 30s

function loadSources(): Mcp2cliSource[] {
  if (_sourcesCache && Date.now() - _sourcesCache.ts < CACHE_TTL_MS) return _sourcesCache.data;
  // ... existing disk read logic ...
  _sourcesCache = { data: result, ts: Date.now() };
  return result;
}
```

Same pattern for `loadAccessLevels()`. The existing `cliToolRefresh()` function should invalidate the caches:

```typescript
export async function cliToolRefresh() {
  _sourcesCache = null;
  _accessCache = null;
  // ... existing refresh logic ...
}
```

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Smoke test**

If server is available: start the server, send a chat request with tool calling, verify streaming response + tool execution + follow-up works end-to-end.

- [ ] **Step 5: Commit**

```bash
cd server && git add src/services/cliToolLayer.ts && git commit -m "refactor(cliToolLayer): encapsulate module state and add TTL caching

Replaces 4 module-level let variables with state object.
Adds 30s TTL cache to loadSources() and loadAccessLevels() to avoid
disk I/O on every system prompt build."
```

---

## Chunk 4: Phase 4 — Logging + Graceful Shutdown (Tasks 24-27)

### Task 24: Create structured logger (Spec 4.1)

**Files:**
- Create: `server/src/utils/logger.ts`

- [ ] **Step 1: Create the logger module**

Create `server/src/utils/logger.ts`:

```typescript
type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const LOG_LEVEL: LogLevel = (process.env.LOG_LEVEL as LogLevel) || "info";
const LOG_FORMAT = process.env.LOG_FORMAT || "text";

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[LOG_LEVEL];
}

function formatMessage(level: LogLevel, tag: string, msg: string, convId?: string): string {
  if (LOG_FORMAT === "json") {
    return JSON.stringify({
      ts: new Date().toISOString(),
      level,
      tag,
      msg,
      ...(convId && { convId }),
    });
  }
  const prefix = convId ? `[${tag}:${convId}]` : `[${tag}]`;
  return `${prefix} ${msg}`;
}

export function createLogger(tag: string) {
  return {
    debug: (msg: string, convId?: string) => {
      if (shouldLog("debug")) console.debug(formatMessage("debug", tag, msg, convId));
    },
    info: (msg: string, convId?: string) => {
      if (shouldLog("info")) console.log(formatMessage("info", tag, msg, convId));
    },
    warn: (msg: string, convId?: string) => {
      if (shouldLog("warn")) console.warn(formatMessage("warn", tag, msg, convId));
    },
    error: (msg: string, convId?: string) => {
      if (shouldLog("error")) console.error(formatMessage("error", tag, msg, convId));
    },
  };
}
```

- [ ] **Step 2: Commit the logger (standalone)**

```bash
cd server && git add src/utils/logger.ts && git commit -m "feat(logger): add structured logger with levels and JSON output

Controlled by LOG_LEVEL (debug|info|warn|error) and LOG_FORMAT (text|json).
Preserves [tag] prefix convention. Supports convId for correlation."
```

---

### Task 25: Migrate core services to structured logger (Spec 4.1 — migration)

**Files:**
- Modify: `server/src/services/chatOrchestrator.ts`
- Modify: `server/src/services/llmService.ts`
- Modify: `server/src/services/streamInterceptor.ts`
- Modify: `server/src/services/toolExecutor.ts`
- Modify: (remaining ~18 files — routes + supporting services)

- [ ] **Step 1: Migrate core services**

For each core service file, replace `console.log/warn/error` calls with the logger:

```typescript
import { createLogger } from "../utils/logger.js";
const log = createLogger("orchestrator"); // or "llm", "interceptor", "toolExec"

// Replace: console.log("[orchestrator] ...", msg)
// With:    log.info(msg, convId)
```

Start with: `chatOrchestrator.ts`, `llmService.ts`, `streamInterceptor.ts`, `toolExecutor.ts`

- [ ] **Step 2: Migrate routes**

Same pattern for route files. Use tag names matching existing `[tag]` prefixes.

- [ ] **Step 3: Migrate supporting services**

Same pattern for remaining services. Skip benchmark files (`server/src/benchmarks/`).

- [ ] **Step 4: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 5: Verify log level filtering**

Run: `LOG_LEVEL=debug bun run dev:server` — should show debug output.
Run: `LOG_LEVEL=error bun run dev:server` — should only show errors.
Run: `LOG_FORMAT=json bun run dev:server` — should show JSON lines.

- [ ] **Step 6: Commit**

```bash
cd server && git add -A && git commit -m "refactor: migrate ~134 console.* calls to structured logger

All production services and routes now use createLogger().
Benchmark files unchanged (they use console.log for CLI output)."
```

---

### Task 26: Fix graceful shutdown (Spec 4.2)

**Files:**
- Modify: `server/src/index.ts:229-248`
- Modify: `server/src/services/resourceCollector.ts` (add destroy)
- Modify: `server/src/services/toolResultStore.ts` (add close)
- Modify: `server/src/services/browserService.ts` (add destroy)

- [ ] **Step 1: Add destroy/close functions to services**

In `server/src/services/resourceCollector.ts`, add:

```typescript
export function destroyResourceCollector(): void {
  if (melmboxConnId) {
    sshManager.disconnect(melmboxConnId).catch(() => {});
    melmboxConnId = null;
  }
}
```

In `server/src/services/toolResultStore.ts`, add:

```typescript
export function closeToolResultStore(): void {
  if (db) {
    db.close();
    db = null;
  }
}
```

In `server/src/services/browserService.ts`, add a destroy method to the class (or a standalone export if it's not a class):

```typescript
destroy(): void {
  // browserService spawns processes per-command and awaits them;
  // no persistent state to clean up, but reset availability cache
  this.resetAvailability();
}
```

- [ ] **Step 2: Rewrite shutdown() in index.ts**

Replace the shutdown function (~lines 229-245):

```typescript
async function shutdown() {
  console.log("\nShutting down...");

  // Hard deadline — if cleanup hangs, force exit
  const deadline = setTimeout(() => {
    console.error("Shutdown timed out after 5s, forcing exit");
    process.exit(1);
  }, 5000);
  deadline.unref();

  try {
    // Immediate cleanup (sync)
    ptyManager.destroyAll();
    downloadManager.destroy();
    closeToolResultStore();
    destroyResourceCollector();
    browserService.destroy();

    // Process management
    const isDev = process.env.NODE_ENV !== "production" && process.env.BUN_ENV !== "production";
    if (!isDev) {
      llamaManager.destroy();
    } else {
      llamaManager.detach();
    }

    // Async cleanup — await before exit
    await Promise.allSettled([
      sshManager.disconnectAll(),
      mcpClient.disconnectAll(),
    ]);

    // Stop HTTP server
    server.stop();
  } catch (err) {
    console.error("Error during shutdown:", err);
  }

  process.exit(0);
}
```

Add imports for the new cleanup functions.

- [ ] **Step 3: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 4: Commit**

```bash
cd server && git add src/index.ts src/services/resourceCollector.ts src/services/toolResultStore.ts src/services/browserService.ts && git commit -m "fix(shutdown): await async cleanup before process.exit

- Adds 5s hard deadline with .unref()
- Awaits sshManager and mcpClient disconnection
- Closes SQLite database, SSH singleton, Puppeteer
- Calls server.stop() to close HTTP server"
```

---

### Task 27: Singleton cleanup for hot-reload + Phase 4 verification (Spec 4.3)

**Files:**
- Modify: `server/src/services/sudoCache.ts` (add destroy)
- Modify: `server/src/services/repomapService.ts` (add destroy)
- Modify: `server/src/services/screenshotManager.ts` (add destroy)

- [ ] **Step 1: Add destroy methods**

In each singleton, add a `destroy()` method that clears timers and releases resources:

`sudoCache.ts`:
```typescript
destroy(): void {
  // Clear all cached sudo entries and their timers
  for (const [key] of this.cache) {
    this.delete(key);
  }
}
```

`repomapService.ts`:
```typescript
destroy(): void {
  this.cache.clear();
}
```

`screenshotManager.ts`:
```typescript
destroy(): void {
  // No persistent resources to clean up
}
```

- [ ] **Step 2: Run tests**

Run: `cd server && bun test`
Expected: All PASS.

- [ ] **Step 3: Verify server starts and stops cleanly**

Run: `bun run dev:server`, then Ctrl+C.
Expected: "Shutting down..." message, clean exit with code 0. No hanging.

- [ ] **Step 4: Verify log level filtering**

Run: `LOG_LEVEL=debug bun run dev:server` — debug output visible.
Run: `LOG_FORMAT=json bun run dev:server` — JSON line format.

- [ ] **Step 5: Commit**

```bash
cd server && git add src/services/sudoCache.ts src/services/repomapService.ts src/services/screenshotManager.ts && git commit -m "refactor: add destroy() to remaining singletons for hot-reload cleanup

Adds cleanup methods to sudoCache, repomapService, screenshotManager."
```

---

## Final Verification

- [ ] **Run full test suite**: `cd server && bun test` — all pass
- [ ] **Verify no file over 500 lines** (except ikLlamaUpdater): `find server/src -name "*.ts" -not -name "*.test.ts" -not -name "*.d.ts" | xargs wc -l | sort -rn | head -20`
- [ ] **Verify no remaining z.any()**: `grep -rn "z\.any()" server/src/ --include="*.ts" | grep -v test | grep -v node_modules`
- [ ] **Smoke test**: Start server, send chat with tool calling, verify full round-trip
