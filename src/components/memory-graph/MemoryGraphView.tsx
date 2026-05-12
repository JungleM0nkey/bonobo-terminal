import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph3D from "react-force-graph-3d";
import { GridHelper } from "three";
import { forceCollide, forceX, forceY, forceZ } from "d3-force-3d";
import { Text } from "@bonobo/ui";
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
import { useNodeHighlight } from "./useNodeHighlight";
import { useMemoryGraphCamera } from "./useMemoryGraphCamera";
import { buildDetailContext } from "./memoryDetailContext";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import type { ChatMessage } from "../../types/chat.js";

const EMPTY_DETAIL_MESSAGES: ChatMessage[] = [];
import { MemoryLegend } from "./MemoryLegend";
import { ConversationSummaryPanel } from "./ConversationSummaryPanel";
import { MemoryDetailPanel } from "./MemoryDetailPanel";
import { CanvasCameraControls } from "../shared/CanvasCameraControls";
import { MemoryGraphLoadingOverlay, type LoadingPhase } from "./MemoryGraphLoadingOverlay";
import { MemoryLinkDetailPanel } from "@bonobo/ui";
import classes from "./MemoryGraphView.module.css";

/** d3-force mutates `link.source`/`link.target` from string IDs into the
 *  resolved node refs after the first tick. Normalize to the underlying id so
 *  hover/select state stays stable across ticks. */
function linkEndpointId(endpoint: unknown): string {
  if (typeof endpoint === "string") return endpoint;
  if (endpoint && typeof endpoint === "object" && "id" in endpoint) {
    return String((endpoint as { id: unknown }).id);
  }
  return "";
}

function linkKey(link: { source: unknown; target: unknown }): string {
  return `${linkEndpointId(link.source)}__${linkEndpointId(link.target)}`;
}

// ── Type-safe cast helpers (avoid double `as unknown as` casts) ──

function asNode(node: { [key: string]: unknown }): MemoryGraphNode {
  return node as MemoryGraphNode;
}

function asLink(link: { [key: string]: unknown }): MemoryGraphLink {
  return link as MemoryGraphLink;
}

const NODE_REL_SIZE = 4;

/** Link distance per link type. Kept at module scope so the setup effect and
 *  the graphData-change effect can re-assert the same configuration without
 *  duplicating literals. */
function linkDistanceFor(l: unknown): number {
  const type = (l as { type?: string }).type;
  if (type === "memory-link") return 250;
  if (type === "similarity") return 150;
  return 80; // sequence
}

function linkStrengthFor(l: unknown): number {
  return (l as { type?: string }).type === "memory-link" ? 0.5 : 0.7;
}

/** Brighter cyan for memory-links to make them readable against the dark
 *  background — the LINK_COLORS value from @bonobo/ui (0.4 alpha) is too
 *  subtle at the shorter distances we now use. Inline so we don't have to
 *  bump @bonobo/ui again for a color tweak. */
const MEMORY_LINK_COLOR = "rgba(34,211,238,0.7)";

