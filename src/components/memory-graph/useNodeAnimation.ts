/**
 * Hook managing scale-in + glow animations for newly arrived graph nodes.
 */
import { useCallback, useRef } from "react";
import type { Group, Mesh, MeshPhongMaterial } from "three";

/** Duration (ms) for new-node scale-in animation. */
const NODE_ANIM_MS = 600;

/** Easing: cubic ease-out. */
function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export interface AnimEntry {
  mesh: Mesh;
  startTime: number;
  group?: Group;
}

export interface UseNodeAnimationReturn {
  /** Map of currently animating nodes, keyed by node ID. */
  animating: React.RefObject<Map<string, AnimEntry>>;
  /** Register a new node for scale-in animation. */
  registerAnimation: (id: string, mesh: Mesh, group?: Group) => void;
  /** Engine tick callback -- drives scale + glow animations each frame. */
  onEngineTick: () => void;
}

export function useNodeAnimation(): UseNodeAnimationReturn {
  /** Active scale-in animations keyed by node ID. */
  const animating = useRef<Map<string, AnimEntry>>(new Map());

  const registerAnimation = useCallback((id: string, mesh: Mesh, group?: Group) => {
    animating.current.set(id, { mesh, startTime: performance.now(), group });
  }, []);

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

  return { animating, registerAnimation, onEngineTick };
}
