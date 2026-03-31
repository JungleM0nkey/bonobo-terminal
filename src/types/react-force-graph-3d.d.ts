declare module "react-force-graph-3d" {
  import type { Component } from "react";

  interface NodeObject {
    id?: string | number;
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number;
    fy?: number;
    fz?: number;
    [key: string]: unknown;
  }

  interface LinkObject {
    source?: string | number | NodeObject;
    target?: string | number | NodeObject;
    [key: string]: unknown;
  }

  /** Imperative handle exposed by ForceGraph3D via ref. */
  export interface ForceGraph3DInstance {
    cameraPosition(
      position?: { x?: number; y?: number; z?: number },
      lookAt?: { x: number; y: number; z: number },
      transitionMs?: number,
    ): void;
    zoomToFit(durationMs?: number, padding?: number): void;
    scene(): object;
    camera(): object;
    renderer(): object;
    controls(): object;
    refresh(): void;
    d3Force(forceName: string, force?: object): object | undefined;
    d3ReheatSimulation(): void;
    emitParticle(link: LinkObject): void;
  }

  interface ForceGraph3DProps {
    // Data
    graphData?: { nodes: NodeObject[]; links: LinkObject[] };
    // Container
    width?: number;
    height?: number;
    backgroundColor?: string;
    // Node styling
    nodeRelSize?: number;
    nodeVal?: number | string | ((node: NodeObject) => number);
    nodeLabel?: string | ((node: NodeObject) => string);
    nodeColor?: string | ((node: NodeObject) => string);
    nodeAutoColorBy?: string | ((node: NodeObject) => string);
    nodeOpacity?: number;
    nodeResolution?: number;
    nodeThreeObject?: ((node: NodeObject) => object);
    nodeThreeObjectExtend?: boolean | string | ((node: NodeObject) => boolean);
    nodeVisibility?: boolean | string | ((node: NodeObject) => boolean);
    // Link styling
    linkLabel?: string | ((link: LinkObject) => string);
    linkColor?: string | ((link: LinkObject) => string);
    linkWidth?: number | string | ((link: LinkObject) => number);
    linkOpacity?: number;
    linkResolution?: number;
    linkCurvature?: number | string | ((link: LinkObject) => number);
    linkVisibility?: boolean | string | ((link: LinkObject) => boolean);
    linkDirectionalParticles?: number | string | ((link: LinkObject) => number);
    linkDirectionalParticleWidth?: number | string | ((link: LinkObject) => number);
    linkDirectionalParticleColor?: string | ((link: LinkObject) => string);
    linkDirectionalParticleSpeed?: number | string | ((link: LinkObject) => number);
    linkDirectionalArrowLength?: number | string | ((link: LinkObject) => number);
    linkDirectionalArrowColor?: string | ((link: LinkObject) => string);
    linkDirectionalArrowRelPos?: number | string | ((link: LinkObject) => number);
    // Interaction
    onNodeClick?: (node: NodeObject, event: MouseEvent) => void;
    onNodeRightClick?: (node: NodeObject, event: MouseEvent) => void;
    onNodeHover?: (node: NodeObject | null, previousNode: NodeObject | null) => void;
    onNodeDrag?: (node: NodeObject, translate: { x: number; y: number }) => void;
    onNodeDragEnd?: (node: NodeObject, translate: { x: number; y: number }) => void;
    onLinkClick?: (link: LinkObject, event: MouseEvent) => void;
    onLinkHover?: (link: LinkObject | null, previousLink: LinkObject | null) => void;
    onBackgroundClick?: (event: MouseEvent) => void;
    onBackgroundRightClick?: (event: MouseEvent) => void;
    enableNodeDrag?: boolean;
    enableNavigationControls?: boolean;
    enablePointerInteraction?: boolean;
    // Force engine
    d3AlphaMin?: number;
    d3AlphaDecay?: number;
    d3VelocityDecay?: number;
    warmupTicks?: number;
    cooldownTicks?: number;
    cooldownTime?: number;
    onEngineStop?: () => void;
    onEngineTick?: () => void;
    // Camera
    controlType?: "trackball" | "orbit" | "fly";
  }

  export default class ForceGraph3D extends Component<ForceGraph3DProps> {
    // Imperative methods available via ref
    cameraPosition(
      position?: { x?: number; y?: number; z?: number },
      lookAt?: { x: number; y: number; z: number },
      transitionMs?: number,
    ): void;
    zoomToFit(durationMs?: number, padding?: number): void;
    scene(): object;
    camera(): object;
    renderer(): object;
    controls(): object;
    refresh(): void;
    d3Force(forceName: string, force?: object): object | undefined;
    d3ReheatSimulation(): void;
    emitParticle(link: LinkObject): void;
  }
}
