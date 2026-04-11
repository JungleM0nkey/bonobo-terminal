/**
 * memoryGraphService.ts — Business logic for the 3D memory graph visualization.
 *
 * Extracted from routes/system.ts to keep route handlers thin.
 * Handles embedding computation, similarity scoring, group classification,
 * and Qdrant memory integration.
 */

import {
  isEmbeddingAvailable,
  embedText,
  embedTexts,
  cosineSimilarity,
} from "./embeddingService.js";
import {
  buildGroups,
  estimateMessagesTokens,
  type MessageGroup,
} from "../chat/contextManager.js";
import { memoryService } from "./memoryService.js";
import type { ChatMessage } from "../../types/index.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GraphNode {
  id: string;
  type: "system" | "user" | "assistant" | "tool" | "memory";
  label: string;
  fullContent: string;
  tokens: number;
  timestamp?: number;
  relevance: number;
  kept: boolean;
  groupIndex: number;
  messageIndex?: number;
}

export interface GraphLink {
  source: string;
  target: string;
  similarity: number;
  type: "similarity" | "sequence" | "memory-link";
}

export interface MemoryGraphResult {
  nodes: GraphNode[];
  links: GraphLink[];
  stats: {
    contextSize: number;
    budgetTotal: number;
    budgetUsed: number;
    messagesTotal: number;
    messagesKept: number;
    embeddingAvailable: boolean;
    memoryAvailable: boolean;
    memoriesCount: number;
  };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SIMILARITY_THRESHOLD = 0.6;
const MEMORY_LINK_THRESHOLD = 0.35;
const RECENCY_KEEP = 4;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extract representative text from a message for embedding. */
function messageText(msg: ChatMessage): string {
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ");
  }
  return "";
}