function MemoryGraphInner() {
  const [selectedLinkKey, setSelectedLinkKey] = useState<string | null>(null);
  const [hoveredLinkKey, setHoveredLinkKey] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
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

  // Identify the conversation's seed: the user node with the lowest
  // messageIndex. Rendered with a distinct amber accent instead of plain blue.
  const originalPromptId = useMemo(() => {
    let earliest: MemoryGraphNode | null = null;
    for (const node of graphData.nodes) {
      if (node.type !== "user") continue;
      if (node.messageIndex == null) continue;
      if (!earliest || node.messageIndex < (earliest.messageIndex ?? Infinity)) {
        earliest = node;
      }
    }
    return earliest?.id ?? null;
  }, [graphData.nodes]);

  const {
    cameraReady,
    selectedNodeId,
    selectedNode,
    nextResetMode,
    focusNode,
    fitAll,
    zoomIn,
    zoomOut,
    resetCycle,
    handleEngineStop,
  } = useMemoryGraphCamera({ graphRef, graphData, originalPromptId, activeConversationId });

  // ── Loading phase tracking ─────────────────────────────
  // Drives the LoadingOverlay's dynamic label/progress. Resets on conversation
  // change so the wireframe + label re-animate from scratch for each new graph.
  const [engineHasTicked, setEngineHasTicked] = useState(false);
  const [engineHasStopped, setEngineHasStopped] = useState(false);
  useEffect(() => {
    setEngineHasTicked(false);
    setEngineHasStopped(false);
  }, [activeConversationId]);

  const loadingPhase: LoadingPhase = useMemo(() => {
    if (loading) return "fetching";
    if (graphData.nodes.length === 0) return "init";
    if (dimensions.width === 0 || dimensions.height === 0) return "mounting";
    if (!engineHasTicked) return "warmup";
    if (!engineHasStopped) return "rendering";
    return "framing";
  }, [loading, graphData.nodes.length, dimensions.width, dimensions.height, engineHasTicked, engineHasStopped]);

  // Drive selection/hover ring opacities + core emissive each frame.
  useNodeHighlight({
    nodes: graphData.nodes,
    selectedNodeId,
    hoveredNodeId,
  });

  // ── Extended context for the detail panel ────────────────
  const activeConversation = useConversationStore((s) =>
    s.activeConversationId ? s.conversations.get(s.activeConversationId) ?? null : null,
  );
  // Phase D2: messages live on a separate top-level store field.
  const activeMessages = useConversationStore((s) =>
    s.activeMessagesConvId === s.activeConversationId ? s.activeMessages : EMPTY_DETAIL_MESSAGES,
  );
  const userName = useSettingsStore((s) => s.username);
  const userAvatarId = useSettingsStore((s) => s.userAvatarId);
  const detailExtras = useMemo(
    () => buildDetailContext(selectedNode, activeConversation, activeMessages, userName, userAvatarId),
    [selectedNode, activeConversation, activeMessages, userName, userAvatarId],
  );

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
  // ForceGraph3D attaches the ref asynchronously after mount, so useEffect
  // fires before graphRef.current is populated. Poll until it's available.
  // Two flags so a throw in force setup doesn't cause grids to be re-added
  // on the next retry (which would duplicate every grid mesh).
  const gridAdded = useRef(false);
  const forcesApplied = useRef(false);
  // Track the six GridHelpers + the scene they were added to so unmount can
  // remove them and dispose their geometry/material. GridHelper is a `LineSegments`,
  // so its `material` is a single `LineBasicMaterial` (not an array).
  const gridHelpersRef = useRef<GridHelper[]>([]);
  const gridSceneRef = useRef<{ remove: (o: object) => void } | null>(null);
  useEffect(() => {
    if (gridAdded.current && forcesApplied.current) return;
    if (dimensions.width === 0 || dimensions.height === 0) return;
    let cancelled = false;
    // Latest pending retry handle. Cleared on cleanup so a queued callback
    // can't fire post-unmount against a disposed graph.
    let retryHandle: ReturnType<typeof setTimeout> | null = null;
    const attempt = (tries: number) => {
      if (cancelled || (gridAdded.current && forcesApplied.current)) return;
      const fg = graphRef.current;
      if (!fg) {
        if (tries < 40) retryHandle = setTimeout(() => attempt(tries + 1), 100);
        return;
      }
      runSetup(fg);
      if (!forcesApplied.current && tries < 40) {
        retryHandle = setTimeout(() => attempt(tries + 1), 100);
      }
    };
    const runSetup = (fg: NonNullable<typeof graphRef.current>) => {
    try {
      if (!gridAdded.current) {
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
          gridHelpersRef.current = [floor, ceil, back, front, left, right];
          gridSceneRef.current = scene as unknown as { remove: (o: object) => void };
          gridAdded.current = true;
        }
      }
      // Moderate charge — keeps the conversation core (user/assistant/tool)
      // tight enough to read as a unit. Charge is not exposed as a prop so we
      // must mutate the internal force; this one is safe because the library
      // doesn't rebuild the charge force on graphData updates.
      const charge = fg.d3Force?.("charge") as { strength?: (v: number) => void } | undefined;
      if (charge && typeof charge.strength === "function") {
        charge.strength(-600);
      }
      // Collide prevents overlapping nodes. Generous padding on memory nodes
      // keeps the outer shell breathable; conversation core uses small padding.
      const setForce = fg.d3Force as unknown as ((name: string, force: unknown) => void) | undefined;
      if (typeof setForce === "function") {
        setForce(
          "collide",
          forceCollide((n) => {
            const node = n as { tokens?: number; type?: string };
            const base = nodeSize(node.tokens ?? 0) * NODE_REL_SIZE;
            const pad = node.type === "memory" ? 70 : 10;
            return base + pad;
          }),
        );
        // Soft per-axis pull toward origin (0.05) so the cluster centroid
        // stays near the middle of the grid cube without aggressively
        // re-translating every tick. Lets the layout breathe while
        // preventing the slow drift that puts the cluster in a corner.
        setForce("x", forceX(0).strength(0.05));
        setForce("y", forceY(0).strength(0.05));
        setForce("z", forceZ(0).strength(0.05));
      }
      // Configure link force directly — the linkDistance/linkStrength props
      // on react-force-graph-3d are not honored by this library version
      // (verified via d3Force probe: distance stays at d3 default 30). Set
      // the fn on the force instance so each tick reads it per-link.
      const linkForce = fg.d3Force?.("link") as {
        distance?: (fn: (l: unknown) => number) => void;
        strength?: (fn: (l: unknown) => number) => void;
      } | undefined;
      if (linkForce) {
        linkForce.distance?.(linkDistanceFor);
        linkForce.strength?.(linkStrengthFor);
      }
      const reheat = (fg as { d3ReheatSimulation?: () => void }).d3ReheatSimulation;
      if (typeof reheat === "function") reheat.call(fg);
      // Initial framing is handled by useGraphCamera (snapshot restore on
      // remount, or auto-focus to seed on first onEngineStop).

      // Mark forces done only after all force mutations succeeded so that
      // a partial-throw scenario retries forces without re-adding grids.
      forcesApplied.current = true;
    } catch {
      // Graph ref not ready yet — retry on the next poll. Grid is guarded
      // by its own flag so it's not re-added even if forces failed.
    }
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (retryHandle != null) {
        clearTimeout(retryHandle);
        retryHandle = null;
      }
      // Dispose the six GridHelpers' GPU resources. GridHelper extends
      // LineSegments — geometry + (single) material own GPU memory that
      // doesn't get freed when the scene is detached. `GridHelper.dispose()`
      // (since three r166) frees both in one call.
      const scene = gridSceneRef.current;
      for (const helper of gridHelpersRef.current) {
        if (scene) scene.remove(helper);
        (helper as unknown as { dispose: () => void }).dispose();
      }
      gridHelpersRef.current = [];
      gridSceneRef.current = null;
    };
  }, [graphRef, dimensions.width, dimensions.height]);

  // Re-apply link force config whenever nodes/links change — the library may
  // rebuild the link force on graphData updates, wiping our distance/strength
  // functions. This re-asserts them after each refresh.
  useEffect(() => {
    const fg = graphRef.current;
    if (!fg) return;
    const linkForce = fg.d3Force?.("link") as {
      distance?: (fn: (l: unknown) => number) => void;
      strength?: (fn: (l: unknown) => number) => void;
    } | undefined;
    if (!linkForce) return;
    linkForce.distance?.(linkDistanceFor);
    linkForce.strength?.(linkStrengthFor);
  }, [graphRef, graphData.nodes.length, graphData.links.length]);

  // ── Custom Three.js node objects with animation ───────────

  const nodeThreeObject = useCallback((node: { [key: string]: unknown }) => {
    const n = asNode(node);
    const radius = nodeSize(n.tokens) * NODE_REL_SIZE;
    const isOriginalPrompt = n.id === originalPromptId;
    const { group, coreMesh } = buildNodeObject(n, radius, gpuRef.current, isOriginalPrompt);

    // If this is a freshly arrived node, start at scale 0 and register for animation
    if (newNodeIds.current.has(n.id)) {
      group.scale.set(0.01, 0.01, 0.01);
      registerAnimation(n.id, coreMesh, group);
    }

    return group;
  }, [newNodeIds, registerAnimation, originalPromptId]);

  // ── Node click -> focus camera + select + scroll chat ─────

  /** Shared focus + scroll handler used by both the 3D scene
   *  (`onNodeClick`) and the summary-panel row clicks. Re-clicking the
   *  centered node deselects + pulls the camera back; otherwise focus the
   *  node and emit a scroll signal when the node maps to a real message. */
  const handleNodeSelect = useCallback(
    (n: MemoryGraphNode) => {
      setSelectedLinkKey(null);
      if (selectedNodeId === n.id) {
        fitAll();
        return;
      }
      focusNode(n);
      if (n.messageIndex != null && n.messageIndex >= 0) {
        useUIStore.getState().scrollToMessage(n.messageIndex);
      }
    },
    [selectedNodeId, focusNode, fitAll],
  );

  const handleNodeClick = useCallback(
    (node: { [key: string]: unknown }) => handleNodeSelect(asNode(node)),
    [handleNodeSelect],
  );

  const handleBackgroundClick = useCallback(() => {
    setSelectedLinkKey(null);
    fitAll();
  }, [fitAll]);

  const handleNodeHover = useCallback((node: { [key: string]: unknown } | null) => {
    setHoveredNodeId(node ? asNode(node).id : null);
  }, []);

  /** Wrap onEngineTick/onEngineStop so the loading overlay's phase can
   *  advance through "warmup" → "rendering" → "framing". The animation hook
   *  still gets every tick. */
  const handleEngineTick = useCallback(() => {
    if (!engineHasTicked) setEngineHasTicked(true);
    onEngineTick();
  }, [engineHasTicked, onEngineTick]);

  const handleEngineStopWrapped = useCallback(() => {
    setEngineHasStopped(true);
    handleEngineStop();
  }, [handleEngineStop]);

  // ── Accessors ─────────────────────────────────────────────

  const getNodeLabel = useCallback((node: { [key: string]: unknown }) => {
    const n = asNode(node);
    const typeLabel = n.id === originalPromptId ? "Original prompt" : (NODE_TYPE_LABELS[n.type] ?? n.type);
    const kept = n.kept ? "Kept" : "Trimmed";
    const relevance = n.relevance > 0 ? ` | Relevance: ${(n.relevance * 100).toFixed(0)}%` : "";
    const tokens = n.tokens > 0 ? ` | ${n.tokens} tokens` : "";
    const preview = n.label.length > 120 ? n.label.slice(0, 120) + "..." : n.label;
    return `<div style="background:rgba(30,30,46,0.95);padding:8px 12px;border:1px solid rgba(255,255,255,0.1);max-width:300px;font-size:12px;color:#e2e8f0;">
<div style="font-weight:600;margin-bottom:4px;">${typeLabel}</div>
<div style="color:rgba(203,213,225,0.8);font-size:11px;white-space:pre-wrap;word-break:break-word;">${preview}</div>
<div style="margin-top:4px;font-size:10px;color:rgba(148,163,184,0.7);">${kept}${relevance}${tokens}</div>
</div>`;
  }, [originalPromptId]);

  const getLinkColor = useCallback((link: { [key: string]: unknown }) => {
    const l = asLink(link);
    const key = linkKey(l);
    // Bright cyan highlight for the active link (hover/selected); subtle
    // dimming for everything else when something is active.
    if (key === selectedLinkKey || key === hoveredLinkKey) return "#22d3ee";
    if (selectedLinkKey || hoveredLinkKey) return "rgba(100,116,139,0.18)";
    // Memory-link gets a brighter cyan than the @bonobo/ui default so users
    // can actually trace which conversation node a chunk attaches to.
    if (l.type === "memory-link") return MEMORY_LINK_COLOR;
    return LINK_COLORS[l.type] ?? "rgba(100,116,139,0.2)";
  }, [selectedLinkKey, hoveredLinkKey]);

  const getLinkWidth = useCallback((link: { [key: string]: unknown }) => {
    const l = asLink(link);
    const key = linkKey(l);
    const baseWidth =
      l.type === "sequence" ? 0.3
      : l.type === "memory-link" ? Math.max(1.5, l.similarity * 3)
      : Math.max(0.5, l.similarity * 2.5);
    if (key === selectedLinkKey) return Math.max(2.5, baseWidth * 4);
    if (key === hoveredLinkKey) return Math.max(2, baseWidth * 3);
    return baseWidth;
  }, [selectedLinkKey, hoveredLinkKey]);

  /** Particles convey direction + animation. Memory-links get 3 (one more
   *  than similarity) so they read as "actively flowing into memory" rather
   *  than a static line. Three on a 250-distance link gives a clear rhythm. */
  const getLinkParticles = useCallback((link: { [key: string]: unknown }) => {
    const l = asLink(link);
    if (l.type === "memory-link") return 3;
    if (l.type === "similarity") return 2;
    return 0;
  }, []);

  const handleLinkHover = useCallback((link: { [key: string]: unknown } | null) => {
    setHoveredLinkKey(link ? linkKey(asLink(link)) : null);
  }, []);

  const handleLinkClick = useCallback((link: { [key: string]: unknown }) => {
    const key = linkKey(asLink(link));
    setSelectedLinkKey((prev) => (prev === key ? null : key));
    // Opening a link panel supersedes any open node panel; pull camera back so
    // both endpoints are visible while the link panel is open.
    if (selectedNodeId) fitAll();
  }, [selectedNodeId, fitAll]);

  // Snapshot the selected link + endpoint nodes once the key resolves so the
  // panel reads from stable refs even as d3 keeps mutating link endpoints.
  const selectedLink = selectedLinkKey
    ? graphData.links.find((l) => linkKey(l) === selectedLinkKey) ?? null
    : null;
  const selectedLinkSource = selectedLink
    ? graphData.nodes.find((n) => n.id === linkEndpointId(selectedLink.source)) ?? null
    : null;
  const selectedLinkTarget = selectedLink
    ? graphData.nodes.find((n) => n.id === linkEndpointId(selectedLink.target)) ?? null
    : null;

  // Empty/error states get their own placeholders (no value in showing the
  // wireframe loader when there's nothing to load).
  if (!activeConversationId || (messages.length === 0 && !loading)) {
    return (
      <div ref={containerRef} className={classes.wrapper}>
        <div className={classes.placeholder}>
          <Text c="dimmed" size="sm">
            Start a conversation to see the memory graph.
          </Text>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div ref={containerRef} className={classes.wrapper}>
        <div className={classes.placeholder}>
          <Text size="sm" c="red">
            {error}
          </Text>
        </div>
      </div>
    );
  }

  // The loading overlay covers the canvas through every pre-ready phase:
  // fetch → mount → engine warmup → engine cooldown → camera framing.
  const showOverlay = !cameraReady;

  return (
    <div ref={containerRef} className={classes.wrapper}>
      {dimensions.width > 0 && dimensions.height > 0 && graphData.nodes.length > 0 && (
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
          onNodeHover={handleNodeHover}
          onBackgroundClick={handleBackgroundClick}
          onLinkHover={handleLinkHover}
          onLinkClick={handleLinkClick}
          onEngineTick={handleEngineTick}
          onEngineStop={handleEngineStopWrapped}
          enableNodeDrag={false}
          cooldownTicks={400}
          d3AlphaDecay={0.01}
          d3VelocityDecay={0.3}
        />
      )}

      <MemoryLegend />

      {stats && messages.length > 0 && (
        <ConversationSummaryPanel
          stats={stats}
          nodes={graphData.nodes}
          selectedNodeId={selectedNodeId}
          onNodeSelect={handleNodeSelect}
        />
      )}

      {selectedNode && (
        <MemoryDetailPanel node={selectedNode} onClose={fitAll} {...detailExtras} />
      )}

      {!selectedNode && selectedLink && (
        <MemoryLinkDetailPanel
          link={selectedLink}
          sourceNode={selectedLinkSource}
          targetNode={selectedLinkTarget}
          onClose={() => setSelectedLinkKey(null)}
        />
      )}

      <CanvasCameraControls
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onFitView={fitAll}
        onReset={resetCycle}
        resetTitle={nextResetMode === "seed" ? "Reset to original prompt" : "Fit all nodes"}
      />

      {/* Single overlay covers the canvas through every pre-ready phase
          (fetch → mount → engine warmup → cooldown → camera framing). */}
      {showOverlay && <MemoryGraphLoadingOverlay phase={loadingPhase} />}
    </div>
  );
}

export function MemoryGraphView() {
  return <MemoryGraphInner />;
}
