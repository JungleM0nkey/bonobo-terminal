/**
 * Hook for fetching, merging, and refreshing memory graph data.
 * Handles debounced fetching on message changes and post-response refresh.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { GRAPH_DEBOUNCE_MS, GRAPH_POST_RESPONSE_MS } from "../../config/timing";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { apiFetch } from "../../services/api";
import { extractTextContent } from "@bonobo/ui";
import type { ChatMessage } from "../../types/chat";
import type {
  MemoryGraphResponse,
  MemoryGraphNode,
  MemoryGraphLink,
  MemoryGraphStats,
} from "./memoryGraphData";

const EMPTY_MESSAGES: never[] = [];

export interface GraphData {
  nodes: MemoryGraphNode[];
  links: MemoryGraphLink[];
}

export interface UseMemoryGraphDataReturn {
  graphData: GraphData;
  stats: MemoryGraphStats | null;
  loading: boolean;
  error: string | null;
  messages: ChatMessage[];
  activeConversationId: string | null;
  /** Set of node IDs that are freshly arrived (for animation). */
  newNodeIds: React.RefObject<Set<string>>;
  /** Ref to the ForceGraph3D instance -- needed for simulation damping and scene setup. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  graphRef: React.MutableRefObject<any>;
}

export function useMemoryGraphData(): UseMemoryGraphDataReturn {
  const [graphData, setGraphData] = useState<GraphData>({ nodes: [], links: [] });
  const [stats, setStats] = useState<MemoryGraphStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const graphRef = useRef<any>(null);

  /** Set of node IDs currently animating in. */
  const newNodeIds = useRef<Set<string>>(new Set());
  /** Previous node ID set -- used to detect new arrivals. */
  const prevNodeIds = useRef<Set<string>>(new Set());

  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  // Phase D2: graph follows the active conversation; activeMessages is lifted
  // to a top-level store field. The fallback handles the brief gap where
  // activeMessagesConvId still points at the previous conv during a switch.
  const messages = useConversationStore((s) =>
    s.activeMessagesConvId === s.activeConversationId ? s.activeMessages : EMPTY_MESSAGES,
  );

  // ── Merge graph data with position preservation ──────────

  const mergeGraphData = useCallback(
    (incoming: GraphData) => {
      setGraphData((prev) => {
        // Build position map from current (force-engine-mutated) nodes
        const posMap = new Map<string, { x: number; y: number; z: number }>();
        for (const n of prev.nodes) {
          if (n.x != null && n.y != null && n.z != null) {
            posMap.set(n.id, { x: n.x as number, y: n.y as number, z: n.z as number });
          }
        }

        // Detect which IDs are new
        const fresh = new Set<string>();
        const incomingIds = new Set(incoming.nodes.map((n) => n.id));

        const merged = incoming.nodes.map((node) => {
          const existing = posMap.get(node.id);
          if (existing) {
            // Preserve current force-engine position
            return { ...node, x: existing.x, y: existing.y, z: existing.z };
          }
          // New node -- mark it
          fresh.add(node.id);
          // Pre-position near its sequence predecessor
          const idx = incoming.nodes.indexOf(node);
          if (idx > 0) {
            const pred = incoming.nodes[idx - 1];
            const predPos = posMap.get(pred.id);
            if (predPos) {
              const jitter = () => (Math.random() - 0.5) * 8;
              return { ...node, x: predPos.x + jitter(), y: predPos.y + jitter(), z: predPos.z + jitter() };
            }
          }
          return node; // no predecessor position available, let force engine place it
        });

        newNodeIds.current = fresh;
        prevNodeIds.current = incomingIds;
        return { nodes: merged, links: incoming.links };
      });

      // Dampen simulation -- gentle reheat instead of violent restart
      requestAnimationFrame(() => {
        const fg = graphRef.current;
        if (!fg) return;
        try {
          // Access the d3 force simulation and set a low alpha
          const sim = fg.d3Force?.("simulation") as { alpha?: (v: number) => void } | undefined;
          if (sim && typeof sim.alpha === "function") {
            sim.alpha(0.15);
          }
        } catch {
          // Fallback: library handles reheat internally
        }
      });
    },
    [],
  );

  // ── Fetch graph data ──────────────────────────────────────

  const fetchGraph = useCallback(async () => {
    if (messages.length === 0) {
      setGraphData({ nodes: [], links: [] });
      setStats(null);
      setLoading(false);
      return;
    }

    try {
      const history = messages.map((m) => ({
        role: m.role,
        content: extractTextContent(m.content) || null,
        tool_calls: m.tool_calls,
        tool_call_id: m.tool_call_id,
        timestamp: m.timestamp,
        generationMs: m.generationMs,
        stepCount: m.stepCount,
        // Metadata for the 3D context-tree sidebar: model name + avatar key
        // and per-turn token stats. Persisted in Dexie via storageService;
        // survives reloads.
        model: m.model,
        modelAvatarAuthor: m.modelAvatarAuthor,
        tokensTotal: m.tokenStats?.totalTokens,
        tokensPerSec: m.tokenStats?.tokensPerSecond,
        roundUsage: m.roundUsage,
      }));

      let currentMessage: string | undefined;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === "user") {
          currentMessage = extractTextContent(messages[i].content) || undefined;
          break;
        }
      }

      const res = await apiFetch("/api/system/memory-graph", {
        method: "POST",
        body: JSON.stringify({ history, currentMessage }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: MemoryGraphResponse = await res.json();

      mergeGraphData({ nodes: data.nodes, links: data.links });
      setStats(data.stats);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [messages, mergeGraphData]);

  // Debounced fetch on message changes
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(fetchGraph, GRAPH_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [fetchGraph]);

  // Live refresh after assistant response completes
  const messageCompleteSeq = useUIStore((s) => s.messageCompleteSeq);
  useEffect(() => {
    if (messageCompleteSeq > 0) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(fetchGraph, GRAPH_POST_RESPONSE_MS);
    }
  }, [messageCompleteSeq, fetchGraph]);

  return {
    graphData,
    stats,
    loading,
    error,
    messages,
    activeConversationId,
    newNodeIds,
    graphRef,
  };
}
