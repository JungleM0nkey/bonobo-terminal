import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  MiniMap,
  useNodesState,
  useEdgesState,
  ReactFlowProvider,
  useReactFlow,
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
import { CanvasCameraControls } from "../shared/CanvasCameraControls";
import { ToolSchemaModal } from "../settings/tools/ToolSchemaModal.js";
import type { EnrichedTool } from "../settings/tools/ToolRow.js";
import { apiFetch } from "../../services/api.js";
import { useUIStore } from "../../stores/uiStore.js";
import classes from "./KnowledgeMapView.module.css";

const nodeTypes: NodeTypes = { kmap: KMapNode };

/** Camera animation duration for both initial framing and click-to-zoom. */
const CAMERA_TRANSITION_MS = 400;
/** Zoom level when clicking a node. Comfortable single-screen view that keeps
 *  immediate neighbors visible. */
const NODE_CLICK_ZOOM = 1.2;
/** Zoom level for the initial framing on the model node. Slightly tighter so
 *  the upper-left positioning has room for neighbors to fan out to the
 *  lower-right. */
const INITIAL_MODEL_ZOOM = 1.1;
/** Initial screen-space anchor for the model node, expressed as a fraction
 *  of the viewport (0,0 = top-left, 1,1 = bottom-right). Puts the model in
 *  the upper-left quadrant with neighbors radiating into the visible area. */
const INITIAL_MODEL_ANCHOR = { x: 0.25, y: 0.25 } as const;
/** When a node is clicked, the left-side detail panel covers ~340 px.
 *  Push the clicked node toward the right two-thirds so it stays
 *  uncovered. */
const CLICK_NODE_ANCHOR = { x: 0.65, y: 0.5 } as const;

/** Where the model node lives in the data graph — set by `buildGraph`. */
const MODEL_NODE_ID = "model";

/** Read node center in world coords. React Flow may not have measured the
 *  node yet (initial render before layout settles); fall back to the
 *  position alone when dimensions are missing. */
function getNodeCenter(node: Node): { x: number; y: number } {
  const w = node.measured?.width ?? node.width ?? 0;
  const h = node.measured?.height ?? node.height ?? 0;
  return { x: node.position.x + w / 2, y: node.position.y + h / 2 };
}

