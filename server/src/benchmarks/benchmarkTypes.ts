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
