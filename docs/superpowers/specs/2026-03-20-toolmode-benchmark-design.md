# Tool Mode Benchmark — Native vs XML Tool Calling Comparison

**Date:** 2026-03-20
**Status:** Approved (v2 — post-review)
**Scope:** New benchmark system comparing native tool calling (OpenAI `tools` API) vs XML injection (tools in system prompt) across token efficiency, latency, throughput, and accuracy.

## Problem

Bonobo-terminal supports two tool calling modes controlled by `ModelPreset.nativeToolCalling`:

- **Native mode**: Tools passed via OpenAI `tools` API body. Grammar-constrained output via Jinja template. System prompt contains `baseInstructions` + `TOOL_GUIDELINES` but no tool schemas.
- **XML mode**: Tools serialized as `<tools>` block in the system prompt with `<tool_call>` format instructions. Free-form output parsed via regex. System prompt contains `baseInstructions` + `<tools>` block + XML format instructions + `TOOL_GUIDELINES`.

We have no data on the practical trade-offs between these modes.

### What This Benchmark Measures

**Important framing:** In native mode, `usage.prompt_tokens` includes tokens from the server's Jinja template expansion of the `tools` array — the model sees expanded tool schemas internally even though they're not in the system prompt text. This means the benchmark measures the **encoding efficiency difference** between Qwen3.5's built-in Jinja tool template and our `systemPrompt.ts` XML encoding, not "free tools vs paid tools." Both modes pay a token cost for tool schemas; the question is which encoding is more compact.

## Solution

Extend the existing benchmark infrastructure with a new `toolmode-benchmark` that runs identical tool_calling test cases in both modes and reports side-by-side metrics. Accessible both as a CLI script and from a new in-app Benchmark tab.

## Architecture

### Benchmark Runner (shared core)

`server/src/benchmarks/benchmarkRunner.ts` — stateless module exporting:

- `ToolModeCase[]` — 7 test cases (3 existing + 4 new)
- `runToolModeBenchmark(opts, onEvent)` — async function that accepts a callback for events. The CLI passes a console-printing callback. The API route passes an SSE-writing callback. This matches the pattern used by `orchestrateChat()` in `chat.ts` (which receives a `writeSSE` callback).
- `ToolModeResult` / `ToolModeReport` — result types
- Canonical type definitions in `server/src/benchmarks/benchmarkTypes.ts` for the wire format

Both the CLI script and the API route consume the same runner. The runner hits llama-server directly at `LLM_BASE_URL` (bypasses the bonobo backend orchestrator).

**Logging:** Uses `createLogger("benchmark")` for structured logging. Logs: benchmark start (model ID, mode, source), per-test results (name, mode, duration, pass/fail, tokens), abort/error, and result file save path.

### Payload Construction

For each test case, two payloads are built from the same prompt and tool set:

**Native mode:**
- `messages`: `baseInstructions` + `TOOL_GUIDELINES` (no `<tools>` schema block) + user message
- `body.tools`: array of OpenAI-format tool objects
- Expected `finish_reason`: `"tool_calls"`
- Expected prompt tokens: ~1,400-1,600 (includes Jinja-expanded tool schemas invisibly)

**XML mode:**
- `messages`: `baseInstructions` + `<tools>` block + XML format instructions + `TOOL_GUIDELINES` + user message
- No `body.tools` field
- Expected `finish_reason`: `"stop"` (tool calls parsed from `<tool_call>` tags in content)
- Expected prompt tokens: ~1,900-2,200 for 5 tools

The XML system prompt block replicates the exact format from `systemPrompt.ts` — both the structural template (lines 149-182) and the per-tool JSON formatting. The benchmark **imports** `formatToolForPrompt` directly from `systemPrompt.ts` (not copies it) to prevent silent drift. Both functions are in the same `server/` workspace and `formatToolForPrompt` is a pure function with no side effects.

### SSE Client

