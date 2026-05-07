# 3D Memory Graph — Library Reference

Local reference for `react-force-graph-3d`, `three-forcegraph`, `d3-force-3d`, and Three.js APIs used in the 3D memory graph visualization (`src/components/memory-graph/MemoryGraphView.tsx`).

---

## Table of Contents

1. [react-force-graph-3d API](#react-force-graph-3d-api)
2. [three-forcegraph (Underlying Engine)](#three-forcegraph)
3. [d3-force-3d (Physics Engine)](#d3-force-3d)
4. [Three.js Core Classes](#threejs-core)
5. [Three.js Geometries](#threejs-geometries)
6. [Three.js Materials](#threejs-materials)
7. [Three.js Helpers](#threejs-helpers)
8. [Practical Patterns](#practical-patterns)

---

## react-force-graph-3d API

React wrapper around `three-forcegraph` + `d3-force-3d`. 3D force-directed graph with ThreeJS/WebGL rendering.

### Installation

```bash
bun add react-force-graph-3d
```

```tsx
import ForceGraph3D from "react-force-graph-3d";
```

### Data Structure

```ts
interface GraphData {
  nodes: Array<{
    id: string | number;
    val?: number;      // affects sphere size
    color?: string;
    name?: string;      // default label
    // Simulation assigns: x, y, z, vx, vy, vz, index
    // Pin with: fx, fy, fz (fixed position)
    [key: string]: unknown;
  }>;
  links: Array<{
    source: string | number;  // node id
    target: string | number;  // node id
    color?: string;
    [key: string]: unknown;
  }>;
}
```

### Container Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `graphData` | `GraphData` | `{ nodes: [], links: [] }` | Graph data; supports incremental updates |
| `width` | `number` | window width | Canvas width (px) |
| `height` | `number` | window height | Canvas height (px) |
| `backgroundColor` | `string` | dark | Background color (CSS color string) |
| `showNavInfo` | `boolean` | `true` | Navigation controls footer |

### Node Styling Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `nodeRelSize` | `number` | `4` | Ratio of sphere volume per value unit |
| `nodeVal` | `number \| string \| (node) => number` | `"val"` | Size value accessor |
| `nodeLabel` | `string \| (node) => string` | `"name"` | Tooltip label (HTML supported) |
| `nodeColor` | `string \| (node) => string` | `"color"` | Color accessor |
| `nodeAutoColorBy` | `string \| (node) => string` | — | Auto-group colors |
| `nodeOpacity` | `number` | `0.75` | Sphere opacity [0,1] |
| `nodeResolution` | `number` | `8` | Geometry segments (higher = smoother) |
| `nodeVisibility` | `boolean \| string \| (node) => boolean` | `true` | Display visibility |
| `nodeThreeObject` | `Object3D \| string \| (node) => Object3D` | default sphere | **Custom Three.js object per node** |
| `nodeThreeObjectExtend` | `boolean \| string \| (node) => boolean` | `false` | `false`=replace, `true`=extend default |
| `nodePositionUpdate` | `(obj, coords, node) => void \| truthy` | — | Custom position per render tick. Return truthy to skip default. |

### Link Styling Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `linkLabel` | `string \| (link) => string` | `"name"` | Tooltip (HTML) |
| `linkColor` | `string \| (link) => string` | `"color"` | Line color |
| `linkAutoColorBy` | `string \| (link) => string` | — | Auto-group colors |
| `linkOpacity` | `number` | `0.2` | Line opacity [0,1] |
| `linkWidth` | `number \| string \| (link) => number` | `1` | Line width |
| `linkResolution` | `number` | `6` | Cylinder radial segments |
| `linkVisibility` | `boolean \| string \| (link) => boolean` | `true` | Display visibility |
| `linkCurvature` | `number \| string \| (link) => number` | `0` | 0=straight, 1=semicircle |
| `linkCurveRotation` | `number \| string \| (link) => number` | `0` | Curve rotation (radians) |
| `linkMaterial` | `Material \| string \| (link) => Material` | MeshLambertMaterial | Custom material |
| `linkThreeObject` | `Object3D \| string \| (link) => Object3D` | default cylinder | Custom Three.js object |
| `linkThreeObjectExtend` | `boolean \| string \| (link) => boolean` | `false` | Replace or extend default |
| `linkPositionUpdate` | `(obj, {start,end}, link) => void` | — | Custom position per tick |

### Directional Arrow Props

| Prop | Type | Default |
|------|------|---------|
| `linkDirectionalArrowLength` | `number \| string \| fn` | `0` (hidden) |
| `linkDirectionalArrowColor` | `string \| fn` | link color |
| `linkDirectionalArrowRelPos` | `number \| string \| fn` | `0.5` |
| `linkDirectionalArrowResolution` | `number` | `8` |

### Directional Particle Props

| Prop | Type | Default |
|------|------|---------|
| `linkDirectionalParticles` | `number \| string \| fn` | `0` |
| `linkDirectionalParticleSpeed` | `number \| string \| fn` | `0.01` |
| `linkDirectionalParticleOffset` | `number \| string \| fn` | `0` |
| `linkDirectionalParticleWidth` | `number \| string \| fn` | `0.5` |
| `linkDirectionalParticleColor` | `string \| fn` | link color |
| `linkDirectionalParticleResolution` | `number` | `4` |

### Interaction Callbacks

| Prop | Signature |
|------|-----------|
| `onNodeClick` | `(node, event) => void` |
| `onNodeRightClick` | `(node, event) => void` |
| `onNodeHover` | `(node \| null, prevNode \| null) => void` |
| `onNodeDrag` | `(node, translate) => void` |
| `onNodeDragEnd` | `(node, translate) => void` |
| `onLinkClick` | `(link, event) => void` |
| `onLinkRightClick` | `(link, event) => void` |
| `onLinkHover` | `(link \| null, prevLink \| null) => void` |
| `onBackgroundClick` | `(event) => void` |
| `onBackgroundRightClick` | `(event) => void` |

### Force Engine Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `d3AlphaDecay` | `number` | `0.0228` | Alpha decay rate (higher = stabilizes faster) |
| `d3AlphaMin` | `number` | `0.001` | Minimum alpha threshold (simulation stops here) |
| `d3VelocityDecay` | `number` | `0.6` | Velocity damping per tick |
| `warmupTicks` | `number` | `0` | Simulation ticks before first render |
| `cooldownTicks` | `number` | `Infinity` | Ticks before stopping |
| `cooldownTime` | `number` | `15000` | Milliseconds before auto-stop |

### Engine Callbacks

| Prop | Signature |
|------|-----------|
| `onEngineTick` | `() => void` — called every simulation step |
| `onEngineStop` | `() => void` — called when simulation halts |

### Camera Props

| Prop | Type | Default |
|------|------|---------|
| `controlType` | `"trackball" \| "orbit" \| "fly"` | `"orbit"` |
| `enableNodeDrag` | `boolean` | `true` |
| `enableNavigationControls` | `boolean` | `true` |
| `enablePointerInteraction` | `boolean` | `true` |

### Imperative API (via `ref`)

```tsx
const graphRef = useRef<ForceGraph3D>();

// Camera
graphRef.current.cameraPosition(
  { x, y, z },         // target position
  { x, y, z },         // lookAt point
  transitionDuration    // ms
);
graphRef.current.zoomToFit(durationMs, padding, nodeFilterFn);

// Force engine
graphRef.current.d3Force("charge");           // get force instance
graphRef.current.d3Force("charge", force);    // set force
graphRef.current.d3ReheatSimulation();        // reset alpha to 1

// Scene access (Three.js objects)
graphRef.current.scene();      // THREE.Scene
graphRef.current.camera();     // THREE.Camera
graphRef.current.renderer();   // THREE.WebGLRenderer
graphRef.current.controls();   // OrbitControls
graphRef.current.lights();     // Light[]

// Rendering
graphRef.current.refresh();           // force re-render
graphRef.current.pauseAnimation();
graphRef.current.resumeAnimation();

// Particles
graphRef.current.emitParticle(link);  // emit single particle

// Coordinates
graphRef.current.getNodeScreenCoords(node);  // { x, y }
graphRef.current.getLinkScreenCoords(link);  // { source, target }

// Bounding box
graphRef.current.getGraphBbox(nodeFilterFn);
// Returns { x: [min,max], y: [min,max], z: [min,max] } | null
```

---

## three-forcegraph

The underlying ThreeJS class. react-force-graph-3d wraps this — same props but as method chains.

### Key Differences from React Wrapper

- Methods return `this` for chaining: `graph.nodeRelSize(4).linkWidth(2)`
- `tickFrame()` must be called each animation frame
- Direct scene integration: add the graph instance to a THREE.Scene
- `resetProps()` — reset all config to defaults
- `refresh()` — redraw all nodes/links

### Additional Methods

```js
graph.numDimensions(3);        // 1, 2, or 3
graph.dagMode("td");           // td, bu, lr, rl, zout, zin, radialout, radialin
graph.dagLevelDistance(50);     // spacing between hierarchy levels
graph.forceEngine("d3");       // "d3" or "ngraph"
graph.ngraphPhysics(config);   // ngraph-specific config
```

### Engine Events

```js
graph.onEngineTick(fn);
graph.onEngineStop(fn);
graph.onLoading(fn);
graph.onFinishLoading(fn);
graph.onUpdate(fn);
graph.onFinishUpdate(fn);
```

---

## d3-force-3d

Extended `d3-force` supporting 1D, 2D, or 3D layouts via velocity Verlet integration.

### Simulation

```js
const simulation = d3.forceSimulation(nodes, 3)  // 3 = dimensions
  .force("charge", d3.forceManyBody())
  .force("link", d3.forceLink(links))
  .force("center", d3.forceCenter());
```

### Simulation Methods

| Method | Default | Description |
|--------|---------|-------------|
| `.alpha([a])` | `1` | Current temperature [0,1] |
| `.alphaMin([min])` | `0.001` | Stop threshold |
| `.alphaDecay([d])` | `0.0228` | Decay rate per tick |
| `.alphaTarget([t])` | `0` | Target alpha value |
| `.velocityDecay([d])` | `0.4` | Friction: velocity *= (1-d) each tick |
| `.numDimensions([n])` | `2` | 1, 2, or 3 |
| `.nodes([nodes])` | — | Get/set node array |
| `.force(name, [fn])` | — | Register/get named force |
| `.find(x, [y], [z], [r])` | — | Find nearest node within radius |
| `.restart()` | — | Restart internal timer |
| `.stop()` | — | Stop internal timer |
| `.tick([iterations])` | `1` | Advance simulation manually |
| `.on("tick"\|"end", fn)` | — | Event listeners |

### Node Properties (assigned by simulation)

| Property | Description |
|----------|-------------|
| `index` | Zero-based array position |
| `x`, `y`, `z` | Position (z only in 3D) |
| `vx`, `vy`, `vz` | Velocity (z only in 3D) |
| `fx`, `fy`, `fz` | Fixed position constraint (optional, set to pin) |

### Forces

#### forceManyBody() — Charge (repulsion/attraction)

```js
d3.forceManyBody()
  .strength(-300)        // negative = repulsion (default: -30)
  .theta(0.9)            // Barnes-Hut approximation (default: 0.9, lower = more accurate)
  .distanceMin(1)        // min interaction distance (default: 1)
  .distanceMax(Infinity) // max interaction distance
```

#### forceLink([links]) — Springs between linked nodes

```js
d3.forceLink(links)
  .id(d => d.id)         // node ID accessor (default: node.index)
  .distance(30)          // target separation (default: 30, can be per-link fn)
  .strength(fn)          // force magnitude (default: auto from degree)
  .iterations(1)         // constraint passes per tick (default: 1)
```

#### forceCenter([x], [y], [z]) — Centering

```js
d3.forceCenter(0, 0, 0)
  .strength(1)           // default: 1, reduce (e.g. 0.05) for softer centering
```

#### forceCollide([radius]) — Collision avoidance

```js
d3.forceCollide(10)
  .radius(d => d.size)   // per-node radius (default: 1)
  .strength(1)           // rigidity [0,1] (default: 1)
  .iterations(1)         // relaxation passes (default: 1)
```

#### forceRadial([radius]) — Pull toward radius

```js
d3.forceRadial(100)       // target distance from center
  .strength(0.1)          // pull magnitude (default: 0.1)
  .x(0).y(0).z(0)        // center point
```

#### forceX / forceY / forceZ — Positional pull

```js
d3.forceX(0).strength(0.1)   // pull toward x=0
d3.forceY(0).strength(0.1)
d3.forceZ(0).strength(0.1)   // 3D only
```

### Accessing Forces via react-force-graph-3d

```tsx
const graphRef = useRef();

useEffect(() => {
  const fg = graphRef.current;
  // Configure charge repulsion
  fg.d3Force("charge").strength(-150);
  // Configure link distance
  fg.d3Force("link").distance(60);
  // Add collision
  fg.d3Force("collide", d3.forceCollide(10));
  // Reheat
  fg.d3ReheatSimulation();
}, []);
```

---

## Three.js Core

### Object3D (base class for all scene objects)

#### Key Properties

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `position` | `Vector3` | `(0,0,0)` | Local position |
| `rotation` | `Euler` | `(0,0,0)` | Local rotation (radians) |
| `quaternion` | `Quaternion` | — | Local rotation (quaternion) |
| `scale` | `Vector3` | `(1,1,1)` | Local scale |
| `up` | `Vector3` | `(0,1,0)` | Up direction |
| `matrix` | `Matrix4` | — | Local transform matrix |
| `matrixWorld` | `Matrix4` | — | World transform matrix |
| `matrixAutoUpdate` | `boolean` | `true` | Auto-compute local matrix |
| `visible` | `boolean` | `true` | Render this object |
| `castShadow` | `boolean` | `false` | Render into shadow maps |
| `receiveShadow` | `boolean` | `false` | Affected by shadows |
| `frustumCulled` | `boolean` | `true` | Honor view frustum culling |
| `renderOrder` | `number` | `0` | Custom render order |
| `userData` | `Object` | `{}` | Custom data storage |
| `parent` | `Object3D \| null` | `null` | Parent object |
| `children` | `Object3D[]` | `[]` | Child objects |
| `id` | `number` | — | Unique ID (readonly) |
| `uuid` | `string` | — | UUID (readonly) |
| `name` | `string` | `""` | Object name |
| `layers` | `Layers` | — | Layer membership |

#### Key Methods

```js
// Hierarchy
obj.add(child)              // add child
obj.remove(child)           // remove child
obj.clear()                 // remove all children
obj.attach(child)           // add keeping world transform
obj.removeFromParent()

// Search
obj.getObjectById(id)
obj.getObjectByName(name)
obj.getObjectByProperty(name, value)
obj.getObjectsByProperty(name, value, result)

// Transforms
obj.rotateX(angle)          // local X axis
obj.rotateY(angle)          // local Y axis
obj.rotateZ(angle)          // local Z axis
obj.rotateOnAxis(axis, angle)
obj.rotateOnWorldAxis(axis, angle)
obj.translateX(distance)
obj.translateY(distance)
obj.translateZ(distance)
obj.translateOnAxis(axis, distance)
obj.lookAt(x, y, z)        // or lookAt(vector3)

// World space
obj.getWorldPosition(target: Vector3)
obj.getWorldQuaternion(target: Quaternion)
obj.getWorldScale(target: Vector3)
obj.getWorldDirection(target: Vector3)
obj.localToWorld(vector)
obj.worldToLocal(vector)

// Matrix
obj.updateMatrix()
obj.updateMatrixWorld(force?)
obj.updateWorldMatrix(updateParents?, updateChildren?)
obj.applyMatrix4(matrix)
obj.applyQuaternion(quaternion)

// Traversal
obj.traverse(callback)          // all descendants
obj.traverseVisible(callback)   // visible descendants
obj.traverseAncestors(callback) // all ancestors

// Serialization
obj.clone(recursive?)
obj.copy(source, recursive?)
obj.toJSON(meta?)
```

### Group (extends Object3D)

```js
const group = new THREE.Group();
group.add(meshA);
group.add(meshB);
scene.add(group);

// Transform all children together
group.rotation.x = Math.PI / 4;
group.scale.set(2, 2, 2);
group.position.set(0, 0, 0);
```

Properties: `isGroup: true`, `type: "Group"`. No additional methods beyond Object3D.

### Mesh (extends Object3D)

```js
const mesh = new THREE.Mesh(geometry, material);
```

| Property | Type | Description |
|----------|------|-------------|
| `geometry` | `BufferGeometry` | Mesh geometry |
| `material` | `Material \| Material[]` | Material(s) |
| `isMesh` | `boolean` (readonly) | `true` |
| `morphTargetInfluences` | `number[]` | Morph target weights [0,1] |
| `morphTargetDictionary` | `Object` | Name → index map |

Methods: `getVertexPosition(index, target)`, `raycast(raycaster, intersects)`, `updateMorphTargets()`.

### Vector3

```js
const v = new THREE.Vector3(x, y, z);
v.set(x, y, z);
v.x; v.y; v.z;
```

### Euler

```js
const e = new THREE.Euler(x, y, z);
e.set(x, y, z);
e.x; e.y; e.z;
```

### Color

```js
new THREE.Color("red")
new THREE.Color(0xff0000)
new THREE.Color(1, 0, 0)
// Properties: .r, .g, .b
```

### Scene (extends Object3D)

Container for all objects, lights, and cameras. No special constructor params for our use case.

---

## Three.js Geometries

All geometries extend `BufferGeometry` and have `.dispose()` to free GPU memory, plus `.parameters` (readonly after creation).

### SphereGeometry

```js
new THREE.SphereGeometry(radius?, widthSegments?, heightSegments?, phiStart?, phiLength?, thetaStart?, thetaLength?)
```

| Param | Default | Description |
|-------|---------|-------------|
| `radius` | `1` | Sphere radius |
| `widthSegments` | `32` | Horizontal segments (min 3) |
| `heightSegments` | `16` | Vertical segments (min 2) |
| `phiStart` | `0` | Horizontal start angle |
| `phiLength` | `2*PI` | Horizontal sweep angle |
| `thetaStart` | `0` | Vertical start angle |
| `thetaLength` | `PI` | Vertical sweep angle |

### BoxGeometry

```js
new THREE.BoxGeometry(width?, height?, depth?, widthSegments?, heightSegments?, depthSegments?)
```

| Param | Default | Description |
|-------|---------|-------------|
| `width` | `1` | Width along X |
| `height` | `1` | Height along Y |
| `depth` | `1` | Depth along Z |
| `widthSegments` | `1` | Segments along width |
| `heightSegments` | `1` | Segments along height |
| `depthSegments` | `1` | Segments along depth |

### OctahedronGeometry

```js
new THREE.OctahedronGeometry(radius?, detail?)
```

| Param | Default | Description |
|-------|---------|-------------|
| `radius` | `1` | Distance from center to vertices |
| `detail` | `0` | Subdivision level (0 = 8 faces) |

Extends `PolyhedronGeometry`. 8 triangular faces.

### IcosahedronGeometry

```js
new THREE.IcosahedronGeometry(radius?, detail?)
```

| Param | Default | Description |
|-------|---------|-------------|
| `radius` | `1` | Icosahedron radius |
| `detail` | `0` | Subdivision level (0 = 20 faces) |

Extends `PolyhedronGeometry`. 20 triangular faces. At `detail >= 2`, approximates a smooth sphere.

### DodecahedronGeometry

```js
new THREE.DodecahedronGeometry(radius?, detail?)
```

| Param | Default | Description |
|-------|---------|-------------|
| `radius` | `1` | Dodecahedron radius |
| `detail` | `0` | Subdivision level (0 = 12 pentagonal faces) |

Extends `PolyhedronGeometry`.

### TorusGeometry

```js
new THREE.TorusGeometry(radius?, tube?, radialSegments?, tubularSegments?, arc?)
```

| Param | Default | Description |
|-------|---------|-------------|
| `radius` | `1` | Torus radius (center to tube center) |
| `tube` | `0.4` | Tube radius (must be < radius) |
| `radialSegments` | `12` | Radial segments |
| `tubularSegments` | `48` | Tubular segments |
| `arc` | `2*PI` | Central angle |

### Other Geometries Available

- `TetrahedronGeometry(radius?, detail?)` — 4 faces
- `ConeGeometry(radius?, height?, radialSegments?, heightSegments?, openEnded?, thetaStart?, thetaLength?)`
- `CylinderGeometry(radiusTop?, radiusBottom?, height?, radialSegments?, heightSegments?, openEnded?, thetaStart?, thetaLength?)`
- `TorusKnotGeometry(radius?, tube?, tubularSegments?, radialSegments?, p?, q?)`
- `PlaneGeometry(width?, height?, widthSegments?, heightSegments?)`
- `RingGeometry(innerRadius?, outerRadius?, thetaSegments?, phiSegments?, thetaStart?, thetaLength?)`

---

## Three.js Materials

### Material (base class)

All materials inherit these properties:

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `transparent` | `boolean` | `false` | Enable transparency (renders after opaque) |
| `opacity` | `number` | `1` | Transparency [0=invisible, 1=opaque] |
| `alphaTest` | `number` | `0` | Alpha threshold for discard |
| `side` | `FrontSide\|BackSide\|DoubleSide` | `FrontSide` | Face culling |
| `visible` | `boolean` | `true` | Material visibility |
| `depthTest` | `boolean` | `true` | Enable depth test |
| `depthWrite` | `boolean` | `true` | Write to depth buffer |
| `blending` | enum | `NormalBlending` | Blending mode |
| `vertexColors` | `boolean` | `false` | Use vertex colors |
| `dithering` | `boolean` | `false` | Reduce banding |
| `toneMapped` | `boolean` | `true` | Apply tone mapping |
| `needsUpdate` | `boolean` | `false` | Flag for recompilation |
| `userData` | `Object` | `{}` | Custom data |

Methods: `clone()`, `copy(source)`, `dispose()`, `setValues(obj)`, `toJSON()`.

### MeshPhongMaterial (what we use)

Non-physically-based material with specular highlights. Good for shiny surfaces (plastic, varnish).

```js
new THREE.MeshPhongMaterial({
  color: 0x00ff00,
  emissive: 0x000000,
  emissiveIntensity: 1,
  specular: 0x111111,
  shininess: 30,
  wireframe: false,
  transparent: false,
  opacity: 1,
  flatShading: false,
  side: THREE.FrontSide,
})
```

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `color` | `Color` | `(1,1,1)` white | Diffuse color |
| `emissive` | `Color` | `(0,0,0)` black | Self-glow color (unaffected by lights) |
| `emissiveIntensity` | `number` | `1` | Emissive brightness multiplier |
| `specular` | `Color` | `0x111111` | Specular highlight color |
| `shininess` | `number` | `30` | Highlight sharpness (higher = sharper) |
| `wireframe` | `boolean` | `false` | Render as wireframe |
| `wireframeLinewidth` | `number` | `1` | Wireframe thickness (SVG only) |
| `flatShading` | `boolean` | `false` | Flat shading |
| `fog` | `boolean` | `true` | Affected by scene fog |
| `combine` | enum | `MultiplyOperation` | envMap blend mode |
| `reflectivity` | `number` | `1` | envMap effect [0,1] |
| `refractionRatio` | `number` | `0.98` | IOR ratio |
| Textures: `map`, `emissiveMap`, `envMap`, `lightMap`, `aoMap`, `bumpMap`, `normalMap`, `displacementMap`, `specularMap`, `alphaMap` |

### MeshLambertMaterial

Non-shiny surfaces (wood, stone). Faster than Phong. Same props minus `specular`, `shininess`, `specularMap`.

### MeshStandardMaterial (PBR)

Physically-based, most realistic. Uses metalness/roughness workflow instead of shininess.

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `metalness` | `number` | `0` | 0=non-metal, 1=metal |
| `roughness` | `number` | `1` | 0=mirror, 1=diffuse |
| `envMap` | `Texture` | `null` | Strongly recommended for realism |
| `envMapIntensity` | `number` | `1` | envMap strength |
| Plus all common Material props and texture maps |

### Material Comparison

| Aspect | Lambert | Phong | Standard |
|--------|---------|-------|----------|
| Specular | None | Yes | PBR |
| Performance | Best | Good | Heavier |
| Realism | Low | Medium | High |
| Use case | Matte surfaces | Shiny objects | Realistic materials |
| Key param | — | shininess | metalness+roughness |

---

## Three.js Helpers

### GridHelper

```js
new THREE.GridHelper(size?, divisions?, colorCenterLine?, colorGrid?)
```

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `size` | `number` | `10` | Total grid size |
| `divisions` | `number` | `10` | Number of divisions |
| `colorCenterLine` | `Color \| hex \| string` | `0x444444` | Center line color |
| `colorGrid` | `Color \| hex \| string` | `0x888888` | Grid line color |

Extends `LineSegments`. Creates a flat grid on the XZ plane at Y=0. Methods: `.dispose()`.

**For 3D enclosed grids:** Rotate and position multiple GridHelpers:

```js
const S = 200;
// Floor (XZ plane at y = -S/2)
const floor = new THREE.GridHelper(S, 20, 0x222238, 0x1a1a2e);
floor.position.y = -S / 2;

// Ceiling
const ceiling = floor.clone();
ceiling.position.y = S / 2;

// Back wall (rotate to XY plane)
const back = new THREE.GridHelper(S, 20, 0x222238, 0x1a1a2e);
back.rotation.x = Math.PI / 2;
back.position.z = -S / 2;

// Front wall
const front = back.clone();
front.position.z = S / 2;

// Left wall (rotate to YZ plane)
const left = new THREE.GridHelper(S, 20, 0x222238, 0x1a1a2e);
left.rotation.z = Math.PI / 2;
left.position.x = -S / 2;

// Right wall
const right = left.clone();
right.position.x = S / 2;

scene.add(floor, ceiling, back, front, left, right);
```

---

## Practical Patterns

### Pattern 1: Custom Node Shapes with Wireframe Halos

Our current implementation in MemoryGraphView.tsx:

```tsx
const NODE_REL_SIZE = 4;

function makeGeometry(type: string, radius: number) {
  switch (type) {
    case "system":    return new THREE.OctahedronGeometry(radius, 0);   // diamond
    case "user":      return new THREE.BoxGeometry(radius*1.4, radius*1.4, radius*1.4); // cube
    case "assistant": return new THREE.IcosahedronGeometry(radius, 1);  // smooth sphere
    case "tool":      return new THREE.TorusGeometry(radius, radius*0.35, 8, 16); // ring
    case "memory":    return new THREE.DodecahedronGeometry(radius, 0); // crystal
    default:          return new THREE.SphereGeometry(radius, 16, 12);
  }
}

// In nodeThreeObject callback:
const radius = nodeSize(n.tokens) * NODE_REL_SIZE;
const group = new THREE.Group();

// Solid core
const coreMat = new THREE.MeshPhongMaterial({
  color: nodeColor,
  transparent: true,
  opacity: 0.85,
  emissive: nodeColor,
  emissiveIntensity: 0,
  shininess: 60,
});
group.add(new THREE.Mesh(makeGeometry(type, radius), coreMat));

// Wireframe halo (larger, semi-transparent)
const haloMat = new THREE.MeshPhongMaterial({
  color: nodeColor,
  wireframe: true,
  transparent: true,
  opacity: 0.15,
});
group.add(new THREE.Mesh(makeGeometry(type, radius * 1.25), haloMat));

group.userData = { birthTime: Date.now() };
return group;
```

### Pattern 2: Smooth Node Entrance Animation

```tsx
// Track new node IDs
const newNodeIds = useRef(new Set<string>());
const animating = useRef(false);

// On data update, mark new nodes
const mergeGraphData = (fresh) => {
  const existingIds = new Set(prevData.nodes.map(n => n.id));
  fresh.nodes.forEach(n => {
    if (!existingIds.has(n.id)) {
      newNodeIds.current.add(String(n.id));
      n.__birthTime = Date.now();
    }
  });
  animating.current = newNodeIds.current.size > 0;
};

// In onEngineTick, animate scale-in
onEngineTick={() => {
  if (!animating.current) return;
  const now = Date.now();
  let allDone = true;
  newNodeIds.current.forEach(id => {
    // Find the Group in the scene
    const obj = /* find node object */;
    if (!obj) return;
    const elapsed = now - (obj.userData.birthTime || now);
    const ANIM_MS = 600;
    const t = Math.min(elapsed / ANIM_MS, 1);
    const ease = 1 - Math.pow(1 - t, 3); // cubic ease-out
    obj.scale.set(ease, ease, ease);
    // Glow on entrance
    if (obj.children[0]?.material) {
      obj.children[0].material.emissiveIntensity = 1.2 * (1 - t);
    }
    if (t < 1) allDone = false;
    else newNodeIds.current.delete(id);
  });
  if (allDone) animating.current = false;
}}
```

### Pattern 3: Position-Preserving Graph Updates

Prevent jumpy re-layout when new nodes arrive:

```tsx
function mergeGraphData(fresh: GraphData, prev: GraphData): GraphData {
  const posMap = new Map<string, {x:number, y:number, z:number}>();
  prev.nodes.forEach(n => {
    if (n.x != null) posMap.set(String(n.id), { x: n.x, y: n.y!, z: n.z! });
  });

  const mergedNodes = fresh.nodes.map(n => {
    const pos = posMap.get(String(n.id));
    return pos ? { ...n, x: pos.x, y: pos.y, z: pos.z } : n;
  });

  return { nodes: mergedNodes, links: fresh.links };
}

// After setting new data, dampen simulation:
graphRef.current.d3Force("charge").strength(-150);
graphRef.current.d3Force("link").distance(60);
// Gentle reheat (not full 1.0)
simulation.alpha(0.15);
```

### Pattern 4: Adding Scene Objects (Grids, Lights)

```tsx
useEffect(() => {
  const fg = graphRef.current;
  if (!fg) return;
  const scene = fg.scene();

  // Add enclosed grid cube
  const S = 200;
  const makeGrid = () => new THREE.GridHelper(S, 20, 0x222238, 0x1a1a2e);
  // ... add 6 faces (see GridHelper section above)

  // Cleanup on unmount
  return () => {
    grids.forEach(g => { scene.remove(g); g.dispose(); });
  };
}, []);
```

### Pattern 5: Force Configuration via Ref

```tsx
useEffect(() => {
  const fg = graphRef.current;
  if (!fg) return;

  // Stronger repulsion = more spread
  fg.d3Force("charge").strength(-150);

  // Longer links = more spread
  fg.d3Force("link").distance(60);

  // Add collision avoidance
  fg.d3Force("collide", d3.forceCollide(10));

  // Softer centering
  fg.d3Force("center").strength(0.05);

  fg.d3ReheatSimulation();
}, []);
```

### Pattern 6: Custom Link Particles for Data Flow

```tsx
<ForceGraph3D
  linkDirectionalParticles={link => link.type === "sequence" ? 2 : 0}
  linkDirectionalParticleSpeed={0.005}
  linkDirectionalParticleWidth={2}
  linkDirectionalParticleColor={link => link.color}
/>
```

### Pattern 7: Text Labels via SpriteText

```tsx
import SpriteText from "three-spritetext";

<ForceGraph3D
  nodeThreeObjectExtend={true}  // keep default sphere + add label
  nodeThreeObject={node => {
    const sprite = new SpriteText(node.name);
    sprite.color = node.color;
    sprite.textHeight = 8;
    sprite.center.y = -0.6;  // position above node
    return sprite;
  }}
/>
```

### Pattern 8: Camera Fly-to on Node Click

```tsx
onNodeClick={node => {
  const distance = 100;
  const distRatio = 1 + distance / Math.hypot(node.x, node.y, node.z);
  graphRef.current.cameraPosition(
    { x: node.x * distRatio, y: node.y * distRatio, z: node.z * distRatio },
    { x: node.x, y: node.y, z: node.z },
    2000  // 2s transition
  );
}}
```

---

## Performance Tips

1. **Low `nodeResolution`** (8-16) for large graphs — fewer polygons per sphere
2. **`linkWidth: 0`** renders constant-width lines (faster than cylinders)
3. **Reuse geometries** — create once, share across nodes of same type
4. **`warmupTicks`** — pre-run simulation before first paint for less layout jitter
5. **`cooldownTicks`** — limit simulation duration for large graphs
6. **Avoid per-frame allocations** in `onEngineTick` — reuse objects
7. **`nodeVisibility`** / `linkVisibility`** — hide distant or irrelevant elements
8. **`d3AlphaDecay: 0.05`** — faster stabilization (default 0.0228 is slow)

---

## Our Type Declarations

Custom `.d.ts` files in `src/types/`:
- `three.d.ts` — minimal Three.js types for our geometries, materials, Object3D, Group, Mesh, GridHelper, Scene, Vector3, Euler, Color
- `react-force-graph-3d.d.ts` — ForceGraph3D component types with all props and imperative methods
