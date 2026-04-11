import { useCallback, useEffect, useRef, useState } from "react";
import ForceGraph3D from "react-force-graph-3d";
import { GridHelper } from "three";
import { Loader, Text } from "@mantine/core";
import { useUIStore } from "../../stores/uiStore.js";
import {
  NODE_TYPE_LABELS,
  LINK_COLORS,
  nodeSize,
} from "./memoryGraphData";
import type { MemoryGraphNode, MemoryGraphLink } from "./memoryGraphData";
import { buildNodeObject, createGpuResources, disposeGpuResources } from "./memoryGraphRenderers";
import { useMemoryGraphData } from "./useMemoryGraphData";
import { useNodeAnimation } from "./useNodeAnimation";
import { MemoryLegend } from "./MemoryLegend";
import { MemoryStatsOverlay } from "./MemoryStatsOverlay";
import { MemoryDetailPanel } from "./MemoryDetailPanel";
import classes from "./MemoryGraphView.module.css";

// ── Type-safe cast helpers (avoid double `as unknown as` casts) ──

function asNode(node: { [key: string]: unknown }): MemoryGraphNode {
  return node as MemoryGraphNode;
}

function asLink(link: { [key: string]: unknown }): MemoryGraphLink {
  return link as MemoryGraphLink;
}

const NODE_REL_SIZE = 4;

function MemoryGraphInner() {
  const [selectedNode, setSelectedNode] = useState<MemoryGraphNode | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });

  // ── Extracted hooks ──────────────────────────────────────
  const {
    graphData,
    stats,
    loading,
    error,
    messages,
    activeConversationId,
    newNodeIds,
    graphRef,
  } = useMemoryGraphData();

  const { registerAnimation, onEngineTick } = useNodeAnimation();

  // ── GPU resource lifecycle ───────────────────────────────
  const gpuRef = useRef(createGpuResources());
  useEffect(() => {
    return () => disposeGpuResources(gpuRef.current);
  }, []);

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

  // ── Add grid to the scene + increase charge repulsion for spacing ──
  const gridAdded = useRef(false);
  useEffect(() => {
    const fg = graphRef.current;
    if (!fg || gridAdded.current) return;
    try {
      const scene = fg.scene?.() as object | undefined;
      if (scene && typeof scene === "object" && "add" in scene) {
        const addToScene = (obj: object) => (scene as { add: (o: object) => void }).add(obj);

        // Enclosed grid cube -- 6 faces so every angle has a grid backdrop
        const S = 2000;
        const D = 80;
        const center = 0x222238;
        const line = 0x1a1a2e;
        const H = S / 2;

        // Floor + Ceiling (XZ planes)
        const floor = new GridHelper(S, D, center, line);
        floor.position.y = -H;
        addToScene(floor);
        const ceil = new GridHelper(S, D, center, line);
        ceil.position.y = H;
        addToScene(ceil);

        // Back + Front walls (XY planes)
        const back = new GridHelper(S, D, center, line);
        back.rotation.x = Math.PI / 2;
        back.position.z = -H;
        addToScene(back);
        const front = new GridHelper(S, D, center, line);
        front.rotation.x = Math.PI / 2;
        front.position.z = H;
        addToScene(front);

        // Left + Right walls (YZ planes)
        const left = new GridHelper(S, D, center, line);
        left.rotation.z = Math.PI / 2;
        left.position.x = -H;
        addToScene(left);
        const right = new GridHelper(S, D, center, line);
        right.rotation.z = Math.PI / 2;
        right.position.x = H;
        addToScene(right);
        gridAdded.current = true;
      }
      // Increase charge repulsion so nodes spread apart
      const charge = fg.d3Force?.("charge") as { strength?: (v: number) => void } | undefined;
      if (charge && typeof charge.strength === "function") {
        charge.strength(-150);
      }
      // Increase link distance
      const link = fg.d3Force?.("link") as { distance?: (v: number) => void } | undefined;
      if (link && typeof link.distance === "function") {
        link.distance(60);
      }
    } catch {
      // Graph ref not ready yet
    }
  }, [graphRef]);

  // ── Custom Three.js node objects with animation ───────────

  const nodeThreeObject = useCallback((node: { [key: string]: unknown }) => {
    const n = asNode(node);
    const radius = nodeSize(n.tokens) * NODE_REL_SIZE;
    const { group, coreMesh } = buildNodeObject(n, radius, gpuRef.current);

    // If this is a freshly arrived node, start at scale 0 and register for animation
    if (newNodeIds.current.has(n.id)) {
      group.scale.set(0.01, 0.01, 0.01);
      registerAnimation(n.id, coreMesh, group);
    }

    return group;
  }, [newNodeIds, registerAnimation]);

  // ── Node click -> select + scroll chat ─────────────────────

  const handleNodeClick = useCallback(
    (node: { [key: string]: unknown }) => {
      const n = asNode(node);
      setSelectedNode((prev) => (prev?.id === n.id ? null : n));
      if (n.messageIndex != null && n.messageIndex >= 0) {
        useUIStore.getState().scrollToMessage(n.messageIndex);
      }
    },
    [],
  );

  const handleBackgroundClick = useCallback(() => {
    setSelectedNode(null);
  }, []);

  // ── Accessors ─────────────────────────────────────────────

  const getNodeLabel = useCallback((node: { [key: string]: unknown }) => {
    const n = asNode(node);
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
    const l = asLink(link);
    return LINK_COLORS[l.type] ?? "rgba(100,116,139,0.2)";
  }, []);

  const getLinkWidth = useCallback((link: { [key: string]: unknown }) => {
    const l = asLink(link);
    if (l.type === "sequence") return 0.3;
    if (l.type === "memory-link") return Math.max(0.4, l.similarity * 1.5);
    return Math.max(0.5, l.similarity * 2.5);
  }, []);

  const getLinkParticles = useCallback((link: { [key: string]: unknown }) => {
    const l = asLink(link);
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
              ref={graphRef}
              graphData={graphData}
              width={dimensions.width}
              height={dimensions.height}
              backgroundColor="#141620"
              nodeThreeObject={nodeThreeObject}
              nodeLabel={getNodeLabel}
              linkColor={getLinkColor}
              linkWidth={getLinkWidth}
              linkOpacity={0.6}
              linkDirectionalParticles={getLinkParticles}
              linkDirectionalParticleWidth={1.5}
              linkDirectionalParticleColor={getLinkColor}
              linkDirectionalParticleSpeed={0.005}
              onNodeClick={handleNodeClick}
              onBackgroundClick={handleBackgroundClick}
              onEngineTick={onEngineTick}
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
