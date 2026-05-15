/**
 * Pure Three.js geometry, material, texture, and sprite factories for the memory graph.
 * No React dependencies -- these are stateless helpers that create Three.js objects.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DodecahedronGeometry,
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
import type { MemoryGraphNode } from "./memoryGraphData";

// ── Node colors (single source of truth) ──────────────────
// Shared with the legend so the swatches in the UI always match what the
// 3D scene actually renders. The seed-of-conversation amber is independent
// of node type and is applied via the `isOriginalPrompt` branch below.
export const NODE_TYPE_COLORS: Record<MemoryGraphNode["type"], string> = {
  system: "#a855f7",
  user: "#3b82f6",
  assistant: "#14b8a6",
  tool: "#10b981",
  memory: "#06b6d4",
};
export const SEED_NODE_COLOR = "#f59e0b";

// Link-line colors. Sequence is the chronological backbone (dim gray);
// similarity is the semantic-edge color (amber, same as seed); memory-link
// is the dedicated memory-edge color (cyan, same as memory nodes).
export const LINK_TYPE_COLORS: Record<"sequence" | "similarity" | "memory-link", string> = {
  sequence: "rgba(148,163,184,0.55)",
  similarity: "#f59e0b",
  "memory-link": "#06b6d4",
};

// ── Icon sprite factory ────────────────────────────────────

const ICON_SIZE = 128;

/** Draw a simple icon for each node type on a canvas. */
export function drawNodeIcon(ctx: CanvasRenderingContext2D, type: MemoryGraphNode["type"]) {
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
export function makeGeometry(type: MemoryGraphNode["type"], r: number): BufferGeometry {
  switch (type) {
    case "system":    return new OctahedronGeometry(r, 0);               // diamond
    case "user":      return new BoxGeometry(r * 1.4, r * 1.4, r * 1.4); // cube
    case "assistant": return new IcosahedronGeometry(r, 1);              // smooth 20-face
    case "tool":      return new TorusGeometry(r, r * 0.35, 12, 24);    // ring
    case "memory":    return new DodecahedronGeometry(r, 0);             // crystal
    default:          return new SphereGeometry(r, 16, 12);
  }
}

// ── Texture cache + sprite creation ─────────────────────────

/** Get or create an icon texture from the cache. */
export function getOrCreateIconTexture(
  cache: Map<string, CanvasTexture>,
  type: MemoryGraphNode["type"],
): CanvasTexture {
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
}

/** Create a billboard sprite with the node-type icon, renders on top of the mesh. */
export function makeIconSprite(
  type: MemoryGraphNode["type"],
  size: number,
  textureCache: Map<string, CanvasTexture>,
  materialTracker: Set<MeshPhongMaterial | SpriteMaterial>,
): Sprite {
  const mat = new SpriteMaterial({
    map: getOrCreateIconTexture(textureCache, type),
    transparent: true,
    depthWrite: false,
    depthTest: false,
    sizeAttenuation: true,
  });
  materialTracker.add(mat);
  const sprite = new Sprite(mat);
  sprite.renderOrder = 999;
  // Scale sprite to be clearly visible -- fill most of the node
  const s = size * 1.1;
  sprite.scale.set(s, s, 1);
  return sprite;
}

// ── GPU resource tracking types ─────────────────────────────

export interface GpuResources {
  textureCache: Map<string, CanvasTexture>;
  geometries: Set<BufferGeometry>;
  materials: Set<MeshPhongMaterial | SpriteMaterial>;
}

export function createGpuResources(): GpuResources {
  return {
    textureCache: new Map(),
    geometries: new Set(),
    materials: new Set(),
  };
}

export function disposeGpuResources(res: GpuResources): void {
  for (const geo of res.geometries) geo.dispose();
  res.geometries.clear();
  for (const mat of res.materials) mat.dispose();
  res.materials.clear();
  for (const tex of res.textureCache.values()) tex.dispose();
  res.textureCache.clear();
}

// ── Full node object builder ─────────────────────────────────

/** Per-group userData record stamped on the returned Group. The highlight
 *  animation loop reads these refs each frame to lerp opacities + emissive
 *  intensity toward selection/hover targets without re-running the renderer. */
export interface NodeHighlightRefs {
  core: Mesh;
  selectionRing: Mesh;
  hoverRing: Mesh;
  /** Resting emissive intensity (0 for regular nodes, 0.35 for seed). */
  baseEmissive: number;
}

/** Selection ring color — bright cyan, distinct from any node base color so
 *  the centered node visually pops regardless of type. */
const SELECTION_RING_COLOR = "#22d3ee";
/** Hover ring color — slightly desaturated cyan so hover reads as "softer"
 *  than the centered ring at full opacity. */
const HOVER_RING_COLOR = "#7dd3fc";

/**
 * Build the complete Three.js Group for a graph node:
 * solid core mesh + wireframe halo + selection ring + hover ring + icon sprite.
 *
 * When `isOriginalPrompt` is true, the node is styled as the conversation's
 * seed: warm amber instead of the default user blue, a softly emissive core,
 * and a larger wireframe halo so it reads as "where this turn started."
 *
 * The selection + hover rings are always created with opacity 0; the
 * `useNodeHighlight` hook animates them on demand by lerping toward target
 * opacities in a render-frame loop, so the renderer never re-runs on
 * highlight changes.
 */
export function buildNodeObject(
  node: MemoryGraphNode,
  radius: number,
  gpu: GpuResources,
  isOriginalPrompt = false,
): { group: Group; coreMesh: Mesh } {
  const baseColor = isOriginalPrompt
    ? SEED_NODE_COLOR // amber — the seed of the conversation
    : NODE_TYPE_COLORS[node.type] ?? "#64748b";
  const opacity = node.kept || node.type === "memory" ? 0.9 : 0.3;
  const color = new Color(baseColor);
  const baseEmissive = isOriginalPrompt ? 0.35 : 0;

  // Solid core mesh
  const geo = makeGeometry(node.type, radius);
  gpu.geometries.add(geo);
  const mat = new MeshPhongMaterial({
    color,
    transparent: true,
    opacity,
    emissive: color,
    emissiveIntensity: baseEmissive,
    shininess: 30,
  });
  gpu.materials.add(mat);
  const core = new Mesh(geo, mat);

  // Wireframe halo -- larger and brighter on the original prompt.
  const haloScale = isOriginalPrompt ? 1.55 : 1.25;
  const haloGeo = makeGeometry(node.type, radius * haloScale);
  gpu.geometries.add(haloGeo);
  const haloMat = new MeshPhongMaterial({
    color,
    transparent: true,
    opacity: opacity * (isOriginalPrompt ? 0.35 : 0.15),
    wireframe: true,
  });
  gpu.materials.add(haloMat);
  const halo = new Mesh(haloGeo, haloMat);

  // Selection ring — bright cyan wireframe at 1.7x radius. Opacity 0 by
  // default; animated up to ~0.85 when the node is centered.
  const selRingGeo = makeGeometry(node.type, radius * 1.7);
  gpu.geometries.add(selRingGeo);
  const selRingMat = new MeshPhongMaterial({
    color: new Color(SELECTION_RING_COLOR),
    transparent: true,
    opacity: 0,
    wireframe: true,
    emissive: new Color(SELECTION_RING_COLOR),
    emissiveIntensity: 0.6,
    // Don't write depth — the ring is rendered after the core in the group,
    // and at high opacity it would otherwise occlude the solid core from
    // some angles, causing the icon/core to flicker behind the wireframe.
    depthWrite: false,
  });
  gpu.materials.add(selRingMat);
  const selectionRing = new Mesh(selRingGeo, selRingMat);

  // Hover ring — softer/smaller (1.4x) at lower target opacity.
  const hovRingGeo = makeGeometry(node.type, radius * 1.4);
  gpu.geometries.add(hovRingGeo);
  const hovRingMat = new MeshPhongMaterial({
    color: new Color(HOVER_RING_COLOR),
    transparent: true,
    opacity: 0,
    wireframe: true,
    emissive: new Color(HOVER_RING_COLOR),
    emissiveIntensity: 0.4,
    depthWrite: false,
  });
  gpu.materials.add(hovRingMat);
  const hoverRing = new Mesh(hovRingGeo, hovRingMat);

  // Icon sprite -- billboard that always faces camera, renders on top
  const icon = makeIconSprite(node.type, radius, gpu.textureCache, gpu.materials);

  const group = new Group();
  group.add(core);
  group.add(halo);
  group.add(selectionRing);
  group.add(hoverRing);
  group.add(icon);

  // Stamp the refs the highlight hook will look up each frame.
  const refs: NodeHighlightRefs = { core, selectionRing, hoverRing, baseEmissive };
  (group.userData as { highlight?: NodeHighlightRefs }).highlight = refs;

  return { group, coreMesh: core };
}
