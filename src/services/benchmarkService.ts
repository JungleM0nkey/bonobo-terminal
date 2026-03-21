import { apiFetch } from "./api";

// ---------------------------------------------------------------------------
// Types — mirrors server/src/benchmarks/benchmarkTypes.ts (keep in sync)
// ---------------------------------------------------------------------------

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

export interface ModeSummary {
  passed: number;
  total: number;
  avgTtftMs: number;
  avgTokensPerSecond: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
}

export interface BenchmarkResultSummary {
  filename: string;
  model: string;
  params: string;
  timestamp: string | null;
  mode: string;
  source: string;
  partial: boolean;
  completedTests: number;
  summary: {
    native?: ModeSummary;
    xml?: ModeSummary;
  };
}

// ---------------------------------------------------------------------------
// SSE streaming client — follows chatService.ts readSSEStream pattern
// ---------------------------------------------------------------------------

export async function streamBenchmarkRun(
  mode: BenchmarkMode,
  onEvent: (event: BenchmarkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch("/api/benchmarks/run", {
    method: "POST",
    body: JSON.stringify({ mode }),
    signal,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => response.statusText);
    throw new Error(`Benchmark request failed: ${response.status} ${text}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("No response body");
  }

  const decoder = new TextDecoder();
  let buffer = "";
  /** Client-side stale detection: if no chunk arrives in 120s, treat as dead stream. */
  const STALE_TIMEOUT_MS = 120_000;

  try {
    while (true) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      let staleTimerId: ReturnType<typeof setTimeout>;
      const staleTimer = new Promise<never>((_, reject) => {
        staleTimerId = setTimeout(
          () => reject(new Error("No data from server for 120s — stream may be dead")),
          STALE_TIMEOUT_MS,
        );
      });
      try {
        readResult = await Promise.race([reader.read(), staleTimer]);
      } catch (staleErr) {
        throw staleErr instanceof Error ? staleErr : new Error(String(staleErr));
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
        if (data === "[DONE]") return;

        try {
          const parsed = JSON.parse(data) as BenchmarkEvent;
          onEvent(parsed);
        } catch (e) {
          console.debug("[benchmarkService] malformed SSE JSON:", e);
        }
      }
    }
  } catch (err) {
    if (signal?.aborted) return;
    throw err;
  } finally {
    // Always release the reader to free the underlying HTTP connection.
    reader.cancel().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// REST endpoints
// ---------------------------------------------------------------------------

export async function fetchBenchmarkResults(): Promise<BenchmarkResultSummary[]> {
  const response = await apiFetch("/api/benchmarks/results");
  if (!response.ok) {
    throw new Error(`Failed to fetch benchmark results: ${response.status}`);
  }
  return response.json();
}

export async function deleteBenchmarkResult(filename: string): Promise<void> {
  const response = await apiFetch(`/api/benchmarks/results/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(`Failed to delete benchmark result: ${response.status}`);
  }
}

export async function fetchBenchmarkDetail(filename: string): Promise<unknown> {
  const response = await apiFetch(`/api/benchmarks/results/${encodeURIComponent(filename)}`);
  if (!response.ok) {
    throw new Error(`Failed to fetch benchmark detail: ${response.status}`);
  }
  return response.json();
}
