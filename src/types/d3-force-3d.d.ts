declare module "d3-force-3d" {
  /** Base shape — every force has an internal apply function the simulation
   *  invokes. The shared interface is intentionally narrow; per-force
   *  methods (`.strength()`, `.distance()`, `.radius()`) live on the
   *  function-specific return types below. */
  interface Force {
    initialize?: (nodes: unknown[]) => void;
  }
  interface ForceWithStrength extends Force {
    strength: (v: number) => ForceWithStrength;
  }
  interface CollideForce extends Force {
    radius: (v: number | ((node: unknown) => number)) => CollideForce;
    iterations: (n: number) => CollideForce;
  }
  interface LinkForce extends Force {
    distance: (fn: number | ((l: unknown) => number)) => LinkForce;
    strength: (fn: number | ((l: unknown) => number)) => LinkForce;
  }
  export function forceCollide(radius?: number | ((node: unknown) => number)): CollideForce;
  export function forceManyBody(): ForceWithStrength;
  export function forceLink(): LinkForce;
  export function forceCenter(x?: number, y?: number, z?: number): Force;
  export function forceX(x?: number): ForceWithStrength;
  export function forceY(y?: number): ForceWithStrength;
  export function forceZ(z?: number): ForceWithStrength;
}
