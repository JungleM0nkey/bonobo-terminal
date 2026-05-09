/**
 * loop/compressAndTrimContext.ts
 *
 * Three-layer progressive context compression pipeline run before each LLM round:
 *   Layer 1 — ageToolResults: compress stale tool outputs via Granite 350M
 *   Layer 2 — compactIfNeeded: rolling summary when over soft budget
 *   Layer 3 — smartTrimMessages: embedding-based relevance trim (fallback: oldest-first)
 */

import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import {
  trimMessages,
  smartTrimMessages,
  estimateMessagesTokens,
  computePromptBudget,
  ageToolResults,
  compactIfNeeded,
} from "../context/index.js";
import { llamaManager } from "../../llama/index.js";
import { setCompactionMode } from "../shared/compactionFlag.js";
import type { ModelPreset } from "../../../config/modelPresets.js";
import type { ChatMessage } from "../../../types/index.js";
import { startRequest, recordTrim } from "../../telemetryCollector.js";
import { DEFAULT_CONTEXT_SIZE } from "../shared/orchestratorConstants.js";

const log = createLogger("orchestrator");

export interface CompressAndTrimParams {
  messages: ChatMessage[];
  roundStartIndex: number;
  isLocalRequest: boolean;
  softBudget: number;
  preset: ModelPreset | null;
  effectiveMaxTokens: number;
  userMessage: string;
  roundNumber: number;
  reqTelemetry: ReturnType<typeof startRequest>;
  conversationId: string;
}

export interface CompressAndTrimResult {
  messages: ChatMessage[];
  toolResultsAged: number;
  compactionFired: boolean;
}

/**
 * Wrap one compression layer with consistent logging-and-recovery semantics.
 * If the layer throws, log a warning and return `fallback` so subsequent
 * layers can still run.
 */
async function runLayer<T>(
  name: string,
  fn: () => Promise<T>,
  fallback: T,
  conversationId: string,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    log.warn(`${name} failed, proceeding with fallback: ${getErrorMessage(err)}`, conversationId);
    return fallback;
  }
}

/**
 * Run the three-layer progressive compression pipeline before each LLM round.
 */
export async function compressAndTrimContext(params: CompressAndTrimParams): Promise<CompressAndTrimResult> {
  const {
    roundStartIndex,
    isLocalRequest,
    softBudget,
    preset,
    effectiveMaxTokens,
    userMessage,
    roundNumber,
    reqTelemetry,
    conversationId,
  } = params;
  let messages = params.messages;
  let toolResultsAged = 0;
  let compactionFired = false;

  if (isLocalRequest) {
    setCompactionMode(true);
    try {
      // --- Layer 1: ageToolResults ---
      const compressedBefore = messages.filter(m =>
        m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
      ).length;
      const layer1 = await runLayer(
        "ageToolResults (Layer 1)",
        async () => {
          const aged = await ageToolResults(messages, roundStartIndex);
          const after = aged.filter(m =>
            m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
          ).length;
          return { messages: aged, count: after - compressedBefore };
        },
        { messages, count: 0 },
        conversationId,
      );
      messages = layer1.messages;
      toolResultsAged = layer1.count;

      // --- Layer 2: compactIfNeeded (rolling summary) ---
      if (softBudget > 0) {
        const layer2 = await runLayer(
          "compactIfNeeded (Layer 2)",
          async () => {
            const before = messages;
            const after = await compactIfNeeded(messages, softBudget);
            return { messages: after, fired: after !== before };
          },
          { messages, fired: false },
          conversationId,
        );
        messages = layer2.messages;
        compactionFired = layer2.fired;
      }
    } finally {
      setCompactionMode(false);
      llamaManager.markChunkReceived();
    }
  }

  // --- Single funnel for token-budget computation ---
  const budget = computePromptBudget(
    preset?.contextSize ?? DEFAULT_CONTEXT_SIZE,
    effectiveMaxTokens,
  );
  const tokensBefore = estimateMessagesTokens(messages);
  const msgCountBefore = messages.length;

  // --- Layer 3: smartTrimMessages (fallback: basic trimMessages) ---
  const layer3 = await runLayer<{ messages: ChatMessage[]; method: "smart" | "basic" }>(
    "smartTrimMessages (Layer 3)",
    async () => ({
      messages: await smartTrimMessages(messages, budget, userMessage),
      method: "smart",
    }),
    { messages: trimMessages(messages, budget), method: "basic" },
    conversationId,
  );
  messages = layer3.messages;
  const tokensAfter = estimateMessagesTokens(messages);
  const msgCountAfter = messages.length;

  // --- Telemetry: record unconditionally on round 1 with explicit method ---
  if (roundNumber === 1) {
    const method: "smart" | "basic" | "none" =
      layer3.method === "basic"
        ? "basic"
        : tokensBefore > budget
          ? "smart"
          : "none";
    recordTrim(reqTelemetry, {
      method,
      tokensBefore,
      tokensAfter,
      budget,
      messagesTotal: msgCountBefore,
      messagesKept: msgCountAfter,
      messagesDropped: msgCountBefore - msgCountAfter,
      summarizationUsed: false,
      toolResultsAged,
      compactionFired,
    });
  }

  return { messages, toolResultsAged, compactionFired };
}
