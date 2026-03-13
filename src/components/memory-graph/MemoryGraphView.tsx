import { useCallback, useEffect, useRef, useState } from "react";
import ForceGraph3D from "react-force-graph-3d";
import { Loader, Text } from "@mantine/core";
import { GRAPH_DEBOUNCE_MS, GRAPH_POST_RESPONSE_MS } from "../../config/timing";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import type {
  MemoryGraphResponse,
  MemoryGraphNode,
  MemoryGraphLink,
} from "./memoryGraphData";
import {
  NODE_COLORS,
  NODE_TYPE_LABELS,
  LINK_COLORS,
  nodeSize,
} from "./memoryGraphData";
import { extractTextContent } from "../../utils/content";
import { MemoryLegend } from "./MemoryLegend";
import { MemoryStatsOverlay } from "./MemoryStatsOverlay";
import { MemoryDetailPanel } from "./MemoryDetailPanel";
import classes from "./MemoryGraphView.module.css";

const EMPTY_MESSAGES: never[] = [];

function MemoryGraphInner() {
  const [graphData, setGraphData] = useState<{
    nodes: MemoryGraphNode[];
    links: MemoryGraphLink[];
  }>({ nodes: [], links: [] });
  const [stats, setStats] = useState<import("./memoryGraphData").MemoryGraphStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<MemoryGraphNode | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const messages = useAppStore((s) => {
    const conv = s.conversations.get(s.activeConversationId ?? "");
    return conv?.messages ?? EMPTY_MESSAGES;
  });

  // Track container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      setDimensions({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fetch graph data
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

      setGraphData({ nodes: data.nodes, links: data.links });
      setStats(data.stats);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [messages]);

  // Debounced fetch on message changes
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(fetchGraph, GRAPH_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [fetchGraph]);

  // Live refresh after assistant response completes
  useEffect(() => {
    const handler = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(fetchGraph, GRAPH_POST_RESPONSE_MS);
    };
    window.addEventListener("ta:message-complete", handler);
    return () => window.removeEventListener("ta:message-complete", handler);
  }, [fetchGraph]);

  // Node click → select + scroll chat
  const handleNodeClick = useCallback(
    (node: { [key: string]: unknown }) => {
      const n = node as unknown as MemoryGraphNode;
      setSelectedNode((prev) => (prev?.id === n.id ? null : n));
      if (n.messageIndex != null && n.messageIndex >= 0) {
        window.dispatchEvent(
          new CustomEvent("ta:scroll-to-message", {
            detail: { index: n.messageIndex },
          }),
        );
      }
    },
    [],
  );

  const handleBackgroundClick = useCallback(() => {
    setSelectedNode(null);
  }, []);

  const getNodeColor = useCallback((node: { [key: string]: unknown }) => {
    const n = node as unknown as MemoryGraphNode;
    const base = NODE_COLORS[n.type] ?? "#64748b";
    if (!n.kept && n.type !== "memory") return base + "4D";
    return base;
  }, []);

  const getNodeVal = useCallback((node: { [key: string]: unknown }) => {
    const n = node as unknown as MemoryGraphNode;
    return nodeSize(n.tokens);
  }, []);

  const getNodeLabel = useCallback((node: { [key: string]: unknown }) => {
    const n = node as unknown as MemoryGraphNode;
    const typeLabel = NODE_TYPE_LABELS[n.type] ?? n.type;
    const kept = n.kept ? "Kept" : "Trimmed";
    const relevance = n.relevance > 0 ? ` | Relevance: ${(n.relevance * 100).toFixed(0)}%` : "";
    const tokens = n.tokens > 0 ? ` | ${n.tokens} tokens` : "";
    const preview = n.label.length > 120 ? n.label.slice(0, 120) + "..." : n.label;
    return `<div style="background:rgba(30,30,46,0.95);padding:8px 12px;border:1px solid rgba(255,255,255,0.1);max-width:300px;font-size:12px;color:#e2e8f0;">
<div style="font-weight:600;margin-bottom:4px;">${typeLabel}</div>
<div style="color:rgba(203,213,225,0.8);font-size:11px;white-space:pre-wrap;word-break:break-word;">${preview}</div>
<div style="margin-top:4px;font-size:10px;color:rgba(148,163,184,0.7);">${kept}${relevance}${tokens}</div>
</div>`;
  }, []);

  const getLinkColor = useCallback((link: { [key: string]: unknown }) => {
    const l = link as unknown as MemoryGraphLink;
    return LINK_COLORS[l.type] ?? "rgba(100,116,139,0.2)";
  }, []);

  const getLinkWidth = useCallback((link: { [key: string]: unknown }) => {
    const l = link as unknown as MemoryGraphLink;
    if (l.type === "sequence") return 0.3;
    return Math.max(0.5, l.similarity * 2.5);
  }, []);

  const getLinkParticles = useCallback((link: { [key: string]: unknown }) => {
    const l = link as unknown as MemoryGraphLink;
    return l.type === "similarity" ? 2 : 0;
  }, []);

  return (
    <div ref={containerRef} className={classes.wrapper}>
      {loading ? (
        <div className={classes.placeholder}>
          <Loader size="sm" />
        </div>
      ) : !activeConversationId || messages.length === 0 ? (
        <div className={classes.placeholder}>
          <Text c="dimmed" size="sm">
            Start a conversation to see the memory graph.
          </Text>
        </div>
      ) : error ? (
        <div className={classes.placeholder}>
          <Text size="sm" c="red">
            {error}
          </Text>
        </div>
      ) : (
        <>
          {dimensions.width > 0 && dimensions.height > 0 && (
            <ForceGraph3D
              graphData={graphData}
              width={dimensions.width}
              height={dimensions.height}
              backgroundColor="#0B0D17"
              nodeColor={getNodeColor}
              nodeVal={getNodeVal}
              nodeLabel={getNodeLabel}
              nodeRelSize={4}
              nodeOpacity={0.9}
              linkColor={getLinkColor}
              linkWidth={getLinkWidth}
              linkOpacity={0.6}
              linkDirectionalParticles={getLinkParticles}
              linkDirectionalParticleWidth={1.5}
              linkDirectionalParticleColor={getLinkColor}
              linkDirectionalParticleSpeed={0.005}
              onNodeClick={handleNodeClick}
              onBackgroundClick={handleBackgroundClick}
              enableNodeDrag={false}
              cooldownTicks={100}
              d3AlphaDecay={0.04}
              d3VelocityDecay={0.3}
            />
          )}

          <MemoryLegend />

          {stats && <MemoryStatsOverlay stats={stats} />}

          {selectedNode && (
            <MemoryDetailPanel node={selectedNode} onClose={() => setSelectedNode(null)} />
          )}
        </>
      )}
    </div>
  );
}

export function MemoryGraphView() {
  return <MemoryGraphInner />;
}
