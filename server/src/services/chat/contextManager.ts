/**
 * Context window management — estimate tokens, trim messages, truncate content.
 *
 * Prevents prompt bloat by enforcing token budgets on message history
 * and tool result content before sending to the LLM.
 */

import type { ChatMessage } from "../../types/index.js";
import { embedText, embedTexts, cosineSimilarity } from "../knowledge/embeddingService.js";
import { summarizeMessages } from "../summarizerService.js";

/** Rough token estimate — blends between 3.5 (English/JSON) and 1.5 (CJK-heavy). */
export function estimateTokens(text: string): number {
  // Count non-ASCII chars (CJK, emoji, etc.) — these tend toward 1-2 chars/token
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAscii++;
  }
  const ratio = nonAscii / (text.length || 1);
  const charsPerToken = 3.5 - ratio * 2.0;
  return Math.ceil(text.length / charsPerToken);
}

/** Estimate total tokens for a messages array. */
export function estimateMessagesTokens(messages: ChatMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    // Role overhead (~4 tokens for role + formatting)
    total += 4;
    if (typeof msg.content === "string") {
      total += estimateTokens(msg.content);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "text") {
          total += estimateTokens(part.text);
        } else if (part.type === "image_url") {
          total += 85; // rough estimate for image token overhead
        }
      }
    }
    if (msg.tool_calls) {
      total += estimateTokens(JSON.stringify(msg.tool_calls));
    }
  }
  return total;
}

/**
 * Truncate text content preserving both head and tail (60/40 split by default).
 * Snaps to line boundaries so output is never mid-line.
 *
 * @param tailWeight — fraction of budget allocated to the tail (0-0.5, default 0.4)
 */
export function truncateContent(
  content: string,
  maxChars: number = 8000,
  tailWeight: number = 0.4,
): string {
  if (content.length <= maxChars) return content;

  const lines = content.split("\n");
  const headBudget = Math.floor(maxChars * (1 - tailWeight));
  const tailBudget = maxChars - headBudget;

  // Build head: first N lines that fit in headBudget
  const headLines: string[] = [];
  let headChars = 0;
  for (const line of lines) {
    const lineLen = line.length + 1; // +1 for newline
    if (headChars + lineLen > headBudget) break;
    headLines.push(line);
    headChars += lineLen;
  }

  // Build tail: last N lines that fit in tailBudget
  const tailLines: string[] = [];
  let tailChars = 0;
  for (let i = lines.length - 1; i >= headLines.length; i--) {
    const lineLen = lines[i].length + 1;
    if (tailChars + lineLen > tailBudget) break;
    tailLines.unshift(lines[i]);
    tailChars += lineLen;
  }

  const skippedLines = lines.length - headLines.length - tailLines.length;
  const skippedChars = content.length - headChars - tailChars;
  const skippedKB = (skippedChars / 1024).toFixed(1);

  const separator = `\n\n[... ${skippedLines} lines / ${skippedKB}KB omitted — showing first ${headLines.length} + last ${tailLines.length} lines ...]\n\n`;

  return headLines.join("\n") + separator + tailLines.join("\n");
}

/**
 * Compute the prompt token budget: contextSize - maxCompletionTokens - overhead.
 */
export function computePromptBudget(
  contextSize: number,
  maxCompletionTokens: number,
): number {
  const overhead = 200; // chat template special tokens, role markers
  return Math.max(contextSize - maxCompletionTokens - overhead, 1024);
}

// ---------------------------------------------------------------------------
// Message group types for safe trimming
// ---------------------------------------------------------------------------

/**
 * A logical message group that must be kept or removed atomically.
 *
 * Examples:
 * - A standalone user message: [user]
 * - An assistant response: [assistant]
 * - A tool call round: [assistant(tool_calls), tool, tool, ...]
 */
export interface MessageGroup {
  messages: ChatMessage[];
  tokens: number;
}

/**
 * Split a message array into logical groups that can be safely trimmed.
 * Tool result messages are always grouped with their preceding assistant message.
 */
