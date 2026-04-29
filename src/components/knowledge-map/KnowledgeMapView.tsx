import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { Loader, Text } from "@bonobo/ui";
import { buildGraph, type KMapNodeData } from "./knowledgeMapData";
import { useKnowledgeMapStream } from "./useKnowledgeMapStream";
import { KMapNode } from "./KMapNode";
import { KMapLegend, CATEGORY_COLOR } from "./KMapLegend";
import { KMapDetailPanel } from "./KMapDetailPanel";
import { useUIStore } from "../../stores/uiStore.js";
import classes from "./KnowledgeMapView.module.css";

const nodeTypes: NodeTypes = { kmap: KMapNode };

const FIT_VIEW_OPTS = { padding: 0.25, duration: 400 };

/* ── Main knowledge map ── */
function KnowledgeMapInner({ legendOpen }: { legendOpen: boolean }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([] as Node[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([] as Edge[]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const hasFitRef = useRef(false);
  const baseEdgesRef = useRef<Edge[]>([]);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const rfInstanceRef = useRef<ReactFlowInstance | null>(null);

  const { data, error, status, refresh } = useKnowledgeMapStream();
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);
  const loading = data === null && status !== "error";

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

  // Rebuild the graph whenever the SSE stream delivers new data. Kept as an
  // effect (not inside the hook) so the ReactFlow state machines own their
  // own node/edge updates.
  useEffect(() => {
    if (!data) return;
    const graph = buildGraph(data);
    // Inject the active preset's HF avatar handle into the LLM root node so
    // KMapNode can render <ModelAvatar> instead of the generic poly-brain.
    const nodesWithAvatar = graph.nodes.map((n) =>
      n.id === "model"
        ? { ...n, data: { ...n.data, avatarAuthor: presetAvatarAuthor } }
        : n,
    );
    setNodes(nodesWithAvatar);
    setEdges(graph.edges);
    baseEdgesRef.current = graph.edges;
  }, [data, presetAvatarAuthor, setNodes, setEdges]);

  useEffect(() => {
    if (nodes.length > 0) doFitView();
  }, [nodes, doFitView]);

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
              ? { stroke: highlightColor, strokeWidth: 2, opacity: 0.9 }
              : { stroke: "rgba(100,116,139,0.06)", strokeWidth: 1 },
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
            : { ...e, style: { stroke: "rgba(100,116,139,0.35)", strokeWidth: 1 } };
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
      type: "smoothstep",
      style: {
        stroke: "rgba(100,116,139,0.35)",
        strokeWidth: 1,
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
        connectionLineType={ConnectionLineType.SmoothStep}
        colorMode="dark"
        nodesDraggable={false}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
        minZoom={0.3}
        maxZoom={2}
        style={{ background: "var(--bonobo-color-dark-7)" }}
      >
        <Background
          id="grid"
          variant={BackgroundVariant.Lines}
          gap={24}
          size={1}
          color="rgba(255,255,255,0.04)"
        />
        <Controls
          showInteractive={false}
          style={{ background: "var(--bonobo-color-dark-7)", borderColor: "var(--bonobo-color-border)" }}
        />
        <MiniMap
          pannable
          zoomable
          nodeColor={minimapNodeColor}
          maskColor="rgba(0,0,0,0.75)"
          style={{ background: "var(--bonobo-color-dark-7)", borderRadius: 0 }}
        />
      </ReactFlow>

      {legendOpen && <KMapLegend />}

      <StreamStatusPill status={status} />

      {selectedNodeData && (
        <KMapDetailPanel nodeData={selectedNodeData} onClose={closeDetail} onRefresh={refresh} />
      )}
    </div>
  );
}

export function KnowledgeMapView({ legendOpen = false }: { legendOpen?: boolean }) {
  return (
    <ReactFlowProvider>
      <KnowledgeMapInner legendOpen={legendOpen} />
    </ReactFlowProvider>
  );
}

/** Small top-left pill showing SSE connection state. `live` = healthy stream,
 *  `polling` = falling back to 30s refetch, `connecting` = initial handshake
 *  or reconnect in flight, `error` = schema drift or fatal network error. */
function StreamStatusPill({ status }: { status: "connecting" | "live" | "polling" | "error" }) {
  const dotClass =
    status === "live" ? classes.streamStatusDotLive
    : status === "polling" ? classes.streamStatusDotPolling
    : status === "error" ? classes.streamStatusDotError
    : classes.streamStatusDotConnecting;
  return (
    <div className={classes.streamStatus}>
      <span className={`${classes.streamStatusDot} ${dotClass}`} />
      <span>{status}</span>
    </div>
  );
}
