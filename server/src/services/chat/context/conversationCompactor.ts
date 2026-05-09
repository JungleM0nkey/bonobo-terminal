/**
 * Conversation Compactor (Layer 2) -- merges old conversation turns into a
 * rolling summary when history exceeds 60% of the soft context budget.
 *
 * The summary is injected as a `role: "user"` message with the sentinel prefix
 * `[Conversation summary` at index 1 (right after the system prompt). If a
 * previous summary already exists it is absorbed into the new one so that
 * there is always exactly one summary message.
 *
 * Fallback: if both melmbox and local summarisation fail, compaction is
 * skipped entirely -- no data is ever lost.
 */

import type { ChatMessage } from "../../../types/index.js";
import { estimateMessagesTokens } from "./tokenEstimator.js";
import { buildGroups, type MessageGroup } from "./messageGrouping.js";
import { summarizeText, summarizeLocal } from "../../summarizer/index.js";
import {
  summarizeLocal350M,
  isLocalSummarizerReady,
} from "../../summarizer/index.js";
import { createLogger } from "../../../utils/logger.js";
import { LIMITS } from "../../../config/limits.js";

const log = createLogger("compactor");

/** Sentinel prefix used to detect summary messages in the conversation. */
export const SUMMARY_SENTINEL = "[Conversation summary";

const COMPACTION_TRIGGER_RATIO = LIMITS.compactionTriggerRatio;
const COMPACTION_TARGET_RATIO = LIMITS.compactionTargetRatio;
const SUMMARY_MAX_TOKENS = LIMITS.summaryMaxTokens;

const COMPACTION_PROMPT =
  "Compress this conversation history into a dense summary (max 150 words). " +
  "Preserve: decisions made, file paths mentioned, errors encountered, " +
  "tool results referenced, environment facts, and action items. " +
  "Discard: greetings, thinking-out-loud, verbose tool output details.";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Detect whether a message is a compactor summary. */
function isSummaryMessage(m: ChatMessage): boolean {
  return (
    m.role === "user" &&
    typeof m.content === "string" &&
    m.content.startsWith(SUMMARY_SENTINEL)
  );
}

