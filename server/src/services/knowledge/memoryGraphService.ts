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
} from "../chat/context/index.js";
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
  /** For assistant nodes: wall-clock duration and tool-round count for the turn. */
  generationMs?: number;
  stepCount?: number;
  /** Assistant nodes: model name + HF avatar key captured at creation time, so
   *  the sidebar can render <ModelAvatar> + a "which model answered" label
   *  without joining back through conversation state. */
  model?: string;
  modelAvatarAuthor?: string | null;
  /** Assistant nodes: completion-token count and average tokens/sec for the
   *  turn (sourced from the SSE `usage` event, persisted in Dexie). */
  tokensTotal?: number;
  tokensPerSec?: number;
  /** Assistant nodes: per-tool-round usage breakdown (multi-round turns only). */
  roundUsage?: Array<{
    round: number;
    promptTokens: number;
    completionTokens: number;
    ms: number;
  }>;
  /** Memory nodes only: the Qdrant point ID used to resolve the full body via
   *  GET /api/system/memory/:id. Same as `id` today, but kept as a separate
   *  field so the frontend doesn't conflate "graph node identifier" with
   *  "backend lookup key". */
  pointId?: string;
}

export interface GraphLink {
  source: string;
  target: string;
  similarity: number;
  type: "similarity" | "sequence" | "memory-link";
  /** Populated on the sequence link feeding an assistant node so the 3D view
   *  can show prompt-generation timing without a node lookup. */
  generationMs?: number;
  stepCount?: number;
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

    // For assistant groups, surface client-reported turn timing on the node.
    // The assistant message is typically the first in its group; if a later
    // message in the group carries timing, fall back to that.
    let generationMs: number | undefined;
    let stepCount: number | undefined;
    let model: string | undefined;
    let modelAvatarAuthor: string | null | undefined;
    let tokensTotal: number | undefined;
    let tokensPerSec: number | undefined;
    let roundUsage: GraphNode["roundUsage"];
    let nodeTimestamp: number | undefined = firstMsg.timestamp;
    if (role === "assistant") {
      for (const m of g.messages) {
        if (m.generationMs !== undefined) generationMs = m.generationMs;
        if (m.stepCount !== undefined) stepCount = m.stepCount;
        if (m.model !== undefined) model = m.model;
        if (m.modelAvatarAuthor !== undefined) modelAvatarAuthor = m.modelAvatarAuthor;
        if (m.tokensTotal !== undefined) tokensTotal = m.tokensTotal;
        if (m.tokensPerSec !== undefined) tokensPerSec = m.tokensPerSec;
        if (m.roundUsage !== undefined && m.roundUsage.length > 0) roundUsage = m.roundUsage;
        if (m.timestamp !== undefined && nodeTimestamp === undefined) nodeTimestamp = m.timestamp;
      }
    }

    nodes.push({
      id: `group-${i}`,
      type: role === "tool" ? "tool" : role,
      label: preview,
      fullContent: text.slice(0, 2000),
      tokens: g.tokens,
      timestamp: nodeTimestamp,
      relevance: relevanceScores[i],
      kept: keptStatus[i],
      groupIndex: i,
      messageIndex: groupStartIndices[i],
      generationMs,
      stepCount,
      ...(model !== undefined ? { model } : {}),
      ...(modelAvatarAuthor !== undefined ? { modelAvatarAuthor } : {}),
      ...(tokensTotal !== undefined ? { tokensTotal } : {}),
      ...(tokensPerSec !== undefined ? { tokensPerSec } : {}),
      ...(roundUsage !== undefined ? { roundUsage } : {}),
    });
  }

  // Sequence links (chronological order). For an assistant target, mirror its
  // timing onto the link so the 3D view can show "this prompt took N ms" on
  // hover/click without joining back through the node table.
  for (let i = 1; i < nodes.length; i++) {
    const target = nodes[i];
    links.push({
      source: nodes[i - 1].id,
      target: target.id,
      similarity: 0,
      type: "sequence",
      generationMs: target.generationMs,
      stepCount: target.stepCount,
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
        // Use Qdrant point ID when present, otherwise fall back to the legacy
        // ordinal identifier so the link graph still resolves. Memories
        // without an `id` are exceptional (in-memory test fakes) — they get
        // no `pointId` and the lazy body fetch is a no-op for them.
        const memId = mem.id ?? `memory-${mi}`;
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
          // Memory bodies are lazy-loaded via GET /api/system/memory/:id —
          // dropping the inlined content here saves ~2000 chars × N memories
          // per graph refresh.
          fullContent: "",
          tokens: memTokens,
          relevance: memRelevance,
          kept: true,
          groupIndex: -1,
          ...(mem.id ? { pointId: mem.id } : {}),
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
