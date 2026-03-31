import { useCallback, useEffect, useRef, useState } from "react";
import ForceGraph3D from "react-force-graph-3d";
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DodecahedronGeometry,
  GridHelper,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshPhongMaterial,
  OctahedronGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
} from "three";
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

/** Duration (ms) for new-node scale-in animation. */
const NODE_ANIM_MS = 600;

/** Easing: cubic ease-out. */
function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

// ── Type-safe cast helpers (avoid double `as unknown as` casts) ──

function asNode(node: { [key: string]: unknown }): MemoryGraphNode {
  return node as MemoryGraphNode;
}

function asLink(link: { [key: string]: unknown }): MemoryGraphLink {
  return link as MemoryGraphLink;
}

// ── Icon sprite factory ────────────────────────────────────

const ICON_SIZE = 128;

/** Draw a simple icon for each node type on a canvas. */
function drawNodeIcon(ctx: CanvasRenderingContext2D, type: MemoryGraphNode["type"]) {
  const S = ICON_SIZE;
  const cx = S / 2;
  const cy = S / 2;
  // Scale factor -- icons designed at 64px base, scale for current canvas
  const k = S / 64;
  ctx.clearRect(0, 0, S, S);
  ctx.strokeStyle = "#fff";
  ctx.fillStyle = "#fff";
  ctx.lineWidth = 3 * k;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (type) {
    case "system": {
      // Shield icon
      const w = 18 * k, h = 22 * k;
      ctx.beginPath();
      ctx.moveTo(cx, cy - h / 2);
      ctx.lineTo(cx + w / 2, cy - h / 2 + 6 * k);
      ctx.lineTo(cx + w / 2, cy + 4 * k);
      ctx.quadraticCurveTo(cx, cy + h / 2, cx, cy + h / 2);
      ctx.quadraticCurveTo(cx, cy + h / 2, cx - w / 2, cy + 4 * k);
      ctx.lineTo(cx - w / 2, cy - h / 2 + 6 * k);
      ctx.closePath();
      ctx.stroke();
      // Checkmark inside
      ctx.beginPath();
      ctx.moveTo(cx - 5 * k, cy + 1 * k);
      ctx.lineTo(cx - 1 * k, cy + 5 * k);
      ctx.lineTo(cx + 6 * k, cy - 4 * k);
      ctx.stroke();
      break;
    }
    case "user": {
      // Person silhouette
      ctx.beginPath();
      ctx.arc(cx, cy - 6 * k, 7 * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 12 * k, cy + 14 * k);
      ctx.quadraticCurveTo(cx - 12 * k, cy + 2 * k, cx, cy + 4 * k);
      ctx.quadraticCurveTo(cx + 12 * k, cy + 2 * k, cx + 12 * k, cy + 14 * k);
      ctx.stroke();
      break;
    }
    case "assistant": {
      // Robot head
      const bw = 20 * k, bh = 16 * k;
      const bx = cx - bw / 2, by = cy - bh / 2 + 2 * k;
      ctx.strokeRect(bx, by, bw, bh);
      // Eyes
      ctx.fillRect(cx - 6 * k, by + 5 * k, 4 * k, 4 * k);
      ctx.fillRect(cx + 2 * k, by + 5 * k, 4 * k, 4 * k);
      // Antenna
      ctx.beginPath();
      ctx.moveTo(cx, by);
      ctx.lineTo(cx, by - 8 * k);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, by - 9 * k, 2.5 * k, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "tool": {
      // Wrench
      ctx.beginPath();
      ctx.moveTo(cx + 9 * k, cy - 9 * k);
      ctx.lineTo(cx - 5 * k, cy + 5 * k);
      ctx.lineTo(cx - 9 * k, cy + 9 * k);
      ctx.stroke();
      // Wrench head
      ctx.beginPath();
      ctx.arc(cx + 9 * k, cy - 9 * k, 5 * k, -Math.PI * 0.8, Math.PI * 0.3);
      ctx.stroke();
      // Handle end
      ctx.beginPath();
      ctx.arc(cx - 9 * k, cy + 9 * k, 3 * k, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "memory": {
      // Brain / neural node
      ctx.beginPath();
      ctx.arc(cx, cy, 10 * k, 0, Math.PI * 2);
      ctx.stroke();
      // Inner connections
      ctx.beginPath();
      ctx.moveTo(cx - 6 * k, cy - 3 * k);
      ctx.quadraticCurveTo(cx, cy - 8 * k, cx + 6 * k, cy - 3 * k);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 6 * k, cy + 3 * k);
      ctx.quadraticCurveTo(cx, cy + 8 * k, cx + 6 * k, cy + 3 * k);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - 6 * k);
      ctx.lineTo(cx, cy + 6 * k);
      ctx.stroke();
      break;
    }
  }
}

/** Create the appropriate geometry for each node type (pure, no closures). */
function makeGeometry(type: MemoryGraphNode["type"], r: number): BufferGeometry {
  switch (type) {
    case "system":    return new OctahedronGeometry(r, 0);               // diamond
    case "user":      return new BoxGeometry(r * 1.4, r * 1.4, r * 1.4); // cube
    case "assistant": return new IcosahedronGeometry(r, 1);              // smooth 20-face
    case "tool":      return new TorusGeometry(r, r * 0.35, 12, 24);    // ring
    case "memory":    return new DodecahedronGeometry(r, 0);             // crystal
    default:          return new SphereGeometry(r, 16, 12);
  }
}

// ── Animated node helpers ────────────────────────────────────

interface AnimEntry {
  mesh: Mesh;
  startTime: number;
  group?: Group;
}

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
  const graphRef = useRef<ForceGraph3D | null>(null);

  /** Texture cache for icon sprites -- disposed on unmount. */
  const textureCacheRef = useRef(new Map<string, CanvasTexture>());
  /** Tracked geometries -- disposed on unmount. */
  const geometriesRef = useRef(new Set<BufferGeometry>());

  /** Set of node IDs currently animating in. */
  const newNodeIds = useRef<Set<string>>(new Set());
  /** Active scale-in animations keyed by node ID. */
  const animating = useRef<Map<string, AnimEntry>>(new Map());
  /** Previous node ID set -- used to detect new arrivals. */
  const prevNodeIds = useRef<Set<string>>(new Set());

  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const messages = useAppStore((s) => {
    const conv = s.conversations.get(s.activeConversationId ?? "");
    return conv?.messages ?? EMPTY_MESSAGES;
  });

  // ── GPU resource disposal on unmount ──────────────────────
  const materialsRef = useRef(new Set<MeshPhongMaterial | SpriteMaterial>());
  useEffect(() => {
    return () => {
      for (const geo of geometriesRef.current) geo.dispose();
      geometriesRef.current.clear();
      for (const mat of materialsRef.current) mat.dispose();
      materialsRef.current.clear();
      for (const tex of textureCacheRef.current.values()) tex.dispose();
      textureCacheRef.current.clear();
    };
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
      const scene = fg.scene();
      if (scene && "add" in scene) {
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
      const charge = fg.d3Force("charge");
      if (charge && typeof (charge as { strength?: unknown }).strength === "function") {
        (charge as { strength: (v: number) => void }).strength(-150);
      }
      // Increase link distance
      const link = fg.d3Force("link");
      if (link && typeof (link as { distance?: unknown }).distance === "function") {
        (link as { distance: (v: number) => void }).distance(60);
      }
    } catch {
      // Graph ref not ready yet
    }
  }, []);

  // ── Icon texture (instance-scoped cache) ──────────────────

  const getIconTexture = useCallback((type: MemoryGraphNode["type"]): CanvasTexture => {
    const cache = textureCacheRef.current;
    const cached = cache.get(type);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const ctx = canvas.getContext("2d")!;
    drawNodeIcon(ctx, type);
    const tex = new CanvasTexture(canvas);
    cache.set(type, tex);
    return tex;
  }, []);

  const makeIconSprite = useCallback((type: MemoryGraphNode["type"], size: number): Sprite => {
    const mat = new SpriteMaterial({
      map: getIconTexture(type),
      transparent: true,
      depthWrite: false,
      depthTest: false,
      sizeAttenuation: true,
    });
    materialsRef.current.add(mat);
    const sprite = new Sprite(mat);
    sprite.renderOrder = 999;
    // Scale sprite to be clearly visible -- fill most of the node
    const s = size * 1.1;
    sprite.scale.set(s, s, 1);
    return sprite;
  }, [getIconTexture]);

  // ── Merge graph data with position preservation ──────────

  const mergeGraphData = useCallback(
    (incoming: { nodes: MemoryGraphNode[]; links: MemoryGraphLink[] }) => {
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
          const sim = fg.d3Force?.("simulation");
          if (sim && typeof (sim as { alpha?: unknown }).alpha === "function") {
            (sim as { alpha: (v: number) => void }).alpha(0.15);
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
  useEffect(() => {
    const handler = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(fetchGraph, GRAPH_POST_RESPONSE_MS);
    };
    window.addEventListener("ta:message-complete", handler);
    return () => window.removeEventListener("ta:message-complete", handler);
  }, [fetchGraph]);

  // ── Node click -> select + scroll chat ─────────────────────

  const handleNodeClick = useCallback(
    (node: { [key: string]: unknown }) => {
      const n = asNode(node);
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

  // ── Custom Three.js node objects with animation ───────────

  const NODE_REL_SIZE = 4;

  const nodeThreeObject = useCallback((node: { [key: string]: unknown }) => {
    const n = asNode(node);
    const radius = nodeSize(n.tokens) * NODE_REL_SIZE;
    const baseColor = NODE_COLORS[n.type] ?? "#64748b";
    const opacity = n.kept || n.type === "memory" ? 0.9 : 0.3;
    const color = new Color(baseColor);

    // Solid core mesh
    const geo = makeGeometry(n.type, radius);
    geometriesRef.current.add(geo);
    const mat = new MeshPhongMaterial({
      color,
      transparent: true,
      opacity,
      emissive: color,
      emissiveIntensity: 0,
      shininess: 30,
    });
    materialsRef.current.add(mat);
    const core = new Mesh(geo, mat);

    // Wireframe halo -- slightly larger, semi-transparent
    const haloGeo = makeGeometry(n.type, radius * 1.25);
    geometriesRef.current.add(haloGeo);
    const haloMat = new MeshPhongMaterial({
      color,
      transparent: true,
      opacity: opacity * 0.15,
      wireframe: true,
    });
    materialsRef.current.add(haloMat);
    const halo = new Mesh(haloGeo, haloMat);

    // Icon sprite -- billboard that always faces camera, renders on top
    const icon = makeIconSprite(n.type, radius);

    const group = new Group();
    group.add(core);
    group.add(halo);
    group.add(icon);

    // If this is a freshly arrived node, start at scale 0 and register for animation
    if (newNodeIds.current.has(n.id)) {
      group.scale.set(0.01, 0.01, 0.01);
      animating.current.set(n.id, { mesh: core, startTime: performance.now(), group });
    }

    return group;
  }, [makeIconSprite]);

  // ── Engine tick: drive scale-in + glow animations ─────────

  const onEngineTick = useCallback(() => {
    if (animating.current.size === 0) return;
    const now = performance.now();

    for (const [id, entry] of animating.current) {
      const elapsed = now - entry.startTime;
      const t = Math.min(1, elapsed / NODE_ANIM_MS);
      const s = easeOut(t);

      // Scale the group if present, otherwise the mesh directly
      const target = entry.group ?? entry.mesh;
      target.scale.set(s, s, s);

      // Bright glow that fades out
      const mat = entry.mesh.material as MeshPhongMaterial;
      mat.emissiveIntensity = (1 - t) * 1.2;

      if (t >= 1) {
        mat.emissiveIntensity = 0;
        animating.current.delete(id);
      }
    }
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