export function buildGroups(messages: ChatMessage[]): MessageGroup[] {
  const groups: MessageGroup[] = [];
  let current: ChatMessage[] = [];

  for (const msg of messages) {
    if (msg.role === "tool") {
      // Tool results attach to the current group (their assistant parent)
      current.push(msg);
    } else {
      // Flush previous group
      if (current.length > 0) {
        groups.push({
          messages: current,
          tokens: estimateMessagesTokens(current),
        });
      }
      current = [msg];
    }
  }
  // Flush last group
  if (current.length > 0) {
    groups.push({
      messages: current,
      tokens: estimateMessagesTokens(current),
    });
  }

  return groups;
}

/**
 * Trim message history to fit within a token budget.
 *
 * Strategy:
 * 1. Always keep the system prompt (first group)
 * 2. Always keep the current turn (last user message + subsequent messages)
 * 3. Trim oldest conversation groups first (preserving assistant+tool pairs)
 * 4. If still over budget, truncate large tool result contents
 */
export function trimMessages(
  messages: ChatMessage[],
  maxTokens: number,
): ChatMessage[] {
  if (messages.length === 0) return messages;

  let currentTokens = estimateMessagesTokens(messages);
  if (currentTokens <= maxTokens) return messages;

  // Build logical groups
  const groups = buildGroups(messages);
  if (groups.length <= 1) return truncateToolResults(messages, maxTokens);

  // System prompt is always the first group
  const systemGroup = groups[0];

  // Find the last user message group (current turn start)
  let lastUserGroupIdx = -1;
  for (let i = groups.length - 1; i >= 1; i--) {
    if (groups[i].messages[0].role === "user") {
      lastUserGroupIdx = i;
      break;
    }
  }

  // Current turn: from last user group to end; old history: between system and current turn
  const currentTurnStart = lastUserGroupIdx > 0 ? lastUserGroupIdx : 1;
  const oldGroups = groups.slice(1, currentTurnStart);
  const currentGroups = groups.slice(currentTurnStart);

  // Progressively remove oldest groups
  const trimmed = [...oldGroups];
  while (trimmed.length > 0) {
    trimmed.shift();
    const candidate = [
      ...systemGroup.messages,
      ...trimmed.flatMap((g) => g.messages),
      ...currentGroups.flatMap((g) => g.messages),
    ];
    currentTokens = estimateMessagesTokens(candidate);
    if (currentTokens <= maxTokens) {
      return candidate;
    }
  }

  // All old history removed — try truncating tool results in remaining messages
  const minimal = [
    ...systemGroup.messages,
    ...currentGroups.flatMap((g) => g.messages),
  ];
  return truncateToolResults(minimal, maxTokens);
}

/**
 * Truncate large tool result content within messages to fit token budget.
 */
function truncateToolResults(
  messages: ChatMessage[],
  maxTokens: number,
): ChatMessage[] {
  const result = messages.map((msg) => ({ ...msg }));
  let currentTokens = estimateMessagesTokens(result);

  if (currentTokens <= maxTokens) return result;

  // Find tool messages with large content, truncate from largest first
  const toolMsgs = result
    .map((msg, idx) => ({ msg, idx }))
    .filter(
      ({ msg }) =>
        msg.role === "tool" &&
        typeof msg.content === "string" &&
        msg.content.length > 1000,
    )
    .sort(
      (a, b) =>
        (b.msg.content as string).length - (a.msg.content as string).length,
    );

  for (const { idx } of toolMsgs) {
    if (currentTokens <= maxTokens) break;
    // Progressively shrink: try 4000, then 2000, then 1000 chars
    for (const limit of [4000, 2000, 1000]) {
      const current = result[idx].content as string;
      if (current.length > limit) {
        result[idx] = { ...result[idx], content: truncateContent(current, limit) };
        currentTokens = estimateMessagesTokens(result);
        if (currentTokens <= maxTokens) break;
      }
    }
  }

  return result;
}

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

/** Keywords suggesting the user is asking about code/files (word-boundary matching). */
const CODE_RELATED_PATTERN =
  /\b(code|file|function|class|import|error|bug|fix|refactor|implement|compile|debug|module|component|package|library|framework|endpoint|schema|database|migration|deploy|config|interface|struct)\b/i;

/**
 * Check if a user message is code-related (for conditional repomap inclusion).
 */
export function isCodeRelated(message: string): boolean {
  return CODE_RELATED_PATTERN.test(message);
}
