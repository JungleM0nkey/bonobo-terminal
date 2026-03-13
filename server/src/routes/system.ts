import { Hono } from "hono";
import { z } from "zod";
import { getLocalDistro } from "../services/distroDetector.js";
import { collectAllMetrics } from "../services/resourceCollector.js";
import {
  isEmbeddingAvailable,
  embedText,
  embedTexts,
  cosineSimilarity,
} from "../services/embeddingService.js";
import { isSummarizerAvailable } from "../services/summarizerService.js";
import { mcpClient } from "../services/mcpClient.js";
import { llamaManager } from "../services/llamaManager.js";
import { findPreset } from "../config/modelPresets.js";
import { getRegisteredToolNames } from "../services/toolExecutor.js";
import {
  buildGroups,
  estimateMessagesTokens,
  computePromptBudget,
  type MessageGroup,
} from "../services/contextManager.js";
import type { ChatMessage } from "../types/index.js";
import { memoryService } from "../services/memoryService.js";

export const systemRoutes = new Hono();

systemRoutes.get("/system/distro", (c) => {
  return c.json({ distro: getLocalDistro() });
});

/** Lightweight health check for optional melmbox services. */
systemRoutes.get("/system/services", async (c) => {
  const [embedding, summarizer] = await Promise.all([
    isEmbeddingAvailable(),
    isSummarizerAvailable(),
  ]);
  return c.json({ embedding, summarizer });
});

/** Knowledge map: aggregated view of all knowledge sources and their status. */
systemRoutes.get("/system/knowledge-map", async (c) => {
  const [embedding, summarizer] = await Promise.all([
    isEmbeddingAvailable(),
    isSummarizerAvailable(),
  ]);

  const mcpServers = mcpClient.getConnectedServers();
  const mcpTools = mcpClient.getCachedTools();
  const llamaConfig = llamaManager.getConfig();
  const llamaStatus = llamaManager.status;
  const activePreset = llamaConfig.activePresetId
    ? findPreset(llamaConfig.activePresetId)
    : null;

  // Resolve native tool calling: remote presets always support it;
  // local presets need a runtime check against the running server.
  let nativeToolCalling = false;
  if (activePreset?.remote) {
    nativeToolCalling = activePreset.nativeToolCalling ?? true;
  } else if (llamaStatus === "running") {
    nativeToolCalling = await llamaManager.supportsNativeTools();
  }

  const registeredTools = getRegisteredToolNames();

  return c.json({
    llm: {
      status: llamaStatus,
      preset: llamaConfig.activePresetId ?? null,
      presetLabel: activePreset?.label ?? null,
      remote: activePreset?.remote ?? false,
      contextSize: activePreset?.contextSize ?? null,
      nativeToolCalling,
    },
    melmbox: {
      embedding,
      summarizer,
      embeddingModel: process.env.EMBEDDING_MODEL ?? "qwen3-embedding:0.6b",
      summarizerModel: process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M",
    },
    mcp: mcpServers.map((name) => ({
      name,
      tools: mcpTools
        .filter((t) => t.serverName === name)
        .map((t) => t.name),
    })),
    tools: {
      registered: registeredTools,
      count: registeredTools.length,
    },
  });
});

// ---------------------------------------------------------------------------
// Memory graph — 3D visualization of everything the model can "see"
// ---------------------------------------------------------------------------

const memoryGraphSchema = z.object({
  history: z.array(
    z.object({
      role: z.enum(["user", "assistant", "tool", "system"]),
      content: z.string().nullable(),
      tool_calls: z.any().optional(),
      tool_call_id: z.string().optional(),
    }),
  ),
  currentMessage: z.string().optional(),
  contextSize: z.number().optional(),
});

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

const SIMILARITY_THRESHOLD = 0.6;
const RECENCY_KEEP = 4;

systemRoutes.post("/system/memory-graph", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = memoryGraphSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid request", details: parsed.error.issues }, 400);
  }

  const { history, currentMessage, contextSize: reqContextSize } = parsed.data;
  const messages = history as unknown as ChatMessage[];

  // Determine context budget from active preset or request
  const llamaConfig = llamaManager.getConfig();
  const activePreset = llamaConfig.activePresetId
    ? findPreset(llamaConfig.activePresetId)
    : null;
  const ctxSize = reqContextSize ?? activePreset?.contextSize ?? 131072;
  const budgetTotal = computePromptBudget(ctxSize, 4096);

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
  const [embeddingAvailable, mindbaseAvailable] = await Promise.all([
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
  interface GraphNode {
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

  interface GraphLink {
    source: string;
    target: string;
    similarity: number;
    type: "similarity" | "sequence" | "memory-link";
  }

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

  // MindBase memories
  let memoriesCount = 0;
  if (mindbaseAvailable) {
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

        nodes.push({
          id: memId,
          type: "memory",
          label: mem.content.slice(0, 80),
          fullContent: mem.content.slice(0, 2000),
          tokens: 0,
          relevance: memRelevance,
          kept: false,
          groupIndex: -1,
        });

        // Link memories to most similar conversation groups
        if (embeddingAvailable && memEmbeddings[mi]) {
          for (let gi = 0; gi < groups.length; gi++) {
            if (!groupEmbeddings[gi]) continue;
            const sim = cosineSimilarity(memEmbeddings[mi]!, groupEmbeddings[gi]!);
            if (sim > SIMILARITY_THRESHOLD) {
              links.push({
                source: memId,
                target: `group-${gi}`,
                similarity: sim,
                type: "memory-link",
              });
            }
          }
        }
      }
    } catch {
      // MindBase unavailable — continue without memories
    }
  }

  return c.json({
    nodes,
    links,
    stats: {
      contextSize: ctxSize,
      budgetTotal,
      budgetUsed,
      messagesTotal: messages.length,
      messagesKept: keptStatus.filter(Boolean).length,
      embeddingAvailable,
      mindbaseAvailable,
      memoriesCount,
    },
  });
});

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
  // Find last user group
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

/** Live system resource metrics (local + remote hosts). */
systemRoutes.get("/system/resources", async (c) => {
  const payload = await collectAllMetrics();
  return c.json(payload);
});