/* ── Main knowledge map ── */
function KnowledgeMapInner() {
  const [nodes, setNodes, onNodesChange] = useNodesState([] as Node[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([] as Edge[]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  // Breadcrumb of previously-selected node ids when the user follows
  // connection chips. Oldest → newest; never includes the currently-
  // selected node. Pop on Back; clear on close.
  const [navHistory, setNavHistory] = useState<string[]>([]);
  // User-controlled detail-sheet width (right-edge drag-resize handle
  // on the left-anchored sheet). Persisted to localStorage so the
  // preference survives reloads and tab switches.
  const [sheetWidth, setSheetWidth] = useState<number | undefined>(() => {
    if (typeof window === "undefined") return undefined;
    const raw = window.localStorage.getItem("bonobo.kmap.sheetWidth.v1");
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  });
  const handleWidthChange = useCallback((px: number) => {
    setSheetWidth(px);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("bonobo.kmap.sheetWidth.v1", String(px));
    }
  }, []);
  // Tool catalog — fetched lazily once a tool list might be shown.
  // Used both to look up tool schemas for <ToolSchemaModal> and to
  // tell the decorators which tool names are built-in (clickable) vs
  // external (MCP / unknown).
  const [toolCatalog, setToolCatalog] = useState<EnrichedTool[]>([]);
  const [selectedToolName, setSelectedToolName] = useState<string | null>(null);
  const builtinToolNames = useMemo(
    () => new Set(toolCatalog.map((t) => t.name)),
    [toolCatalog],
  );
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch("/api/toolbox/tools");
        if (!res.ok) return;
        const data = (await res.json()) as { tools: EnrichedTool[] };
        if (!cancelled && Array.isArray(data.tools)) {
          setToolCatalog(data.tools);
        }
      } catch {
        // Catalog is best-effort — tool rows still render as static
        // (non-clickable) external entries if the fetch fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const handleToolClick = useCallback((name: string) => {
    setSelectedToolName(name);
  }, []);
  const hasInitialZoomRef = useRef(false);
  const baseEdgesRef = useRef<Edge[]>([]);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const rfInstanceRef = useRef<ReactFlowInstance | null>(null);

  const { data, error, refresh } = useKnowledgeMapStream();
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);
  const loading = data === null && !error;
  /** React Flow's imperative camera API. Used by the shared
   *  CanvasCameraControls toolbar for zoom in / zoom out / fit view. */
  const rf = useReactFlow();

  /** Center the viewport on a node such that the node lands at the given
   *  screen-space anchor (0..1 fractions of viewport width/height). */
  const focusOnNode = useCallback(
    (
      node: Node,
      anchor: { x: number; y: number },
      zoom: number,
      duration: number = CAMERA_TRANSITION_MS,
    ) => {
      const rf = rfInstanceRef.current;
      const el = wrapperRef.current;
      if (!rf || !el) return;
      const W = el.offsetWidth;
      const H = el.offsetHeight;
      if (W === 0 || H === 0) return;
      const { x: nx, y: ny } = getNodeCenter(node);
      // Solve for the world point that, when placed at screen-center,
      // makes (nx, ny) land at (anchor.x*W, anchor.y*H).
      const cx = nx + (0.5 - anchor.x) * (W / zoom);
      const cy = ny + (0.5 - anchor.y) * (H / zoom);
      rf.setCenter(cx, cy, { zoom, duration });
    },
    [],
  );

  /** First-open framing: center on the LLM model node positioned in the
   *  upper-left quadrant so neighbor nodes radiating outward are visible. */
  const doInitialZoom = useCallback(() => {
    if (hasInitialZoomRef.current) return;
    const rf = rfInstanceRef.current;
    const el = wrapperRef.current;
    if (!rf || !el || el.offsetWidth === 0 || el.offsetHeight === 0) return;
    const allNodes = rf.getNodes();
    if (allNodes.length === 0) return;
    if (!allNodes.some((n) => n.id === MODEL_NODE_ID)) return;
    hasInitialZoomRef.current = true;
    // Two rAFs let React Flow finalize node measurements before we read
    // them inside focusOnNode (same pattern the previous fitView used).
    // CRUCIAL: re-query the node inside the inner rAF so we read the
    // freshly-measured snapshot. If we closed over the pre-rAF reference,
    // `measured.{width,height}` would still be undefined (RF measures on
    // its own observer cycle) and `getNodeCenter` would silently fall back
    // to the top-left corner.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const rfNow = rfInstanceRef.current;
        if (!rfNow) return;
        const freshModel = rfNow.getNodes().find((n) => n.id === MODEL_NODE_ID);
        if (!freshModel) return;
        focusOnNode(freshModel, INITIAL_MODEL_ANCHOR, INITIAL_MODEL_ZOOM);
      });
    });
  }, [focusOnNode]);

  const onInit = useCallback((instance: ReactFlowInstance) => {
    rfInstanceRef.current = instance;
    doInitialZoom();
  }, [doInitialZoom]);

  /** Reset View — bypass the once-only guard and re-frame the model node
   *  at its upper-left anchor. Used by the toolbar Reset button so the
   *  user can return to the canonical framing after exploring. */
  const resetView = useCallback(() => {
    const rf = rfInstanceRef.current;
    if (!rf) return;
    const modelNode = rf.getNodes().find((n) => n.id === MODEL_NODE_ID);
    if (!modelNode) return;
    focusOnNode(modelNode, INITIAL_MODEL_ANCHOR, INITIAL_MODEL_ZOOM);
    // Also clear any selection so the detail panel doesn't linger over
    // the freshly-framed view.
    setSelectedNodeId(null);
    setNodes((nds) =>
      nds.map((n) => ({ ...n, data: { ...n.data, selected: false } })),
    );
  }, [focusOnNode, setNodes]);

  /** Toolbar handlers wired through React Flow's imperative API. zoomIn/Out
   *  accept a `{ duration }` option; 200 ms matches the duration the
   *  setCenter()-driven focus animations use elsewhere in this file. */
  const handleZoomIn = useCallback(() => rf.zoomIn({ duration: 200 }), [rf]);
  const handleZoomOut = useCallback(() => rf.zoomOut({ duration: 200 }), [rf]);
  const handleFitView = useCallback(
    () => rf.fitView({ duration: CAMERA_TRANSITION_MS, padding: 0.15 }),
    [rf],
  );

  // On the first frame the wrapper may be 0×0 (parent still laying out).
  // Re-attempt initial zoom when dimensions stabilize. Subsequent resizes
  // are no-ops since `hasInitialZoomRef` is set — the user keeps the
  // framing they chose.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => doInitialZoom());
    ro.observe(el);
    return () => ro.disconnect();
  }, [doInitialZoom]);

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
    if (nodes.length > 0) doInitialZoom();
  }, [nodes, doInitialZoom]);

  // ── Node click → select + zoom + show detail panel ──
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
        // Only zoom when SELECTING (not when re-clicking to deselect).
        // The click anchor is shifted left of center so the right-side
        // detail panel doesn't cover the focused node.
        if (newId !== null) {
          focusOnNode(node, CLICK_NODE_ANCHOR, NODE_CLICK_ZOOM);
        }
        return newId;
      });
    },
    [setNodes, focusOnNode],
  );

  const closeDetail = useCallback(() => {
    setSelectedNodeId(null);
    setNavHistory([]);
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

  /**
   * Navigate from the currently-selected node to a neighbour. Pushes
   * the OLD selected id onto the breadcrumb, swaps selection, and
   * pans the camera. The sheet stays mounted so its internal cross-
   * fade animations can run on the body regions.
   */
  const handleNavigate = useCallback(
    (nextId: string) => {
      const next = nodes.find((n) => n.id === nextId);
      if (!next) return;
      const prevId = selectedNodeId;
      if (prevId === nextId) return;
      if (prevId) {
        setNavHistory((h) => (h.length > 4 ? [...h.slice(-4), prevId] : [...h, prevId]));
      }
      setSelectedNodeId(nextId);
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: { ...n.data, selected: n.id === nextId },
        })),
      );
      focusOnNode(next, CLICK_NODE_ANCHOR, NODE_CLICK_ZOOM);
    },
    [nodes, selectedNodeId, setNodes, focusOnNode],
  );

  /**
   * Pop the most recent breadcrumb entry — restore the prior node as
   * the selection and camera target.
   */
  const handleBack = useCallback(() => {
    setNavHistory((h) => {
      if (h.length === 0) return h;
      const prevId = h[h.length - 1];
      const prevNode = nodes.find((n) => n.id === prevId);
      if (!prevNode) return h.slice(0, -1);
      setSelectedNodeId(prevId);
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: { ...n.data, selected: n.id === prevId },
        })),
      );
      focusOnNode(prevNode, CLICK_NODE_ANCHOR, NODE_CLICK_ZOOM);
      return h.slice(0, -1);
    });
  }, [nodes, setNodes, focusOnNode]);

  // Breadcrumb labels — resolved at render time from the node store
  // so they stay in sync even when the underlying graph refreshes.
  const historyLabels = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n.data.label] as const));
    return navHistory
      .map((id) => byId.get(id))
      .filter((l): l is string => typeof l === "string");
  }, [navHistory, nodes]);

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
        <MiniMap
          pannable
          zoomable
          nodeColor={minimapNodeColor}
          maskColor="rgba(0,0,0,0.75)"
          style={{
            background: "var(--bonobo-color-dark-7)",
            borderRadius: 0,
            width: 200,
            height: 150,
          }}
        />
      </ReactFlow>

      <KMapLegend />

      <CanvasCameraControls
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onFitView={handleFitView}
        onReset={resetView}
      />

      {selectedNodeData && (
        <>
          <div
            className={classes.detailScrim}
            onClick={closeDetail}
            aria-hidden="true"
          />
          <KMapDetailPanel
            nodeData={selectedNodeData}
            nodes={nodes as Node<KMapNodeData>[]}
            edges={edges}
            onClose={closeDetail}
            onRefresh={refresh}
            onNavigate={handleNavigate}
            history={historyLabels}
            onBack={navHistory.length > 0 ? handleBack : undefined}
            width={sheetWidth}
            onWidthChange={handleWidthChange}
            builtinToolNames={builtinToolNames}
            onToolClick={handleToolClick}
          />
        </>
      )}

      <ToolSchemaModal
        toolName={selectedToolName}
        tools={toolCatalog}
        onClose={() => setSelectedToolName(null)}
      />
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
