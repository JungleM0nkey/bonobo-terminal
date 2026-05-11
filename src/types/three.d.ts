/** Minimal Three.js type declarations for MemoryGraphView custom node rendering. */
declare module "three" {
  export class Color {
    constructor(color: string | number);
    r: number;
    g: number;
    b: number;
  }

  // ── Geometry types ──────────────────────────────────────

  type BufferGeometry = SphereGeometry | BoxGeometry | OctahedronGeometry | IcosahedronGeometry | DodecahedronGeometry | TorusGeometry;

  export class SphereGeometry {
    constructor(radius?: number, widthSegments?: number, heightSegments?: number);
    dispose(): void;
  }

  export class BoxGeometry {
    constructor(width?: number, height?: number, depth?: number);
    dispose(): void;
  }

  export class OctahedronGeometry {
    constructor(radius?: number, detail?: number);
    dispose(): void;
  }

  export class IcosahedronGeometry {
    constructor(radius?: number, detail?: number);
    dispose(): void;
  }

  export class DodecahedronGeometry {
    constructor(radius?: number, detail?: number);
    dispose(): void;
  }

  export class TorusGeometry {
    constructor(radius?: number, tube?: number, radialSegments?: number, tubularSegments?: number);
    dispose(): void;
  }

  // ── Textures & Sprites ─────────────────────────────────

  export class CanvasTexture {
    constructor(canvas: HTMLCanvasElement);
    needsUpdate: boolean;
    dispose(): void;
  }

  export class SpriteMaterial {
    constructor(params?: {
      map?: CanvasTexture;
      color?: Color | string | number;
      transparent?: boolean;
      opacity?: number;
      sizeAttenuation?: boolean;
      depthWrite?: boolean;
      depthTest?: boolean;
    });
    dispose(): void;
  }

  export class Sprite extends Object3D {
    constructor(material?: SpriteMaterial);
    material: SpriteMaterial;
    center: { x: number; y: number };
  }

  // ── Materials ───────────────────────────────────────────

  export class MeshPhongMaterial {
    constructor(params?: {
      color?: Color | string | number;
      transparent?: boolean;
      opacity?: number;
      emissive?: Color | string | number;
      emissiveIntensity?: number;
      shininess?: number;
      wireframe?: boolean;
      depthWrite?: boolean;
      depthTest?: boolean;
    });
    emissiveIntensity: number;
    opacity: number;
    dispose(): void;
  }

  // ── Scene objects ───────────────────────────────────────

  export class Euler {
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): this;
  }

  export class Object3D {
    position: Vector3;
    rotation: Euler;
    scale: Vector3;
    renderOrder: number;
    userData: Record<string, unknown>;
    material: MeshPhongMaterial | SpriteMaterial;
    children: Object3D[];
    add(child: Object3D): this;
  }

  export class Group extends Object3D {
    constructor();
  }

  export class Mesh extends Object3D {
    constructor(geometry?: BufferGeometry, material?: MeshPhongMaterial);
  }

  export class GridHelper extends Object3D {
    constructor(size?: number, divisions?: number, colorCenterLine?: Color | string | number, colorGrid?: Color | string | number);
  }

  export class Scene extends Object3D {}

  export class Vector3 {
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): this;
  }
}