Reuses the existing `streamChat()` pattern from `streaming-benchmark.ts`. Extended with:
- `AbortSignal` parameter, passed to `fetch()` for immediate cancellation
- `try/finally { reader.cancel() }` around the reader loop (prevents TCP connection leaks — matching the fix in `chatService.ts`)
- `<tool_call>` XML tag parsing using chunk-buffering (matching `StreamInterceptor`'s approach for handling tags split across SSE chunks)
- Per-test timeout of 90s via `AbortSignal.timeout(90_000)` combined with the caller's signal

Both modes normalize to the same `{ name, arguments }` tool call format.

### Warm-Up Phase

Before recording metrics, the runner sends **one dummy request per mode** (a simple "Hello" prompt) to fill KV cache and reach steady state. Warm-up results are logged but excluded from metrics. CLI output shows `[warm-up: 2 requests discarded]`. The result JSON includes `warmupTtftMs` for each mode so readers can see the warm-up/steady-state delta.

This is mandatory because:
- First request triggers KV cache allocation (50-300ms overhead)
- Native mode's first request triggers grammar compilation (5-30ms overhead)
- Without warm-up, TTFT comparisons are contaminated by cold-start effects

## Test Cases (7 total)

### Existing (3)

1. **Single tool call (list files)** — "List the files in my home directory" — expects `exec_command` with `ls`
2. **Correct params (read file)** — "Read the file /etc/hostname" — expects `read_file` with `/etc/hostname`
3. **No tool call when unnecessary** — "What is 2 + 2?" — expects no tool call, answer contains "4"

### New (4)

4. **Multi-tool call** — "Read /etc/hostname and list /tmp" — expects 2 tool calls in one response (`read_file` + `exec_command`). Tests whether XML mode handles multiple `<tool_call>` blocks as reliably as native mode's `tool_calls` array.

5. **Complex parameters** — "Write a bash script that prints the first 10 Fibonacci numbers to /tmp/fib.sh" — expects `write_file` with multi-line `content` parameter. Tests XML `<parameter>` tag handling for multi-line values.

6. **MCP tool: Airis gateway** — "Search for available tools related to web scraping" — expects `mcp_airis_airis_find` with a query argument. Tool name follows production convention: `mcp_` + serverName + `_` + toolName (verified from `commandRisk.ts:26` and `toolRouter.ts:138`).

7. **MCP tool: Crawl4AI** — "Scrape the page at https://example.com and return the markdown content" — expects `mcp_crawl4ai_md` with a URL argument. Tool name follows `mcp_` + qualifiedName with dots replaced by underscores (verified from `toolRouter.ts:123` comment).

**Note on MCP cases (6-7):** These test that the model correctly *requests* these tools with proper name and arguments. They do NOT test end-to-end MCP execution — the tools are injected as static definitions regardless of whether the MCP servers are online. This tests tool format accuracy, not tool availability. A `--skip-mcp` CLI flag allows omitting these cases when benchmarking against a fresh server without MCP context.

All cases use `temperature: 0` for greedy decoding.

### Run Count

Each test case runs `RUN_COUNT` times (default: 3, configurable via `--runs N`). Per-case metrics are the mean across runs. Standard deviation is computed and included in the result JSON. The CLI and UI report show mean values.

### Tool Definitions

The benchmark uses 5 tools:

- `exec_command`, `read_file`, `write_file` — from existing `TOOL_DEFS`
- `mcp_airis_airis_find` — minimal schema matching production naming (`mcp_` + server + `_` + tool)
- `mcp_crawl4ai_md` — minimal schema matching production MCP tool format

## Metrics Collected

Per test case, per mode:

| Metric | Source | Purpose |
|--------|--------|---------|
| `promptTokens` | `usage.prompt_tokens` | Input token cost (native includes Jinja-expanded tools) |
| `completionTokens` | `usage.completion_tokens` | Total output tokens (includes thinking) |
| `thinkingTokens` | `delta.reasoning_content` word count | Thinking depth — separates reasoning from output |
| `ttftMs` | First SSE chunk with any delta - request start | Time to first token (any of: content, tool_calls, reasoning_content) |
| `totalMs` | Last chunk - request start | End-to-end latency |
| `tokensPerSecond` | `completionTokens / (totalMs / 1000)` | Total generation throughput |
| `outputTokensPerSecond` | `(completionTokens - thinkingTokens) / (totalMs / 1000)` | Output-only throughput (excludes thinking) |
| `passed` | Shared validator | Accuracy (right tool, right args) |
| `toolCallCount` | Parsed tool calls length | Tool call count |
| `finishReason` | SSE `finish_reason` | `"tool_calls"` (native) vs `"stop"` (XML) |

Aggregate metrics reported in two groups:
- **Tool-calling cases** (cases 1-2, 4-7): averages, totals, deltas. This is where the token delta is meaningful.
- **Non-tool-calling cases** (case 3): reported separately as a clean throughput signal without tool system overhead.

### TTFT Interpretation Note

Native mode TTFT may appear slightly higher than XML mode because grammar-constrained decoding must compile the JSON schema grammar before emitting the first token (typically 5-30ms overhead). XML mode starts generating free-form content immediately. This is a real difference in user-perceived latency, not a measurement artifact.

## CLI Interface

```bash
# Compare both modes (default, 3 runs per test)
bun run bench:toolmode

# Run only native mode
bun run bench:native

# Run only XML mode
bun run bench:xml

# Custom run count
bun run bench:toolmode -- --runs 5

# Skip MCP test cases
bun run bench:toolmode -- --skip-mcp
```

All three are `package.json` scripts pointing to `toolmode-benchmark.ts` with different `--mode` flags.

Results saved to `server/benchmarks/results/toolmode_<model-slug>_<timestamp>.json`. Result JSON includes a `source: "cli" | "api"` field so UI history can distinguish CLI-initiated from in-app runs.

**CLI/API concurrency warning:** The CLI is a separate process and does not share state with the API server. Running both simultaneously against a single-slot server will produce garbled results (503 errors or queued requests). The CLI prints a warning: "Ensure no benchmark is running in the UI before starting." The runner retries 503 responses up to 2 times with backoff (matching `streaming-benchmark.ts`'s `MAX_RETRIES`).

## Backend API

New route file: `server/src/routes/benchmarks.ts`, mounted at `/api/benchmarks`.

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/benchmarks/run` | `POST` | Start benchmark. Body: `{ mode: "native" \| "xml" \| "compare" }`. Returns SSE stream. |
| `/api/benchmarks/results` | `GET` | List saved result files (summary metadata). |
| `/api/benchmarks/results/:filename` | `GET` | Fetch full result JSON. |

### SSE Event Format

Events use the `data`-field `type` convention (matching `chatService.ts` pattern — this codebase does NOT use the SSE `event:` field):

```
data: {"type":"test_start","name":"Single tool call","mode":"native","index":1,"total":7}
data: {"type":"test_result","name":"Single tool call","mode":"native","passed":true,"ttftMs":245,"promptTokens":142,"completionTokens":38,"thinkingTokens":5,"tokensPerSecond":84.2,"toolCallCount":1}
data: {"type":"summary","mode":"native","passed":7,"total":7,"avgTtftMs":245,"avgTokensPerSecond":84.2,"totalPromptTokens":1015,"totalCompletionTokens":285}
data: {"type":"done","resultFile":"toolmode_Qwen3.5-9B-Q8_0_2026-03-20T14-30-00.json"}
data: {"type":"error","message":"LLM error 503: ..."}
```

### Concurrency Guard

Only one benchmark run at a time (single-slot server). A module-level `isRunning` flag rejects concurrent requests with 409 Conflict.

**Critical implementation requirement:** The flag must be set synchronously before the first `await` (before entering `streamSSE()`) and cleared in a `try/finally` block to prevent permanent lock-out on exceptions:

```typescript
if (isRunning) return c.json({ error: "Benchmark already running" }, 409);
isRunning = true;
try {
  return streamSSE(c, async (stream) => { ... });
} finally {
  isRunning = false;
}
```

### Abort / Cancellation

The `runToolModeBenchmark()` function accepts an `AbortSignal`. The wiring from Hono's SSE disconnect to the runner:

1. `stream.onAbort(() => abortCtrl.abort())` in the route handler
2. `abortCtrl.signal` passed to the runner's `opts`
3. Runner checks signal between test cases AND passes it to each `streamChat()` → `fetch()` call
4. `streamChat()` has `try/finally { reader.cancel() }` to prevent TCP connection leaks

This follows the same pattern as `chatOrchestrator.ts` abort handling.

### `--jinja` Server Interaction

The benchmark hits llama-server directly. When the server is started with `--jinja` (required for native tool calling), requests *without* `body.tools` fall back to unconstrained generation — the grammar constraint only activates when `tools` is present in the request body. Both modes work correctly against the same server instance without restart.

**Speculative decoding note:** All production presets have `nativeToolCalling: true`, which disables `--spec-type ngram-mod` in `presetToArgs()`. Both modes therefore run without speculative decoding. Do NOT start a separate server with `--spec-type` for XML mode testing — this invalidates the comparison.

### Result File Handling

- **Atomic writes:** Write to `<filename>.tmp`, then `fs.renameSync()` to the final name. Prevents corrupted files from partial writes.
- **Partial runs:** The runner saves results in its cleanup path (callback's error handler) with `partial: true` and `completedTests: N` fields. The `done` event includes the result file path regardless.
- **Result format includes:** `source: "cli" | "api"`, server config (model ID, speculative decoding status from `/props`), and `warmupTtftMs` for each mode.

### Cooldown Between Tests

2000ms between test cases (increased from `streaming-benchmark.ts`'s 500ms) to allow KV cache release on the single-slot server. Before each test, a `GET /health` poll confirms the server is idle.

## Frontend: Benchmark Tab

New tab in the right panel (`RightPanel.tsx`), accessible alongside Knowledge Map and Screenshots.

### Component: `BenchmarkView.tsx`

Three sections:

1. **Run Controls** — Mode selector (segmented control: Native / XML / Compare), "Run Benchmark" button (disabled while running), progress bar showing `index/total` with current test name and pass/fail badges streaming in.

2. **Live Results Table** — Populates in real-time via SSE. In compare mode, shows side-by-side columns with color-coded deltas (green = native better, red = XML better). Columns: Test, Native Prompt Tokens, XML Prompt Tokens, Delta, Native TTFT, XML TTFT, Native t/s, XML t/s, Native Pass, XML Pass.

3. **History** — List of previous runs from `/api/benchmarks/results`. Click to expand/view details. Shows model name, timestamp, mode, pass rate, and partial badge if applicable. No persistent storage beyond the JSON files.

### Styling

Uses existing Mantine 8 components (SegmentedControl, Table, Progress, Badge, Button). CSS module `BenchmarkView.module.css` following the project's existing patterns.

### Service: `benchmarkService.ts`

- `streamBenchmarkRun(mode, signal?)` — SSE client for `/api/benchmarks/run` using `fetch` + `ReadableStream` (matching `chatService.ts` pattern, NOT `EventSource`). Accepts optional `AbortSignal` for cancellation. Includes 120s stale detection timer per test (reset on each `data:` line received).
- `fetchBenchmarkResults()` — GET `/api/benchmarks/results`
- `fetchBenchmarkDetail(filename)` — GET `/api/benchmarks/results/:filename`

Types for SSE events (`BenchmarkEvent`, `TestStartEvent`, `TestResultEvent`, `SummaryEvent`, `DoneEvent`) are defined locally in the frontend service file with a comment `// Mirror of server/src/benchmarks/benchmarkTypes.ts — keep in sync`. This follows the existing pattern in `chatService.ts` where frontend types are defined independently from server types (separate workspaces cannot cross-import).

## File Changes

| File | Type | Description |
|------|------|-------------|
| `server/src/benchmarks/benchmarkTypes.ts` | New | Canonical type definitions for wire format (result types, SSE event types) |
| `server/src/benchmarks/benchmarkRunner.ts` | New | Shared benchmark logic — test cases, runner (callback-based), warm-up |
| `server/src/benchmarks/toolmode-benchmark.ts` | New | CLI wrapper — parses `--mode`, calls runner, prints to console |
| `server/src/routes/benchmarks.ts` | New | API route — SSE streaming run + results listing |
| `server/src/services/systemPrompt.ts` | Edit | Export `formatToolForPrompt` (currently private) |
| `server/src/index.ts` | Edit | Mount `/api/benchmarks` route |
| `server/package.json` | Edit | Add `bench:toolmode`, `bench:native`, `bench:xml` scripts |
| `src/components/benchmarks/BenchmarkView.tsx` | New | Benchmark tab component |
| `src/components/benchmarks/BenchmarkView.module.css` | New | Styles |
| `src/components/layout/RightPanel.tsx` | Edit | Add Benchmark tab option |
| `src/services/benchmarkService.ts` | New | SSE + REST client for benchmark API |

## Non-Goals

- No concurrent load testing (single-slot server makes this meaningless)
- No GPU telemetry collection (available via `get_system_info` if needed later)
- No changes to the existing `streaming-benchmark.ts` or `compare-results.ts`
- No integration with AIPerf or other external tools
- No full-stack benchmark through `/api/chat` (could be added later to measure orchestrator overhead)

## Dependencies

- Zero new npm packages — uses existing Bun APIs, Mantine components, and SSE patterns
- Requires a running llama-server with a model that supports `--jinja` (for native tool calling)
- The benchmark hits llama-server directly, not through the bonobo backend

## Future Extensions

- Full-stack mode: benchmark through `/api/chat` to include compaction, tool routing, and approval overhead
- Historical trend charts in the UI
- Automated regression detection (compare latest run against baseline)
- Support for remote presets (Synthetic API) — requires adding `opts.baseUrl` and `opts.authHeader` to the runner's `streamChat()`, matching `llmService.ts`'s `remoteConfig` pattern
- Raw encoding comparison: call `/tokenize` endpoint separately for each mode's system prompt to measure encoding efficiency without Jinja template confound
