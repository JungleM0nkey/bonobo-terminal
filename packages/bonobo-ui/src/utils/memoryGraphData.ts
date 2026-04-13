/** Types and helpers for the 3D memory graph visualization. */

export interface MemoryGraphNode {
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
  [key: string]: unknown;
}

export interface MemoryGraphLink {
  source: string;
  target: string;
  similarity: number;
  type: "similarity" | "sequence" | "memory-link";
  [key: string]: unknown;
}

export interface MemoryGraphStats {
  contextSize: number;
  budgetTotal: number;
  budgetUsed: number;
  messagesTotal: number;
  messagesKept: number;
  embeddingAvailable: boolean;
  memoryAvailable: boolean;
  memoriesCount: number;
}

export interface MemoryGraphResponse {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
  stats: MemoryGraphStats;
}

export const NODE_COLORS: Record<MemoryGraphNode["type"], string> = {
  system: "#a855f7",
  user: "#3b82f6",
  assistant: "#14b8a6",
  tool: "#10b981",
  memory: "#06b6d4",
};

export const NODE_TYPE_LABELS: Record<MemoryGraphNode["type"], string> = {
  system: "System Prompt",
  user: "User Message",
  assistant: "Assistant Response",
  tool: "Tool Call / Result",
  memory: "Qdrant Memory",
};

export const LINK_TYPE_LABELS: Record<MemoryGraphLink["type"], string> = {
  sequence: "Chronological",
  similarity: "Semantic Similarity",
  "memory-link": "Memory Connection",
};

export const LINK_COLORS: Record<MemoryGraphLink["type"], string> = {
  sequence: "rgba(100,116,139,0.15)",
  similarity: "rgba(245,158,11,0.5)",
  "memory-link": "rgba(6,182,212,0.4)",
};

/** Node size proportional to sqrt(tokens), clamped with a clickable minimum. */
export function nodeSize(tokens: number): number {
  if (tokens === 0) return 2.5;
  return Math.max(2.5, Math.min(12, Math.sqrt(tokens) * 0.25));
}
