import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KMAP_POLL_MS } from "../../config/timing";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  ReactFlowProvider,
  type ReactFlowInstance,
  ConnectionLineType,
  BackgroundVariant,
  type Node,
  type Edge,
  type NodeTypes,
  type NodeMouseHandler,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Loader, Text } from "@mantine/core";
import { apiFetch } from "../../services/api";
import { buildGraph, type KnowledgeMapResponse, type KMapNodeData } from "./knowledgeMapData";
import { KMapNode } from "./KMapNode";
import { KMapLegend, CATEGORY_COLOR } from "./KMapLegend";
import { KMapDetailPanel } from "./KMapDetailPanel";
import classes from "./KnowledgeMapView.module.css";

const nodeTypes: NodeTypes = { kmap: KMapNode };

const POLL_INTERVAL = KMAP_POLL_MS;
const FIT_VIEW_OPTS = { padding: 0.25, duration: 400 };

/* ── Main knowledge map ── */
function KnowledgeMapInner() {
  const [nodes, setNodes, onNodesChange] = useNodesState([] as Node[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([] as Edge[]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasFitRef = useRef(false);
  const baseEdgesRef = useRef<Edge[]>([]);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const rfInstanceRef = useRef<ReactFlowInstance | null>(null);

  // Robust fitView
  const doFitView = useCallback(() => {
    if (hasFitRef.current) return;
    const rf = rfInstanceRef.current;
    const el = wrapperRef.current;
    if (!rf || !el || el.offsetWidth === 0 || el.offsetHeight === 0) return;
    if (rf.getNodes().length === 0) return;
    hasFitRef.current = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        rf.fitView(FIT_VIEW_OPTS);
      });
    });
  }, []);

  const onInit = useCallback((instance: ReactFlowInstance) => {
    rfInstanceRef.current = instance;
    doFitView();
  }, [doFitView]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => doFitView());
    ro.observe(el);
    return () => ro.disconnect();
  }, [doFitView]);

  const fetchData = useCallback(async () => {
    try {
      const res = await apiFetch("/api/system/knowledge-map");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: KnowledgeMapResponse = await res.json();
      const graph = buildGraph(data);
      setNodes(graph.nodes);
      setEdges(graph.edges);
      baseEdgesRef.current = graph.edges;
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [setNodes, setEdges]);

  useEffect(() => {
    if (nodes.length > 0) doFitView();
  }, [nodes, doFitView]);

  useEffect(() => {
    fetchData();
    intervalRef.current = setInterval(fetchData, POLL_INTERVAL);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [fetchData]);

  // ── Instant refresh on model state changes ──
  useEffect(() => {
    const refresh = () => fetchData();
    window.addEventListener("ta:llama-online", refresh);
    window.addEventListener("ta:preset-changed", refresh);
    return () => {
      window.removeEventListener("ta:llama-online", refresh);
      window.removeEventListener("ta:preset-changed", refresh);
    };
  }, [fetchData]);

  // ── Node click → select + show detail panel ──
  const onNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      setSelectedNodeId((prev) => {
        const newId = prev === node.id ? null : node.id;
        setNodes((nds) =>
          nds.map((n) => ({
            ...n,
            data: { ...n.data, selected: n.id === newId },
          })),
        );
        return newId;
      });
    },
    [setNodes],
  );

  const closeDetail = useCallback(() => {
    setSelectedNodeId(null);
    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        data: { ...n.data, selected: false },
      })),
    );
  }, [setNodes]);

  const onPaneClick = useCallback(() => {
    closeDetail();
  }, [closeDetail]);

  // ── Neighbor highlighting on hover ──
  const onNodeMouseEnter: NodeMouseHandler = useCallback(
    (_event, node) => {
      const connectedNodeIds = new Set<string>();
      connectedNodeIds.add(node.id);

      const hoveredData = node.data as unknown as KMapNodeData;
      const highlightColor = CATEGORY_COLOR[hoveredData.category] ?? "#94a3b8";

      setEdges((eds) =>
        eds.map((e) => {
          const isConnected = e.source === node.id || e.target === node.id;
          if (isConnected) {
            connectedNodeIds.add(e.source);
            connectedNodeIds.add(e.target);
          }
          return {
            ...e,
            style: isConnected
              ? { stroke: highlightColor, strokeWidth: 2.5, opacity: 0.85 }
              : { stroke: "rgba(100,116,139,0.08)", strokeWidth: 1 },
          };
        }),
      );

      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: { ...n.data, dimmed: !connectedNodeIds.has(n.id) },
        })),
      );
    },
    [setNodes, setEdges],
  );

  const onNodeMouseLeave: NodeMouseHandler = useCallback(
    () => {
      const baseMap = new Map(baseEdgesRef.current.map((e) => [e.id, e]));
      setEdges((eds) =>
        eds.map((e) => {
          const base = baseMap.get(e.id);
          return base
            ? { ...e, style: base.style, animated: base.animated }
            : { ...e, style: { stroke: "rgba(100,116,139,0.4)", strokeWidth: 1.5 } };
        }),
      );
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: { ...n.data, dimmed: false },
        })),
      );
    },
    [setNodes, setEdges],
  );

  const minimapNodeColor = useCallback((node: Node) => {
    const data = node.data as unknown as KMapNodeData;
    const catColor = CATEGORY_COLOR[data.category] ?? "#6b7280";
    if (data.status === "offline") return "#4b5563";
    return catColor;
  }, []);

  const defaultEdgeOptions = useMemo(
    () => ({
      type: "default",
      style: {
        stroke: "rgba(100,116,139,0.45)",
        strokeWidth: 1.5,
      },
    }),
    [],
  );

  const selectedNode = selectedNodeId
    ? nodes.find((n) => n.id === selectedNodeId)
    : null;
  const selectedNodeData = selectedNode
    ? (selectedNode.data as unknown as KMapNodeData)
    : null;

  if (loading) {
    return (
      <div className={classes.placeholder}>
        <Loader size="sm" />
      </div>
    );
  }

  if (error) {
    return (
      <div className={classes.placeholder}>
        <Text size="sm" c="red">{error}</Text>
      </div>
    );
  }

  return (
    <div ref={wrapperRef} className={classes.wrapper}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onInit={onInit}
        nodeTypes={nodeTypes}
        defaultEdgeOptions={defaultEdgeOptions}
        connectionLineType={ConnectionLineType.Bezier}
        colorMode="dark"
        nodesDraggable={false}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
        minZoom={0.3}
        maxZoom={2}
        style={{ background: "#0B0D17" }}
      >
        <Background
          id="dots"
          variant={BackgroundVariant.Dots}
          gap={24}
          size={0.8}
          color="rgba(255,255,255,0.035)"
        />
        <Controls
          showInteractive={false}
          style={{ background: "#1e1e2e", borderColor: "rgba(255,255,255,0.08)" }}
        />
        <MiniMap
          pannable
          zoomable
          nodeColor={minimapNodeColor}
          maskColor="rgba(11,13,23,0.8)"
          style={{ background: "#1e1e2e" }}
        />
      </ReactFlow>

      <KMapLegend />

      {selectedNodeData && (
        <KMapDetailPanel nodeData={selectedNodeData} onClose={closeDetail} />
      )}
    </div>
  );
}

export function KnowledgeMapView() {
  return (
    <ReactFlowProvider>
      <KnowledgeMapInner />
    </ReactFlowProvider>
  );
}
