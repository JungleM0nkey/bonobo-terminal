# Tool Mode Benchmark — Native vs XML Tool Calling Comparison

**Date:** 2026-03-20
**Status:** Approved
**Scope:** New benchmark system comparing native tool calling (OpenAI `tools` API) vs XML injection (tools in system prompt) across token efficiency, latency, throughput, and accuracy.

## Problem

Bonobo-terminal supports two tool calling modes controlled by `ModelPreset.nativeToolCalling`:

- **Native mode**: Tools passed via OpenAI `tools` API body. Grammar-constrained output. Short system prompt.
- **XML mode**: Tools serialized as `<tools>` block in the system prompt with `<tool_call>` format instructions. Free-form output parsed via regex.

We have no data on the practical trade-offs between these modes: how much extra token overhead does XML injection add? Does grammar-constrained native mode slow down generation? Does one mode produce more reliable tool calls than the other?

## Solution

Extend the existing benchmark infrastructure (`streaming-benchmark.ts`) with a new `toolmode-benchmark` that runs identical tool_calling test cases in both modes and reports side-by-side metrics. Accessible both as a CLI script and from a new in-app Benchmark tab.

## Architecture

### Benchmark Runner (shared core)

`server/src/benchmarks/benchmarkRunner.ts` — stateless module exporting:

- `ToolModeCase[]` — 7 test cases (3 existing + 4 new)
- `runToolModeBenchmark(opts)` — async generator yielding `BenchmarkEvent` objects as each test completes
- `ToolModeResult` / `ToolModeReport` — result types

Both the CLI script and the API route consume the same runner. The runner hits llama-server directly at `LLM_BASE_URL` (bypasses the bonobo backend orchestrator).

### Payload Construction

For each test case, two payloads are built from the same prompt and tool set:

**Native mode:**
- `messages`: short system prompt (no tool schemas) + user message
- `body.tools`: array of OpenAI-format tool objects
- Expected `finish_reason`: `"tool_calls"`

**XML mode:**
- `messages`: long system prompt (tool schemas + `<tool_call>` format instructions baked in) + user message
- No `body.tools` field
- Expected `finish_reason`: `"stop"` (tool calls parsed from `<tool_call>` tags in content)

The XML system prompt block replicates the exact format from `systemPrompt.ts` — both the structural template (lines 149-182) and the per-tool JSON formatting via `formatToolForPrompt()` (lines 24-33). The benchmark imports or copies this function to ensure identical token counts to production. The `TOOL_GUIDELINES` block is appended in both modes (matching production behavior where it appears regardless of mode).

### SSE Client

Reuses the existing `streamChat()` pattern from `streaming-benchmark.ts`. Extended with `<tool_call>` XML tag parsing for XML mode (simplified version of `streamInterceptor.ts` logic). Both modes normalize to the same `{ name, arguments }` tool call format.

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

All cases use `temperature: 0` for greedy decoding. Note: speculative decoding (`--spec-type ngram-mod`) can introduce minor variance even at temperature 0. For published comparisons, consider averaging over 2-3 runs. Validators are shared across both modes.

### Tool Definitions

The benchmark uses 5 tools:

- `exec_command`, `read_file`, `write_file` — from existing `TOOL_DEFS`
- `mcp_airis_airis_find` — minimal schema matching production naming (`mcp_` + server + `_` + tool)
- `mcp_crawl4ai_md` — minimal schema matching production MCP tool format

## Metrics Collected

Per test case, per mode:

| Metric | Source | Purpose |
|--------|--------|---------|
| `promptTokens` | `usage.prompt_tokens` | Input token cost (key differentiator) |
| `completionTokens` | `usage.completion_tokens` | Output token cost |
| `ttftMs` | First SSE chunk with any delta - request start | Time to first token (any of: content, tool_calls, reasoning_content) |
| `totalMs` | Last chunk - request start | End-to-end latency |
| `tokensPerSec` | `completionTokens / (totalMs / 1000)` | Generation throughput |
| `passed` | Shared validator | Accuracy (right tool, right args) |
| `toolCallCount` | Parsed tool calls length | Tool call count |
| `finishReason` | SSE `finish_reason` | `"tool_calls"` (native) vs `"stop"` (XML) |

Aggregate metrics: averages, totals, and **deltas** (absolute + percentage) between modes.

## CLI Interface

```bash
# Compare both modes (default)
bun run bench:toolmode

# Run only native mode
bun run bench:native

# Run only XML mode
bun run bench:xml
```

All three are `package.json` scripts pointing to `toolmode-benchmark.ts` with different `--mode` flags.

Results saved to `server/benchmarks/results/toolmode_<model-slug>_<timestamp>.json`. Result JSON includes a `source: "cli" | "api"` field so UI history can distinguish CLI-initiated from in-app runs.

