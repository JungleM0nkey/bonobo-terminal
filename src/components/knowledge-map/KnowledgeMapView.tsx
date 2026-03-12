import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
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
import {
  IconBrain,
  IconFileDescription,
  IconStack2,
  IconTool,
  IconListCheck,
  IconHistory,
  IconBinaryTree2,
  IconTerminal2,
  IconVectorBezier2,
  IconFileAnalytics,
  IconTerminal,
  IconSearch,
  IconDeviceSdCard,
  IconWorld,
  IconBrowser,
  IconServer2,
  IconPlug,
  IconX,
  IconMap,
  IconChevronDown,
  IconChevronUp,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { buildGraph, type KnowledgeMapResponse, type KMapNodeData, type NodeCategory } from "./knowledgeMapData";
import { KMapNode } from "./KMapNode";
import classes from "./KnowledgeMapView.module.css";

const nodeTypes: NodeTypes = { kmap: KMapNode };

const POLL_INTERVAL = 60_000;
const FIT_VIEW_OPTS = { padding: 0.25, duration: 400 };

/* ── Icon registry (shared with KMapNode for the detail panel) ── */
const ICON_MAP: Record<string, ComponentType<{ size?: number; stroke?: number }>> = {
  brain: IconBrain,
  "file-description": IconFileDescription,
  "stack-2": IconStack2,
  tool: IconTool,
  "list-check": IconListCheck,
  history: IconHistory,
  "binary-tree-2": IconBinaryTree2,
  "terminal-2": IconTerminal2,
  "vector-bezier-2": IconVectorBezier2,
  "file-analytics": IconFileAnalytics,
  terminal: IconTerminal,
  search: IconSearch,
  "device-sd-card": IconDeviceSdCard,
  world: IconWorld,
  browser: IconBrowser,
  "server-2": IconServer2,
  plug: IconPlug,
};

const CATEGORY_COLOR: Record<NodeCategory, string> = {
  llm: "#f59e0b",
  system: "#a855f7",
  context: "#3b82f6",
  tools: "#10b981",
  mcp: "#06b6d4",
};

const CATEGORY_LABEL: Record<NodeCategory, string> = {
  llm: "Language Model",
  system: "System",
  context: "Context",
  tools: "Tools",
  mcp: "MCP",
};

const STATUS_LABEL: Record<string, string> = {
  online: "Online",
  idle: "Idle",
  offline: "Offline",
};

/* ── Legend component ── */
function Legend() {
  const [expanded, setExpanded] = useState(false);
  const categories: NodeCategory[] = ["llm", "system", "context", "tools", "mcp"];

  return (
    <div className={`${classes.legend} ${expanded ? classes.legendExpanded : ""}`}>
      <button
        className={classes.legendToggle}
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? "Collapse legend" : "Expand legend"}
      >
        <IconMap size={13} stroke={1.5} />
        <span className={classes.legendToggleLabel}>Legend</span>
        {expanded ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}
      </button>
      {expanded && (
        <div className={classes.legendBody}>
          <div className={classes.legendTitle}>Status</div>
          <div className={classes.legendRow}>
            <div className={`${classes.legendDot} ${classes.legendDotOnline}`} />
            <span className={classes.legendLabel}>Online</span>
          </div>
          <div className={classes.legendRow}>
            <div className={`${classes.legendDot} ${classes.legendDotIdle}`} />
            <span className={classes.legendLabel}>Idle</span>
          </div>
          <div className={classes.legendRow}>
            <div className={`${classes.legendDot} ${classes.legendDotOffline}`} />
            <span className={classes.legendLabel}>Offline</span>
          </div>
          <div className={classes.legendDivider} />
          <div className={classes.legendTitle}>Category</div>
          {categories.map((cat) => (
            <div key={cat} className={classes.legendCatRow}>
              <div
                className={classes.legendCatSwatch}
                style={{ background: CATEGORY_COLOR[cat] }}
              />
              <span className={classes.legendLabel}>{CATEGORY_LABEL[cat]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Node detail panel ── */
function NodeDetailPanel({
  nodeData,
  onClose,
}: {
  nodeData: KMapNodeData;
  onClose: () => void;
}) {
  const IconComponent = ICON_MAP[nodeData.icon];
  const catColor = CATEGORY_COLOR[nodeData.category] ?? "#64748b";
  const statusColor =
    nodeData.status === "online" ? "#14b8a6" :
    nodeData.status === "idle" ? "#3b82f6" : "#64748b";

  return (
    <div className={classes.detailPanel}>
      <button className={classes.detailClose} onClick={onClose} title="Close">
        <IconX size={14} />
      </button>

      <div className={classes.detailHeader}>
        <div
          className={classes.detailIconWrap}
          style={{ background: `color-mix(in srgb, ${catColor} 15%, transparent)`, color: catColor }}
        >
          {IconComponent && <IconComponent size={22} stroke={1.5} />}
        </div>
        <div className={classes.detailHeaderText}>
          <div className={classes.detailTitle}>
            {nodeData.label}
            {nodeData.badge && (
              <span className={classes.detailBadge} style={{ background: catColor }}>
                {nodeData.badge}
              </span>
            )}
          </div>
          <div className={classes.detailStatus} style={{ color: statusColor }}>
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: statusColor,
                display: "inline-block",
              }}
            />
            {STATUS_LABEL[nodeData.status] ?? nodeData.status}
            {nodeData.detail && (
              <span style={{ color: "rgba(148,163,184,0.6)", marginLeft: 4 }}>
                {nodeData.detail}
              </span>
            )}
          </div>
        </div>
      </div>

      {nodeData.description && (
        <>
          <div className={classes.detailSeparator} />
          <div className={classes.detailDescription}>{nodeData.description}</div>
        </>
      )}

      {nodeData.items && nodeData.items.length > 0 && (
        <>
          <div className={classes.detailSeparator} />
          <div className={classes.detailItemsLabel}>
            {nodeData.category === "mcp" ? "Tools" : "Components"}
          </div>
          <ul
            className={classes.detailItemsList}
            style={{ "--panel-cat-color": catColor } as React.CSSProperties}
          >
            {nodeData.items.map((item, i) => (
              <li key={i} className={classes.detailItem}>{item}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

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
        // Mark the clicked node as selected (uses functional updater to avoid stale closure)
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

  // Close detail panel
  const closeDetail = useCallback(() => {
    setSelectedNodeId(null);
    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        data: { ...n.data, selected: false },
      })),
    );
  }, [setNodes]);

  // Click on pane (empty space) → deselect
  const onPaneClick = useCallback(() => {
    closeDetail();
  }, [closeDetail]);

  // ── Neighbor highlighting on hover ──
  const onNodeMouseEnter: NodeMouseHandler = useCallback(
    (_event, node) => {
      const connectedNodeIds = new Set<string>();
      connectedNodeIds.add(node.id);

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
              ? { stroke: "rgba(148,163,184,0.9)", strokeWidth: 2 }
              : { stroke: "rgba(100,116,139,0.12)", strokeWidth: 1 },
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

  // ── MiniMap node color by category (with online brightness boost) ──
  const minimapNodeColor = useCallback((node: Node) => {
    const data = node.data as unknown as KMapNodeData;
    const catColor = CATEGORY_COLOR[data.category] ?? "#6b7280";
    // Offline nodes get dimmed version
    if (data.status === "offline") return "#4b5563";
    return catColor;
  }, []);

  const defaultEdgeOptions = useMemo(
    () => ({
      type: "smoothstep",
      style: {
        stroke: "rgba(100,116,139,0.4)",
        strokeWidth: 1.5,
      },
    }),
    [],
  );

  // Find selected node data for detail panel
  const selectedNode = selectedNodeId
    ? nodes.find((n) => n.id === selectedNodeId)
    : null;
  const selectedNodeData = selectedNode
    ? (selectedNode.data as unknown as KMapNodeData)
    : null;

  if (loading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
        <Loader size="sm" />
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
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
        style={{ background: "#0B0D17" }}
      >
        <Background
          id="dots"
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="rgba(255,255,255,0.05)"
        />
        <Background
          id="lines"
          variant={BackgroundVariant.Lines}
          gap={100}
          size={1}
          color="rgba(255,255,255,0.03)"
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

      {/* Legend above minimap */}
      <Legend />

      {/* Detail panel (right side, on node click) */}
      {selectedNodeData && (
        <NodeDetailPanel nodeData={selectedNodeData} onClose={closeDetail} />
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
