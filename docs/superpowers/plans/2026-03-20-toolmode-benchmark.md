# Tool Mode Benchmark Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a benchmark system that compares native tool calling (OpenAI `tools` API) vs XML injection (tools in system prompt) across token efficiency, latency, throughput, and accuracy — accessible via CLI and an in-app Benchmark tab.

**Architecture:** A shared `benchmarkRunner.ts` module provides the core logic (test cases, SSE client, metrics). Both a CLI script and a Hono API route consume it via callback. The frontend adds a Benchmark tab to the right panel using the existing Mantine + SSE streaming patterns.

**Tech Stack:** Bun, TypeScript, Hono (SSE streaming), React 19, Mantine 8. Zero new dependencies.

**Spec:** `docs/superpowers/specs/2026-03-20-toolmode-benchmark-design.md`

---

## File Map

| File | Type | Responsibility |
|------|------|---------------|
| `server/src/benchmarks/benchmarkTypes.ts` | New | Canonical type definitions: `ToolModeResult`, `ToolModeReport`, `BenchmarkEvent` union, SSE event types |
| `server/src/benchmarks/benchmarkRunner.ts` | New | Core logic: `streamChat()` SSE client, test cases, `runToolModeBenchmark(opts, onEvent)`, warm-up, result saving |
| `server/src/benchmarks/toolmode-benchmark.ts` | New | CLI entry point: arg parsing, console-printing callback, shebang |
| `server/src/routes/benchmarks.ts` | New | Hono routes: `POST /benchmarks/run` (SSE), `GET /benchmarks/results`, `GET /benchmarks/results/:filename` |
| `server/src/services/systemPrompt.ts` | Edit | Export `formatToolForPrompt` and `TOOL_GUIDELINES` (currently module-private) |
| `server/src/index.ts` | Edit | Import and mount `benchmarkRoutes` |
| `server/package.json` | Edit | Add `bench:toolmode`, `bench:native`, `bench:xml` scripts |
| `src/services/benchmarkService.ts` | New | Frontend SSE client + REST client for benchmark API |
| `src/components/benchmarks/BenchmarkView.tsx` | New | Benchmark tab: run controls, live results table, history |
| `src/components/benchmarks/BenchmarkView.module.css` | New | Styles |
| `src/components/layout/RightPanel.tsx` | Edit | Add Benchmark tab |

---

### Task 1: Export `formatToolForPrompt` and `TOOL_GUIDELINES` from systemPrompt.ts

**Files:**
- Modify: `server/src/services/systemPrompt.ts:24,35`

- [ ] **Step 1: Change `function` to `export function` on line 24**

At `server/src/services/systemPrompt.ts:24`, change:
```typescript
function formatToolForPrompt(t: ToolDefinition): string {
```
to:
```typescript
export function formatToolForPrompt(t: ToolDefinition): string {
```

- [ ] **Step 2: Export `TOOL_GUIDELINES`**

At `server/src/services/systemPrompt.ts:35`, change:
```typescript
const TOOL_GUIDELINES = `
```
to:
```typescript
export const TOOL_GUIDELINES = `
```

- [ ] **Step 3: Verify no build errors**