/** Simulate which groups would be kept by smartTrimMessages logic. */
function simulateKeptStatus(
  groups: MessageGroup[],
  relevanceScores: number[],
  budgetTotal: number,
): boolean[] {
  const kept = new Array(groups.length).fill(true);
  const totalTokens = groups.reduce((sum, g) => sum + g.tokens, 0);
  if (totalTokens <= budgetTotal) return kept;

  // System prompt (group 0) and current turn always kept
  let lastUserIdx = -1;
  for (let i = groups.length - 1; i >= 1; i--) {
    if (groups[i].messages[0].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const currentTurnStart = lastUserIdx > 0 ? lastUserIdx : 1;
  const recencyStart = Math.max(1, currentTurnStart - RECENCY_KEEP);

  // Droppable: groups between system (0) and recency window
  const droppableIndices: number[] = [];
  for (let i = 1; i < recencyStart; i++) {
    droppableIndices.push(i);
  }

  if (droppableIndices.length === 0) return kept;

  // Sort droppable by relevance ascending (drop least relevant first)
  const sorted = [...droppableIndices].sort(
    (a, b) => relevanceScores[a] - relevanceScores[b],
  );

  let runningTokens = totalTokens;
  for (const idx of sorted) {
    if (runningTokens <= budgetTotal) break;
    kept[idx] = false;
    runningTokens -= groups[idx].tokens;
  }

  return kept;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Build the memory graph data structure for the 3D visualization.
 *
 * @param contextBudget  Pre-computed token budget for the prompt. The caller
 *                       resolves this from the active preset / request so that
 *                       this module does not depend on llamaManager.
 */
export async function buildMemoryGraph(
  messages: ChatMessage[],
  contextBudget: number,
  currentMessage?: string,
): Promise<MemoryGraphResult> {
  const budgetTotal = contextBudget;

  // Build logical message groups
  const groups = buildGroups(messages);

  // Track original message indices for scroll-to
  let msgIdx = 0;
  const groupStartIndices: number[] = [];
  for (const g of groups) {
    groupStartIndices.push(msgIdx);
    msgIdx += g.messages.length;
  }

  // Extract representative text per group (first 500 chars)
  const groupTexts = groups.map((g) =>
    g.messages.map((m) => messageText(m)).join(" ").slice(0, 500),
  );

  // Embed all group texts + current message in parallel
  const [embeddingAvailable, memoryAvailable] = await Promise.all([
    isEmbeddingAvailable(),
    memoryService.isAvailable(),
  ]);

  let userEmbedding: number[] | null = null;
  let groupEmbeddings: (number[] | null)[] = new Array(groups.length).fill(null);

  if (embeddingAvailable) {
    const embedPromises: Promise<unknown>[] = [embedTexts(groupTexts)];
    if (currentMessage) {
      embedPromises.push(embedText(currentMessage));
    }
    const results = await Promise.all(embedPromises);
    groupEmbeddings = results[0] as (number[] | null)[];
    if (currentMessage && results.length > 1) {
      userEmbedding = results[1] as number[] | null;
    }
  }

  // Compute per-group relevance to current message
  const relevanceScores = groups.map((_, i) => {
    if (!userEmbedding || !groupEmbeddings[i]) return 0;
    return cosineSimilarity(userEmbedding, groupEmbeddings[i]!);
  });

  // Simulate smart-trim kept/dropped status
  const totalTokens = estimateMessagesTokens(messages);
  const budgetUsed = Math.min(totalTokens, budgetTotal);
  const keptStatus = simulateKeptStatus(groups, relevanceScores, budgetTotal);

  // Build nodes
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const firstMsg = g.messages[0];
    const role = firstMsg.role as GraphNode["type"];
    const text = groupTexts[i];
    const preview = text.slice(0, 80) || `(${role})`;

    nodes.push({
      id: `group-${i}`,
      type: role === "tool" ? "tool" : role,
      label: preview,
      fullContent: text.slice(0, 2000),
      tokens: g.tokens,
      relevance: relevanceScores[i],
      kept: keptStatus[i],
      groupIndex: i,
      messageIndex: groupStartIndices[i],
    });
  }

  // Sequence links (chronological order)
  for (let i = 1; i < nodes.length; i++) {
    links.push({
      source: nodes[i - 1].id,
      target: nodes[i].id,
      similarity: 0,
      type: "sequence",
    });
  }

  // Similarity links (pairwise cosine > threshold)
  if (embeddingAvailable) {
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 2; j < groups.length; j++) {
        if (!groupEmbeddings[i] || !groupEmbeddings[j]) continue;
        const sim = cosineSimilarity(groupEmbeddings[i]!, groupEmbeddings[j]!);
        if (sim > SIMILARITY_THRESHOLD) {
          links.push({
            source: `group-${i}`,
            target: `group-${j}`,
            similarity: sim,
            type: "similarity",
          });
        }
      }
    }
  }

  // Qdrant memories
  let memoriesCount = 0;
  if (memoryAvailable) {
    try {
      const memories = await memoryService.listRecent(20);
      memoriesCount = memories.length;

      // Embed memory texts for similarity to conversation
      const memTexts = memories.map((m) => m.content.slice(0, 500));
      let memEmbeddings: (number[] | null)[] = [];
      if (embeddingAvailable && memTexts.length > 0) {
        memEmbeddings = await embedTexts(memTexts);
      }

      for (let mi = 0; mi < memories.length; mi++) {
        const mem = memories[mi];
        const memId = `memory-${mi}`;
        const memRelevance =
          userEmbedding && memEmbeddings[mi]
            ? cosineSimilarity(userEmbedding, memEmbeddings[mi]!)
            : 0;

        // Estimate tokens from content length (~4 chars/token) for visual sizing
        const memTokens = Math.max(20, Math.round(mem.content.length / 4));

        nodes.push({
          id: memId,
          type: "memory",
          label: mem.content.slice(0, 80),
          fullContent: mem.content.slice(0, 2000),
          tokens: memTokens,
          relevance: memRelevance,
          kept: true,
          groupIndex: -1,
        });

        // Link memories to most similar conversation groups (lower threshold than inter-message)
        if (embeddingAvailable && memEmbeddings[mi]) {
          let bestSim = 0;
          let bestGroup = -1;
          for (let gi = 0; gi < groups.length; gi++) {
            if (!groupEmbeddings[gi]) continue;
            const sim = cosineSimilarity(memEmbeddings[mi]!, groupEmbeddings[gi]!);
            if (sim > MEMORY_LINK_THRESHOLD) {
              links.push({
                source: memId,
                target: `group-${gi}`,
                similarity: sim,
                type: "memory-link",
              });
            }
            if (sim > bestSim) {
              bestSim = sim;
              bestGroup = gi;
            }
          }
          // Guarantee at least one link so memory nodes don't scatter into the void
          if (bestGroup >= 0 && bestSim <= MEMORY_LINK_THRESHOLD) {
            links.push({
              source: memId,
              target: `group-${bestGroup}`,
              similarity: bestSim,
              type: "memory-link",
            });
          }
        }
      }
    } catch {
      // Memory service unavailable — continue without memories
    }
  }

  return {
    nodes,
    links,
    stats: {
      contextSize: budgetTotal,
      budgetTotal,
      budgetUsed,
      messagesTotal: messages.length,
      messagesKept: keptStatus.filter(Boolean).length,
      embeddingAvailable,
      memoryAvailable,
      memoriesCount,
    },
  };
}