## Backend API

New route file: `server/src/routes/benchmarks.ts`, mounted at `/api/benchmarks`.

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/benchmarks/run` | `POST` | Start benchmark. Body: `{ mode: "native" \| "xml" \| "compare" }`. Returns SSE stream. |
| `/api/benchmarks/results` | `GET` | List saved result files (summary metadata). |
| `/api/benchmarks/results/:filename` | `GET` | Fetch full result JSON. |

### SSE Event Types

```
event: test_start
data: {"name": "Single tool call", "mode": "native", "index": 1, "total": 7}

event: test_result
data: {"name": "Single tool call", "mode": "native", "passed": true, "ttftMs": 245, "promptTokens": 142, "completionTokens": 38, "tokensPerSec": 84.2, "toolCallCount": 1}

event: summary
data: {"mode": "native", "passed": 7, "total": 7, "avgTtftMs": 245, "avgTokensPerSecond": 84.2, "totalPromptTokens": 1015, "totalCompletionTokens": 285}

event: done
data: {"resultFile": "toolmode_Qwen3.5-9B-Q8_0_2026-03-20T14-30-00.json"}

event: error
data: {"message": "LLM error 503: ..."}
```

### Concurrency Guard

Only one benchmark run at a time (single-slot server). A module-level `isRunning` flag rejects concurrent requests with 409 Conflict.

### Abort / Cancellation

The `runToolModeBenchmark()` async generator accepts an `AbortSignal`. The signal is checked between test cases — if aborted, the generator returns early with partial results. The API route handles client disconnect via Hono's `streamSSE` (which detects connection close). Partial runs are saved with a `partial: true` flag in the result JSON so the frontend can distinguish them.

### `--jinja` Server Interaction

The benchmark hits llama-server directly. When the server is started with `--jinja` (required for native tool calling), requests *without* `body.tools` fall back to unconstrained generation — the grammar constraint only activates when `tools` is present in the request body. This means both modes work correctly against the same server instance: native mode gets grammar-constrained output, XML mode gets free-form output. No server restart is needed between modes.

### Partial Run Handling

If the server crashes or a test errors out mid-benchmark, the runner saves whatever results have been collected with `partial: true` and `completedTests: N` fields. The `done` SSE event includes the result file path regardless. The frontend shows partial data with a warning badge.

## Frontend: Benchmark Tab

New tab in the right panel (`RightPanel.tsx`), accessible alongside Knowledge Map and Screenshots.

### Component: `BenchmarkView.tsx`

Three sections:

1. **Run Controls** — Mode selector (segmented control: Native / XML / Compare), "Run Benchmark" button (disabled while running), progress bar showing `index/total` with current test name and pass/fail badges streaming in.

2. **Live Results Table** — Populates in real-time via SSE. In compare mode, shows side-by-side columns with color-coded deltas (green = native better, red = XML better). Columns: Test, Native Prompt Tokens, XML Prompt Tokens, Delta, Native TTFT, XML TTFT, Native t/s, XML t/s, Native Pass, XML Pass.

3. **History** — List of previous runs from `/api/benchmarks/results`. Click to expand/view details. Shows model name, timestamp, mode, and pass rate. No persistent storage beyond the JSON files already written by the runner.

### Styling

Uses existing Mantine 8 components (SegmentedControl, Table, Progress, Badge, Button). CSS module `BenchmarkView.module.css` following the project's existing patterns.

### Service: `benchmarkService.ts`

- `streamBenchmarkRun(mode, signal?)` — SSE client for `/api/benchmarks/run`, returns async iterable of `BenchmarkEvent`. Accepts optional `AbortSignal` for cancellation.
- `fetchBenchmarkResults()` — GET `/api/benchmarks/results`
- `fetchBenchmarkDetail(filename)` — GET `/api/benchmarks/results/:filename`

Types for SSE events (`BenchmarkEvent`, `TestStartEvent`, `TestResultEvent`, `SummaryEvent`, `DoneEvent`) are defined locally in the frontend service file, matching the SSE `data` shapes. This follows the existing pattern in `chatService.ts` where frontend types are defined independently from server types (separate workspaces cannot cross-import).

## File Changes

| File | Type | Description |
|------|------|-------------|
| `server/src/benchmarks/benchmarkRunner.ts` | New | Shared benchmark logic — test cases, runner (async generator), result types |
| `server/src/benchmarks/toolmode-benchmark.ts` | New | CLI wrapper — parses `--mode`, calls runner, prints to console |
| `server/src/routes/benchmarks.ts` | New | API route — SSE streaming run + results listing |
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
- Support for remote presets (Synthetic API)
