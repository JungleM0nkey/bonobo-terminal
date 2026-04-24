declare module "d3-force-3d" {
  interface Force {
    strength?: (v: number) => Force;
    distance?: (v: number) => Force;
    radius?: (v: number | ((node: unknown) => number)) => Force;
    iterations?: (n: number) => Force;
  }
  export function forceCollide(radius?: number | ((node: unknown) => number)): Force;
  export function forceManyBody(): Force;
  export function forceLink(): Force;
  export function forceCenter(x?: number, y?: number, z?: number): Force;
  export function forceX(x?: number): Force;
  export function forceY(y?: number): Force;
  export function forceZ(z?: number): Force;
}
