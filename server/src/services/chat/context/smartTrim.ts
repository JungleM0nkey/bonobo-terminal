/**
 * Embedding-relevance-based smart trimming with optional summarisation of
 * dropped groups. Async — touches embeddings + the secondary summariser LLM.
 */

import type { ChatMessage } from "../../../types/index.js";
import {
  embedText,
  embedTexts,
  cosineSimilarity,
} from "../../knowledge/embeddingService.js";
import { summarizeMessages } from "../../summarizer/index.js";
import { estimateMessagesTokens } from "./tokenEstimator.js";
import { truncateToolResults } from "./truncate.js";
import {
  buildGroups,
  trimMessages,
  type MessageGroup,
} from "./messageGrouping.js";

/**
 * Smart trim: uses embedding-based relevance scoring and optional summarization
 * to preserve the most relevant context when the history exceeds the token budget.
 *
 * Strategy:
 * 1. Always keep the system prompt + last 4 conversational groups (recency)
 * 2. Score older groups by cosine similarity to current user message
 * 3. Drop least-relevant groups first (instead of oldest-first)
 * 4. Optionally summarize dropped groups via melmbox secondary LLM
 * 5. Falls back to basic oldest-first trimming if embeddings are unavailable
 */
export async function smartTrimMessages(
  messages: ChatMessage[],
  maxTokens: number,
  userMessage: string,
): Promise<ChatMessage[]> {
  if (messages.length === 0) return messages;

  let currentTokens = estimateMessagesTokens(messages);
  if (currentTokens <= maxTokens) return messages;

  const groups = buildGroups(messages);
  if (groups.length <= 1) return truncateToolResults(messages, maxTokens);

  const systemGroup = groups[0];

  // Find the last user message group (current turn start)
  let lastUserGroupIdx = -1;
  for (let i = groups.length - 1; i >= 1; i--) {
    if (groups[i].messages[0].role === "user") {
      lastUserGroupIdx = i;
      break;
    }
  }

  const currentTurnStart = lastUserGroupIdx > 0 ? lastUserGroupIdx : 1;

  // Always keep last RECENCY_KEEP groups before current turn
  const RECENCY_KEEP = 4;
  const recencyStart = Math.max(1, currentTurnStart - RECENCY_KEEP);

  const droppableGroups = groups.slice(1, recencyStart);
  const recencyGroups = groups.slice(recencyStart, currentTurnStart);
  const currentGroups = groups.slice(currentTurnStart);

  if (droppableGroups.length === 0) {
    // Nothing to score — fall back to basic trimming
    return trimMessages(messages, maxTokens);
  }

  // Try embedding-based relevance scoring
  const userEmbedding = await embedText(userMessage);

  let sortedDroppable: MessageGroup[];

  if (userEmbedding) {
    // Extract representative text from each group (truncated for embedding)
    const groupTexts = droppableGroups.map((g) =>
      g.messages
        .map((m) => {
          if (typeof m.content === "string") return m.content;
          if (Array.isArray(m.content)) {
            return m.content
              .filter((p): p is { type: "text"; text: string } => p.type === "text")
              .map((p) => p.text)
              .join(" ");
          }
          return "";
        })
        .join(" ")
        .slice(0, 500),
    );

    // Batch embed all group texts in a single request
    const groupEmbeddings = await embedTexts(groupTexts);

    // Score by cosine similarity to current user message
    const scored = droppableGroups.map((group, i) => ({
      group,
      score: groupEmbeddings[i]
        ? cosineSimilarity(userEmbedding, groupEmbeddings[i]!)
        : 0,
    }));

    // Sort ascending: least relevant dropped first
    scored.sort((a, b) => a.score - b.score);
    sortedDroppable = scored.map((s) => s.group);
  } else {
    // No embeddings available — oldest first (current behavior)
    sortedDroppable = [...droppableGroups];
  }

  // Progressively drop least-relevant groups until within budget.
  // `kept` is in relevance order (for dropping), but we must restore
  // chronological order before assembling the message array.
  const keptSet = new Set(sortedDroppable);

  for (const group of sortedDroppable) {
    keptSet.delete(group); // drop least relevant first

    // Restore chronological order: filter droppableGroups (which is in original order)
    const keptInOrder = droppableGroups.filter((g) => keptSet.has(g));

    const candidate = [
      ...systemGroup.messages,
      ...keptInOrder.flatMap((g) => g.messages),
      ...recencyGroups.flatMap((g) => g.messages),
      ...currentGroups.flatMap((g) => g.messages),
    ];
    currentTokens = estimateMessagesTokens(candidate);

    if (currentTokens <= maxTokens) {
      // Try summarizing dropped groups (in chronological order) instead of losing them
      const droppedMessages = droppableGroups
        .filter((g) => !keptSet.has(g))
        .flatMap((g) => g.messages);

      if (droppedMessages.length >= 4) {
        const summary = await summarizeMessages(droppedMessages);
        if (summary) {
          const summaryMsg: ChatMessage = {
            role: "system",
            content: `[Previous conversation summary]\n${summary}`,
          };
          const withSummary = [
            ...systemGroup.messages,
            summaryMsg,
            ...keptInOrder.flatMap((g) => g.messages),
            ...recencyGroups.flatMap((g) => g.messages),
            ...currentGroups.flatMap((g) => g.messages),
          ];
          if (estimateMessagesTokens(withSummary) <= maxTokens) {
            return withSummary;
          }
        }
      }

      return candidate;
    }
  }

  // All droppable groups removed — try with recency + current only
  const minimal = [
    ...systemGroup.messages,
    ...recencyGroups.flatMap((g) => g.messages),
    ...currentGroups.flatMap((g) => g.messages),
  ];

  return truncateToolResults(minimal, maxTokens);
}
