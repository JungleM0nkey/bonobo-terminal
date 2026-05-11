/**
 * Animates the selection + hover rings (and core emissive) for the 3D
 * memory graph. Runs on its own requestAnimationFrame loop so highlights
 * remain smooth after the d3 simulation has cooled down (the library's
 * `onEngineTick` stops firing once the engine settles).
 *
 * Strategy: each frame, for every node currently visible, lerp the
 * selection-ring opacity, hover-ring opacity, and core emissive intensity
 * toward target values determined by id == selectedNodeId / hoveredNodeId.
 * "Done" = every node is within EPS of its target.
 */
import { useEffect } from "react";
import type { Group, Mesh, MeshPhongMaterial } from "three";
import type { MemoryGraphNode } from "./memoryGraphData";
import type { NodeHighlightRefs } from "./memoryGraphRenderers";

/** Per-frame interpolation factor — higher = snappier ramp. 0.18 gives a
 *  ~120ms 95% rise at 60 fps, which feels responsive without snapping. */
const SMOOTHING = 0.18;
/** Threshold below which a value is considered "settled". */
const EPS = 0.002;

/** Target opacities + emissive boost when a node is centered. */
const SELECTED_RING_OPACITY = 0.85;
const SELECTED_EMISSIVE = 0.45;
/** Target opacities + emissive boost when a node is merely hovered. */
const HOVERED_RING_OPACITY = 0.45;
const HOVERED_EMISSIVE = 0.2;

type ForceGraphNode = MemoryGraphNode & { __threeObj?: Group };

export interface UseNodeHighlightOptions {
  nodes: MemoryGraphNode[];
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
}

export function useNodeHighlight(opts: UseNodeHighlightOptions): void {
  const { nodes, selectedNodeId, hoveredNodeId } = opts;

  useEffect(() => {
    let raf = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      let needsMore = false;
      // `__threeObj` is stamped on each node by react-force-graph-3d AFTER
      // it calls our `nodeThreeObject` factory. On the first frame of a
      // fresh effect run the field may still be undefined. Track that so we
      // can retry next frame rather than declaring "settled".
      let sawAnyObject = false;

      for (const node of nodes as ForceGraphNode[]) {
        const obj = node.__threeObj;
        if (!obj) continue;
        sawAnyObject = true;
        const refs = (obj.userData as { highlight?: NodeHighlightRefs }).highlight;
        if (!refs) continue;

        const isSelected = node.id === selectedNodeId;
        const isHovered = node.id === hoveredNodeId;

        const selTarget = isSelected ? SELECTED_RING_OPACITY : 0;
        const hovTarget = isHovered && !isSelected ? HOVERED_RING_OPACITY : 0;
        const emissiveTarget = isSelected
          ? SELECTED_EMISSIVE
          : isHovered
            ? HOVERED_EMISSIVE
            : refs.baseEmissive;

        const selMat = refs.selectionRing.material as MeshPhongMaterial;
        const hovMat = refs.hoverRing.material as MeshPhongMaterial;
        const coreMat = (refs.core as Mesh).material as MeshPhongMaterial;

        const next = (cur: number, target: number) => cur + (target - cur) * SMOOTHING;

        const o1 = next(selMat.opacity, selTarget);
        const o2 = next(hovMat.opacity, hovTarget);
        const e = next(coreMat.emissiveIntensity, emissiveTarget);

        selMat.opacity = o1;
        hovMat.opacity = o2;
        coreMat.emissiveIntensity = e;

        if (
          Math.abs(o1 - selTarget) > EPS ||
          Math.abs(o2 - hovTarget) > EPS ||
          Math.abs(e - emissiveTarget) > EPS
        ) {
          needsMore = true;
        }
      }

      // If no node has rendered yet AND there's a target to animate to,
      // keep polling — the alternative is leaving the highlight at opacity
      // 0 forever once `__threeObj` lands.
      if (!sawAnyObject && nodes.length > 0 && (selectedNodeId || hoveredNodeId)) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (needsMore) {
        raf = requestAnimationFrame(tick);
      }
    };

    // Kick off — runs at least once so post-change targets settle even if
    // they're already at their target opacities (cheap no-op).
    raf = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
    };
  }, [nodes, selectedNodeId, hoveredNodeId]);
}