Run: `cd server && ../node_modules/.bin/tsc --noEmit`
Expected: 0 errors (existing consumers use the functions internally, exports don't break them)

- [ ] **Step 4: Commit**

```bash
git add server/src/services/systemPrompt.ts
git commit -m "refactor: export formatToolForPrompt and TOOL_GUIDELINES for benchmark reuse"
```

---

### Task 2: Create benchmark type definitions

**Files:**
- Create: `server/src/benchmarks/benchmarkTypes.ts`

- [ ] **Step 1: Create the types file**

Create `server/src/benchmarks/benchmarkTypes.ts`:

```typescript
/**
 * Canonical type definitions for the tool mode benchmark.
 * These types define the wire format for SSE events, result files,
 * and the runner's callback contract.
 *
 * Frontend types in src/services/benchmarkService.ts mirror these —
 * keep them in sync.
 */

export type BenchmarkMode = "native" | "xml" | "compare";

export interface ToolModeResult {
  name: string;
  mode: "native" | "xml";
  promptTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  ttftMs: number;
  totalMs: number;
  tokensPerSecond: number;
  outputTokensPerSecond: number;
  passed: boolean;
  toolCallCount: number;
  finishReason: string;
  notes: string[];
  /** Per-run raw values when RUN_COUNT > 1 */
  runs?: Array<{
    promptTokens: number;
    completionTokens: number;
    ttftMs: number;
    totalMs: number;
  }>;
  stdDev?: {
    ttftMs: number;
    tokensPerSecond: number;
  };
}

export interface ToolModeReport {
  model: { id: string; params: string; contextSize: number };
  timestamp: string;
  mode: BenchmarkMode;
  source: "cli" | "api";
  partial: boolean;
  completedTests: number;
  runCount: number;
  warmup: {
    nativeTtftMs?: number;
    xmlTtftMs?: number;
  };
  serverConfig: {
    speculativeDecoding: boolean;
    jinjaEnabled: boolean;
  };
  toolCallingResults: ToolModeResult[];
  nonToolCallingResults: ToolModeResult[];
  summary: {
    native?: ModeSummary;
    xml?: ModeSummary;
  };
}

export interface ModeSummary {
  passed: number;
  total: number;
  avgTtftMs: number;
  avgTokensPerSecond: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
}

// --- SSE Event Types (data.type convention) ---

export interface TestStartEvent {
  type: "test_start";
  name: string;
  mode: "native" | "xml";
  index: number;
  total: number;
}

export interface TestResultEvent {
  type: "test_result";
  name: string;
  mode: "native" | "xml";
  passed: boolean;
  ttftMs: number;
  promptTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  tokensPerSecond: number;
  outputTokensPerSecond: number;
  toolCallCount: number;
  notes: string[];
}

export interface SummaryEvent {
  type: "summary";
  mode: "native" | "xml";
  passed: number;
  total: number;
  avgTtftMs: number;
  avgTokensPerSecond: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
}

export interface DoneEvent {
  type: "done";
  resultFile: string;
}

export interface ErrorEvent {
  type: "error";
  message: string;
}

export type BenchmarkEvent =
  | TestStartEvent
  | TestResultEvent
  | SummaryEvent
  | DoneEvent
  | ErrorEvent;
```

- [ ] **Step 2: Verify no type errors**

Run: `cd server && ../node_modules/.bin/tsc --noEmit`
Expected: 0 errors

- [ ] **Step 3: Commit**

```bash
git add server/src/benchmarks/benchmarkTypes.ts
git commit -m "feat: add benchmark type definitions for tool mode comparison"
```

---

### Task 3: Create the benchmark runner (core logic)

This is the largest task. It contains the SSE client, test cases, payload construction, warm-up, and result saving.

**Files:**
- Create: `server/src/benchmarks/benchmarkRunner.ts`

**Reference files to read before implementing:**
- `server/src/benchmarks/streaming-benchmark.ts` — `streamChat()` pattern (lines 76-234), `TOOL_DEFS` (lines 251-295), test case structure
- `server/src/services/systemPrompt.ts:24-33` — `formatToolForPrompt()` (now exported)
- `server/src/services/systemPrompt.ts:35-75` — `TOOL_GUIDELINES` (now exported)
- `server/src/services/systemPrompt.ts:149-182` — XML `<tools>` block template
- `server/src/services/streamInterceptor.ts:193-266` — XML `<tool_call>` parsing with chunk buffering

- [ ] **Step 1: Create `benchmarkRunner.ts` with imports and constants**

Create `server/src/benchmarks/benchmarkRunner.ts`. Start with:
- Imports: `formatToolForPrompt`, `TOOL_GUIDELINES` from `../services/systemPrompt.js`, types from `./benchmarkTypes.js`, `createLogger` from `../utils/logger.js`
- Constants: `LLM_BASE_URL` (from env or CLI arg), `COOLDOWN_MS = 2000`, `MAX_RETRIES = 2`, `PER_TEST_TIMEOUT_MS = 90_000`, `DEFAULT_RUN_COUNT = 3`
- The `log` instance: `createLogger("benchmark")`

- [ ] **Step 2: Add the 5 tool definitions**

Add `TOOL_DEFS` array — the 3 existing tools (`exec_command`, `read_file`, `write_file`) from `streaming-benchmark.ts:251-295` plus 2 MCP tools:

```typescript
{
  type: "function" as const,
  function: {
    name: "mcp_airis_airis_find",
    description: "Search for available MCP tools by name or description",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query to find tools" },
      },
      required: ["query"],
    },
  },
},
{
  type: "function" as const,
  function: {
    name: "mcp_crawl4ai_md",
    description: "Scrape a web page and return its content as markdown",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL of the page to scrape" },
      },
      required: ["url"],
    },
  },
},
```

- [ ] **Step 3: Add `streamChat()` with AbortSignal and reader cleanup**

Implement `streamChat(opts)` — adapted from `streaming-benchmark.ts:76-234` with these additions:
- Accept `signal?: AbortSignal` parameter, pass to `fetch()`
- Wrap reader loop in `try/finally { reader.cancel().catch(() => {}) }`
- Parse `delta.reasoning_content` into `thinking` string (existing pattern)
- Parse native `delta.tool_calls` (existing pattern)
- Parse XML `<tool_call>` tags from `delta.content` using chunk-buffering (buffer partial tags across chunks, check for complete `</tool_call>` before parsing)
- Return `StreamResult` with all fields including `thinkingTokens` (word count of thinking string)

- [ ] **Step 4: Add `buildNativePayload()` and `buildXmlPayload()` helpers**

```typescript
function buildNativePayload(
  userMessage: string,
  tools: typeof TOOL_DEFS,
): { messages: Array<{ role: string; content: string }>; tools: typeof TOOL_DEFS } {
  const systemPrompt = `You are a helpful assistant with access to tools. Use them when needed.\n${TOOL_GUIDELINES}`;
  return {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    tools,
  };
}

function buildXmlPayload(
  userMessage: string,
  tools: typeof TOOL_DEFS,
): { messages: Array<{ role: string; content: string }> } {
  // Reuse formatToolForPrompt to serialize tools identically to production.
  // formatToolForPrompt accepts ToolDefinition which requires riskTier —
  // pass "read" as a dummy since the function only uses name/description/parameters.
  const toolDefs = tools.map((t) => formatToolForPrompt({
    name: t.function.name,
    description: t.function.description,
    parameters: t.function.parameters as Record<string, unknown>,
    riskTier: "read",
  })).join("\n");

  const xmlBlock = `

# Tools

You have access to the following functions:

<tools>
${toolDefs}
</tools>

If you choose to call a function ONLY reply in the following format with NO suffix:

<tool_call>
<function=example_function_name>
<parameter=example_parameter_1>
value_1
</parameter>
</function>
</tool_call>

<IMPORTANT>
Reminder:
- Function calls MUST follow the specified format
- Required parameters MUST be specified
- You may provide optional reasoning BEFORE the function call, but NOT after
- You can call multiple tools by using multiple <tool_call> blocks
</IMPORTANT>
${TOOL_GUIDELINES}`;

  return {
    messages: [
      { role: "system", content: `You are a helpful assistant with access to tools. Use them when needed.${xmlBlock}` },
      { role: "user", content: userMessage },
    ],
  };
}
```

- [ ] **Step 5: Add test case definitions**

Define `TOOL_MODE_CASES` array with all 7 test cases. Each case has:
- `name`, `category` ("tool_calling" or "non_tool_calling"), `userMessage`, `tools` (subset of TOOL_DEFS used), `temperature`, `maxTokens`
- `validate(result)` — same validator functions from `streaming-benchmark.ts` cases, adapted for both native and XML tool call formats
- `isMcp` flag for `--skip-mcp` filtering

- [ ] **Step 6: Add `waitForHealthy()` helper**

```typescript
async function waitForHealthy(baseUrl: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
}
```

- [ ] **Step 7: Add `getModelInfo()` and `getServerConfig()`**

`getModelInfo()` — same as `streaming-benchmark.ts:596-608`.

`getServerConfig()` — fetches `/props` from llama-server, returns `{ speculativeDecoding: boolean, jinjaEnabled: boolean }` by checking for `chat_template_tool_use` and `speculative` fields.

- [ ] **Step 8: Add `computeStats()` helper for multi-run averaging**

Takes an array of raw per-run results and returns mean, stdDev for each numeric metric.

- [ ] **Step 9: Implement `runToolModeBenchmark()`**

Main function signature:
```typescript
export async function runToolModeBenchmark(
  opts: {
    baseUrl: string;
    mode: BenchmarkMode;
    runCount?: number;
    skipMcp?: boolean;
    signal?: AbortSignal;
    source: "cli" | "api";
  },
  onEvent: (event: BenchmarkEvent) => void,
): Promise<ToolModeReport>
```

Logic:
1. Get model info and server config
2. Filter cases (remove MCP if `skipMcp`)
3. Determine modes to run: `["native"]`, `["xml"]`, or `["native", "xml"]`
4. Run warm-up: one dummy request per mode, log TTFT, store in `warmup`
5. For each mode, for each case, for each run:
   - Check `signal?.aborted` — if aborted, save partial and return
   - Emit `test_start` event
   - Build payload via `buildNativePayload` or `buildXmlPayload`
   - Call `streamChat()` with per-test timeout + caller signal
   - Wait `COOLDOWN_MS`, poll `/health`
   - Collect result
6. Compute stats across runs, categorize into tool-calling vs non-tool-calling
7. Build summary per mode
8. Emit `summary` events
9. Ensure results directory exists: `mkdirSync(RESULTS_DIR, { recursive: true })`
10. Save result file atomically (write `.tmp` then `renameSync`)
10. Emit `done` event
11. Return report

Error handling: wrap in try/catch. On error, save partial results. Emit `error` event. Always return a report.

- [ ] **Step 10: Verify no type errors**

Run: `cd server && ../node_modules/.bin/tsc --noEmit`
Expected: 0 errors

- [ ] **Step 11: Commit**

```bash
git add server/src/benchmarks/benchmarkRunner.ts
git commit -m "feat: implement tool mode benchmark runner with SSE client, warm-up, and atomic saves"
```

---

### Task 4: Create CLI entry point

**Files:**
- Create: `server/src/benchmarks/toolmode-benchmark.ts`
- Modify: `server/package.json`

- [ ] **Step 1: Create the CLI script**

Create `server/src/benchmarks/toolmode-benchmark.ts` with `#!/usr/bin/env bun` shebang:
- Parse CLI args: `--mode=native|xml|compare` (default: `compare`), `--runs=N` (default: 3), `--skip-mcp`, `--base-url=URL`
- Print banner (model, target URL, mode, run count)
- Print concurrency warning: `"Ensure no benchmark is running in the UI before starting."`
- Call `runToolModeBenchmark()` with a console-printing `onEvent` callback
- `onEvent` prints: colored PASS/FAIL, TTFT, t/s, tokens, thinking depth (matching existing benchmark output style)
- Print summary table with deltas in compare mode
- Exit with code 1 if any test failed

- [ ] **Step 2: Add package.json scripts**

In `server/package.json`, add to `"scripts"`:
```json
"bench:toolmode": "bun run src/benchmarks/toolmode-benchmark.ts --mode=compare",
"bench:native": "bun run src/benchmarks/toolmode-benchmark.ts --mode=native",
"bench:xml": "bun run src/benchmarks/toolmode-benchmark.ts --mode=xml"
```

- [ ] **Step 3: Verify the script runs (syntax check)**

Run: `cd server && bun run src/benchmarks/toolmode-benchmark.ts --help 2>&1 || true`
Expected: prints usage or runs (may error if no llama-server running — that's fine, we're checking syntax)

- [ ] **Step 4: Commit**

```bash
git add server/src/benchmarks/toolmode-benchmark.ts server/package.json
git commit -m "feat: add toolmode benchmark CLI with native/xml/compare modes"
```

---

### Task 5: Create backend API route

**Files:**
- Create: `server/src/routes/benchmarks.ts`
- Modify: `server/src/index.ts`

- [ ] **Step 1: Create the route file**

Create `server/src/routes/benchmarks.ts`:

```typescript
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { runToolModeBenchmark } from "../benchmarks/benchmarkRunner.js";
import type { BenchmarkMode, ToolModeReport } from "../benchmarks/benchmarkTypes.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("benchmark-api");
const RESULTS_DIR = join(import.meta.dir, "../../benchmarks/results");

let isRunning = false;

export const benchmarkRoutes = new Hono();

// POST /benchmarks/run — start benchmark, stream SSE
benchmarkRoutes.post("/benchmarks/run", async (c) => {
  if (isRunning) {
    return c.json({ error: "Benchmark already running" }, 409);
  }
  isRunning = true;

  const body = await c.req.json().catch(() => ({}));
  const mode = (body.mode as BenchmarkMode) || "compare";

  // NOTE: isRunning = false must go INSIDE the streamSSE callback's finally,
  // not outside it. The outer function returns the Response immediately when
  // streamSSE() starts — the finally block outside would fire before streaming
  // completes, defeating the concurrency guard.
  return streamSSE(c, async (stream) => {
    const abortCtrl = new AbortController();
    stream.onAbort(() => abortCtrl.abort());

    try {
      await runToolModeBenchmark(
        {
          baseUrl: process.env.LLM_BASE_URL ?? "http://localhost:8080",
          mode,
          source: "api",
          signal: abortCtrl.signal,
        },
        (event) => {
          stream.writeSSE({ data: JSON.stringify(event) }).catch(() => {});
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stream.writeSSE({ data: JSON.stringify({ type: "error", message: msg }) }).catch(() => {});
      log.error(`benchmark run failed: ${msg}`);
    } finally {
      isRunning = false;
    }
  });
});

// GET /benchmarks/results — list result files
benchmarkRoutes.get("/benchmarks/results", (c) => {
  try {
    const files = readdirSync(RESULTS_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse();

    const summaries = files.map((f) => {
      try {
        const raw = readFileSync(join(RESULTS_DIR, f), "utf-8");
        const report = JSON.parse(raw) as ToolModeReport;
        return {
          filename: f,
          model: report.model?.id,
          timestamp: report.timestamp,
          mode: report.mode,
          source: report.source,
          partial: report.partial,
          passed: (report.summary?.native?.passed ?? 0) + (report.summary?.xml?.passed ?? 0),
          total: (report.summary?.native?.total ?? 0) + (report.summary?.xml?.total ?? 0),
        };
      } catch {
        return { filename: f, error: "Failed to parse" };
      }
    });

    return c.json(summaries);
  } catch {
    return c.json([]);
  }
});

// GET /benchmarks/results/:filename — fetch full result
benchmarkRoutes.get("/benchmarks/results/:filename", (c) => {
  const filename = c.req.param("filename");
  if (!filename || filename.includes("..") || !filename.endsWith(".json")) {
    return c.json({ error: "Invalid filename" }, 400);
  }
  try {
    const raw = readFileSync(join(RESULTS_DIR, filename), "utf-8");
    return c.json(JSON.parse(raw));
  } catch {
    return c.json({ error: "Not found" }, 404);
  }
});
```

- [ ] **Step 2: Mount the route in index.ts**

In `server/src/index.ts`, add import after line 20:
```typescript
import { benchmarkRoutes } from "./routes/benchmarks.js";
```

Add route mount after line 137 (after `screenshotRoutes`):
```typescript
app.route("/api", benchmarkRoutes);
```

- [ ] **Step 3: Verify no type errors**

Run: `cd server && ../node_modules/.bin/tsc --noEmit`
Expected: 0 errors

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/benchmarks.ts server/src/index.ts
git commit -m "feat: add benchmark API routes (SSE run + results listing)"
```

---

### Task 6: Create frontend benchmark service

**Files:**
- Create: `src/services/benchmarkService.ts`

- [ ] **Step 1: Create the service**

Create `src/services/benchmarkService.ts`:

```typescript
import { apiFetch } from "./api";

// Mirror of server/src/benchmarks/benchmarkTypes.ts — keep in sync
export type BenchmarkMode = "native" | "xml" | "compare";

export interface TestStartEvent {
  type: "test_start";
  name: string;
  mode: "native" | "xml";
  index: number;
  total: number;
}

export interface TestResultEvent {
  type: "test_result";
  name: string;
  mode: "native" | "xml";
  passed: boolean;
  ttftMs: number;
  promptTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  tokensPerSecond: number;
  outputTokensPerSecond: number;
  toolCallCount: number;
  notes: string[];
}

export interface SummaryEvent {
  type: "summary";
  mode: "native" | "xml";
  passed: number;
  total: number;
  avgTtftMs: number;
  avgTokensPerSecond: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
}

export interface DoneEvent {
  type: "done";
  resultFile: string;
}

export interface BenchmarkErrorEvent {
  type: "error";
  message: string;
}

export type BenchmarkEvent =
  | TestStartEvent
  | TestResultEvent
  | SummaryEvent
  | DoneEvent
  | BenchmarkErrorEvent;

export interface BenchmarkResultSummary {
  filename: string;
  model?: string;
  timestamp?: string;
  mode?: string;
  source?: string;
  partial?: boolean;
  passed?: number;
  total?: number;
  error?: string;
}

/** Stream benchmark run via SSE, matching chatService.ts readSSEStream pattern */
export async function streamBenchmarkRun(
  mode: BenchmarkMode,
  onEvent: (event: BenchmarkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await apiFetch("/api/benchmarks/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Benchmark start failed (${res.status}): ${text}`);
  }

  if (!res.body) throw new Error("No response body");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const STALE_TIMEOUT_MS = 120_000;

  try {
    while (true) {
      let staleTimerId: ReturnType<typeof setTimeout>;
      const staleTimer = new Promise<never>((_, reject) => {
        staleTimerId = setTimeout(
          () => reject(new Error("Benchmark stale — no data for 120s")),
          STALE_TIMEOUT_MS,
        );
      });

      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await Promise.race([reader.read(), staleTimer]);
      } catch (err) {
        onEvent({ type: "error", message: err instanceof Error ? err.message : String(err) });
        return;
      } finally {
        clearTimeout(staleTimerId!);
      }

      const { done, value } = readResult;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]" || !data) continue;
        try {
          const event = JSON.parse(data) as BenchmarkEvent;
          onEvent(event);
        } catch { /* skip malformed */ }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** Fetch list of benchmark result summaries */
export async function fetchBenchmarkResults(): Promise<BenchmarkResultSummary[]> {
  const res = await apiFetch("/api/benchmarks/results");
  if (!res.ok) return [];
  return res.json();
}

/** Fetch full benchmark result by filename */
export async function fetchBenchmarkDetail(filename: string): Promise<unknown> {
  const res = await apiFetch(`/api/benchmarks/results/${encodeURIComponent(filename)}`);
  if (!res.ok) throw new Error(`Failed to fetch ${filename}`);
  return res.json();
}
```

- [ ] **Step 2: Verify no type errors**

Run: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: 0 errors

- [ ] **Step 3: Commit**

```bash
git add src/services/benchmarkService.ts
git commit -m "feat: add frontend benchmark service with SSE streaming and stale detection"
```

---

### Task 7: Create BenchmarkView component

**Files:**
- Create: `src/components/benchmarks/BenchmarkView.tsx`
- Create: `src/components/benchmarks/BenchmarkView.module.css`

- [ ] **Step 1: Create the CSS module**

Create `src/components/benchmarks/BenchmarkView.module.css`:

```css
.container {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: var(--mantine-spacing-sm);
  gap: var(--mantine-spacing-sm);
  overflow-y: auto;
}

.controls {
  display: flex;
  align-items: center;
  gap: var(--mantine-spacing-sm);
  flex-shrink: 0;
}

.resultsTable {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.historySection {
  flex-shrink: 0;
  max-height: 200px;
  overflow-y: auto;
}

.deltaPositive {
  color: var(--mantine-color-green-6);
}

.deltaNegative {
  color: var(--mantine-color-red-6);
}

.deltaNeutral {
  color: var(--mantine-color-dimmed);
}
```

- [ ] **Step 2: Create the component**

Create `src/components/benchmarks/BenchmarkView.tsx`:

The component should have:
- `useState` for: `mode` (SegmentedControl: "native" | "xml" | "compare"), `running` (boolean), `results` (TestResultEvent[]), `summaries` (SummaryEvent[]), `progress` ({ index, total, name } | null), `history` (BenchmarkResultSummary[]), `error` (string | null)
- `useEffect` to fetch history on mount via `fetchBenchmarkResults()`
- `handleRun()` — calls `streamBenchmarkRun(mode, onEvent, abortCtrl.signal)` where `onEvent` dispatches to state setters based on `event.type`
- `handleCancel()` — aborts the controller
- **Run Controls section**: Mantine `SegmentedControl` for mode, `Button` for Run/Cancel, `Progress` bar if running
- **Results Table section**: Mantine `Table` showing per-test results. In compare mode, rows show both native and XML columns with delta. Color-code deltas (green = improvement, red = regression).
- **History section**: Simple list of `BenchmarkResultSummary` items with model, timestamp, pass rate.

Use Mantine 8 components: `SegmentedControl`, `Button`, `Table`, `Progress`, `Badge`, `Text`, `Stack`, `Group`, `Paper`.

- [ ] **Step 3: Verify no type errors**

Run: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: 0 errors

- [ ] **Step 4: Commit**

```bash
git add src/components/benchmarks/BenchmarkView.tsx src/components/benchmarks/BenchmarkView.module.css
git commit -m "feat: add BenchmarkView component with live results table and history"
```

---

### Task 8: Add Benchmark tab to RightPanel

**Files:**
- Modify: `src/components/layout/RightPanel.tsx`

- [ ] **Step 1: Add lazy import for BenchmarkView**

At `src/components/layout/RightPanel.tsx`, after the `ScreenshotsView` lazy import (line 33), add:

```typescript
const BenchmarkView = lazy(() =>
  import("../benchmarks/BenchmarkView").then((m) => ({
    default: m.BenchmarkView,
  })),
);
```

- [ ] **Step 2: Add the Benchmark tab button**

Add a new `Tabs.Tab` after the Screenshots tab (after line 97), before the diagram conditional:

```tsx
<Tabs.Tab value="benchmarks" leftSection={<IconChartDots3 size={14} />} className={classes.tab}>
  Benchmarks
</Tabs.Tab>
```

Note: `IconChartDots3` is already imported. If that icon is taken by diagram, use `IconGauge` instead (add it to the import from `@tabler/icons-react`).

- [ ] **Step 3: Add the Benchmark tab panel**

Add a new `Tabs.Panel` alongside the existing panels (e.g., after the Screenshots panel):

```tsx
<Tabs.Panel value="benchmarks">
  <Suspense fallback={loader}>
    <BenchmarkView />
  </Suspense>
</Tabs.Panel>
```

- [ ] **Step 4: Verify no type errors and visual check**

Run: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: 0 errors

If the dev server is running, visually confirm the Benchmarks tab appears in the right panel.

- [ ] **Step 5: Commit**

```bash
git add src/components/layout/RightPanel.tsx
git commit -m "feat: add Benchmarks tab to RightPanel"
```

---

### Task 9: End-to-end verification

- [ ] **Step 1: Type check both workspaces**

Run in parallel:
```bash
cd server && ../node_modules/.bin/tsc --noEmit
./node_modules/.bin/tsc --noEmit -p src/tsconfig.json
```
Expected: 0 errors in both

- [ ] **Step 2: Run existing tests to check for regressions**

```bash
cd server && bun test
```
Expected: 539/540 pass (1 pre-existing failure in `cliToolLayer.test.ts`)

- [ ] **Step 3: CLI smoke test (requires running llama-server)**

If llama-server is running:
```bash
cd server && bun run bench:toolmode -- --runs 1
```

If llama-server is NOT running, at minimum verify the script starts and errors cleanly:
```bash
cd server && bun run bench:toolmode -- --runs 1 2>&1 | head -20
```
Expected: either benchmark output or a clean "LLM error" / "Connection refused" message

- [ ] **Step 4: API smoke test (requires running dev server)**

If dev server is running:
```bash
curl -s http://localhost:3000/api/benchmarks/results \
  -H "Authorization: Bearer $(cat server/.auth-token)" | head -5
```
Expected: `[]` (empty array, no results yet) or a list of results

- [ ] **Step 5: Final commit with all fixes**

If any type errors or test failures were found and fixed:
```bash
git add -A
git commit -m "fix: resolve type errors and test regressions from benchmark integration"
```

---

## Execution Notes

- **Task 3 is the critical path** — it's the largest task and everything depends on it. Budget extra time. The XML `<tool_call>` parser is the trickiest part (chunk-buffering for tags split across SSE chunks).
- **Tasks 1-2** are prerequisites for Task 3 (exports needed for imports).
- **Tasks 4-5** depend on Task 3 (CLI and API route both call the runner).
- **Tasks 6-8** are frontend work and can be done in parallel with Tasks 4-5 (they depend only on the types from Task 2, not the runner implementation — they'll just show empty state until the API works).
- **Task 9** is the integration check after everything is wired up.

## Dependency Graph

```
Task 1 (export systemPrompt) ──┐
                                ├──> Task 3 (runner) ──┬──> Task 4 (CLI)
Task 2 (types)    ─────────────┘                      └──> Task 5 (API route) ──> Task 9
                  │                                                                  ↑
                  └──> Task 6 (frontend service) ──> Task 7 (BenchmarkView) ──> Task 8 (RightPanel)
```