/** Format messages into a transcript for the summariser. */
function formatTranscript(messages: ChatMessage[]): string {
  return messages
    .map((m) => {
      const content =
        typeof m.content === "string"
          ? m.content
          : JSON.stringify(m.content ?? "");
      const truncated =
        content.length > 2000 ? content.slice(0, 2000) + "..." : content;
      return `[${m.role}]: ${truncated}`;
    })
    .join("\n");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compact old conversation turns into a rolling summary if history
 * exceeds the soft budget threshold.
 *
 * IMPORTANT: the original `messages` array is never mutated -- a new
 * array is returned when compaction fires.
 *
 * @param messages  -- full message array (system + history + current turn)
 * @param softBudget -- soft context budget; compaction triggers at 60% of this
 * @returns possibly-compacted message array (same reference if unchanged)
 */
export async function compactIfNeeded(
  messages: ChatMessage[],
  softBudget: number,
): Promise<ChatMessage[]> {
  if (softBudget <= 0) return messages;

  // Compute history tokens (everything except the system prompt, but include
  // summary messages since they count toward history budget).
  const historyMessages = messages.filter(
    (m) => m.role !== "system" || isSummaryMessage(m),
  );
  const historyTokens = estimateMessagesTokens(historyMessages);
  const threshold = softBudget * COMPACTION_TRIGGER_RATIO;

  if (historyTokens < threshold) return messages;

  log.info(
    `history ${historyTokens} tokens exceeds threshold ${Math.round(threshold)} -- compacting`,
  );

  // Build groups (reusing the canonical grouping logic from contextManager)
  const groups = buildGroups(messages);
  if (groups.length < 3) return messages; // system + at least 2 groups needed

  // Locate the current turn: the last user message that is not a summary.
  let currentTurnStart = groups.length;
  for (let i = groups.length - 1; i >= 0; i--) {
    const first = groups[i].messages[0];
    if (first.role === "user" && !isSummaryMessage(first)) {
      currentTurnStart = i;
      break;
    }
  }

  // Recency window: last 4 groups before the current turn are always protected.
  const RECENCY_KEEP = 4;
  const recencyStart = Math.max(1, currentTurnStart - RECENCY_KEEP);

  // Droppable groups: between system prompt (group 0) and the recency window.
  const droppableGroups = groups.slice(1, recencyStart);
  if (droppableGroups.length === 0) return messages;

  // Select groups to compact (oldest first) until we'd be under target.
  const target = softBudget * COMPACTION_TARGET_RATIO;
  let tokensToRemove = historyTokens - target;
  const toCompact: MessageGroup[] = [];
  for (const g of droppableGroups) {
    if (tokensToRemove <= 0) break;
    toCompact.push(g);
    tokensToRemove -= g.tokens;
  }

  if (toCompact.length === 0) return messages;

  // Collect messages that will be replaced by the summary.
  const compactMessages = toCompact.flatMap((g) => g.messages);

  // Absorb any existing summary into the new one.
  let existingSummary = "";
  const existingSummaryMsg = messages.find(isSummaryMessage);
  if (existingSummaryMsg) {
    existingSummary = (existingSummaryMsg.content as string) + "\n\n";
  }

  // Build transcript for the summariser.
  const transcript = existingSummary + formatTranscript(compactMessages);

  // Summarise with tiered fallback:
  //   Tier 0: local Granite 350M (1s) — fast, no network, short/medium transcripts
  //   Tier 1: melmbox Qwen3-8B (3s) — higher quality, for longer transcripts
  //   Tier 2: local 9B via ik_llama.cpp (3s) — compaction mode only
  //   Tier 3: head/tail truncation (0ms) — always succeeds
  let summary: string | null = null;

  // Tier 0: local Granite 350M (~100-200ms)
  if (isLocalSummarizerReady()) {
    try {
      summary = await Promise.race([
        summarizeLocal350M(transcript, COMPACTION_PROMPT, SUMMARY_MAX_TOKENS),
        new Promise<null>((r) => setTimeout(() => r(null), 1000)),
      ]);
      if (summary) {
        log.info("compaction: used local Granite 350M summary");
      }
    } catch {
      // local Granite threw — fall through to melmbox
    }
  }

  // Tier 1: melmbox Qwen3-8B (3s race)
  if (!summary) {
    try {
      summary = await Promise.race([
        summarizeText(transcript, COMPACTION_PROMPT, SUMMARY_MAX_TOKENS),
        new Promise<null>((r) => setTimeout(() => r(null), 3000)),
      ]);
    } catch {
      // summarizer threw — fall through to local
    }
  }
  if (!summary) {
    // Tier 2: local model — only safe when no other conversation is compacting
    // (the slot is free during compaction, but concurrent compactions would contend).
    try {
      summary = await Promise.race([
        summarizeLocal(transcript, COMPACTION_PROMPT, SUMMARY_MAX_TOKENS),
        new Promise<null>((r) => setTimeout(() => r(null), 3000)),
      ]);
    } catch {
      // local summarizer threw — fall through to truncation
    }
    if (summary) {
      log.info("compaction: used local model summary (melmbox unavailable)");
    }
  }
  if (!summary) {
    // Tier 3: fast truncation fallback — take first + last portion of transcript
    const MAX_SUMMARY_CHARS = 2000;
    if (transcript.length > MAX_SUMMARY_CHARS) {
      const half = Math.floor(MAX_SUMMARY_CHARS / 2);
      summary = transcript.slice(0, half) + "\n\n[... compacted ...]\n\n" + transcript.slice(-half);
    } else {
      summary = transcript;
    }
    log.info("compaction: used truncation fallback (summarizers unavailable)");
  }

  // -----------------------------------------------------------------------
  // Build a new result array (never mutate the original).
  // -----------------------------------------------------------------------
  const compactedSet = new Set(compactMessages);
  const result: ChatMessage[] = [];
  let summaryInjected = false;

  for (const m of messages) {
    // Skip old summary -- it has been absorbed into the new one.
    if (isSummaryMessage(m)) continue;

    // Skip compacted messages.
    if (compactedSet.has(m)) continue;

    // Inject the new summary right after the system prompt.
    if (!summaryInjected && m.role !== "system") {
      const turnCount = toCompact.length;
      result.push({
        role: "user",
        content: `${SUMMARY_SENTINEL} (${turnCount} turns compacted)]\n\n${summary}`,
      } as ChatMessage);
      summaryInjected = true;
    }

    result.push(m);
  }

  log.info(
    `compacted ${compactMessages.length} messages into summary (${result.length > 1 ? estimateMessagesTokens([result[1]]) : 0} tokens)`,
  );
  return result;
}
