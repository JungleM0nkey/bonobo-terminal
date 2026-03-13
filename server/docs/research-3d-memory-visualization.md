# Research: 3D Interactive Model Memory Visualization

*Compiled: March 2026*

---

## Executive Summary

This report investigates how to add an interactive 3D visualization of the model's "memory" (conversation context, embeddings, relevance scores, token allocation) to the Bonobo Terminal. We already have the key backend ingredient — 1024-dimensional embedding vectors from melmbox Ollama — and a 2D knowledge map using `@xyflow/react`. The research identifies two viable approaches ranked by impact-to-effort ratio.

**Recommendation:** Start with **Approach A** (react-force-graph-3d) for a quick high-impact result, then evolve to **Approach B** (React Three Fiber + UMAP point cloud) for a more sophisticated visualization.

---

## What "Model Memory" Means in Our Context

Our system has several distinct memory layers that could be visualized:

| Memory Layer | Where It Lives | Data Available |
|---|---|---|
| **Conversation context** | `contextManager.ts` — trimmed messages sent to LLM | Messages array, token estimates |
| **Embedding vectors** | `embeddingService.ts` — 1024-dim from melmbox Ollama | Cached embeddings per message, cosine similarity scores |
| **Relevance scores** | `smartTrimMessages()` — cosine similarity to current query | Score per message group (0–1), kept/dropped status |
| **Token budget** | `computePromptBudget()` — context size allocation | Total budget, per-message token estimates |
| **Persistent memory** | `save_memory` / `search_memory` tools | Stored facts with embeddings (if MindBase integrated) |
| **KV cache** | llama-server runtime `/health` endpoint | Cache utilization percentage |

**Visualization goal:** Show the user how the model "sees" and prioritizes their conversation — which messages are semantically close, which get trimmed, how the context window is allocated, and how topics cluster over time.

---

## Approach A: 3D Force-Directed Graph (Recommended First Step)

### Library: `react-force-graph-3d`

- **npm:** `react-force-graph-3d` (v1.29.1, actively maintained by vasturiano)
- **Renders:** Three.js/WebGL internally, React wrapper
- **Physics:** d3-force-3d simulation
- **Performance:** Smooth at ~1000 nodes, degrades past ~5000 (plenty for conversation memory)
- **Interactivity:** Zoom, pan, rotate, node hover/click, node drag built-in
- **Custom nodes:** `nodeThreeObject` prop accepts any Three.js Object3d

### How It Works

```
Messages → Embed via melmbox → Cosine similarity matrix → Graph
   Nodes = messages/memory entries
   Edges = similarity > threshold (e.g. 0.65)
   Node size = token count
   Node color = role (user=blue, assistant=teal, tool=green, system=purple)
   Edge thickness = similarity strength
   Force layout = similar messages cluster naturally
```

### Data Flow

```
Backend API endpoint:
  GET /api/system/memory-graph

Returns:
{
  nodes: [
    { id: "msg-1", role: "user", preview: "What is BTC...",
      tokens: 42, relevance: 0.89, kept: true, cluster: 0 },
    ...
  ],
  links: [
    { source: "msg-1", target: "msg-3", similarity: 0.78 },
    ...
  ],
  stats: {
    totalTokens: 8420,
    budgetUsed: 0.64,
    messagesKept: 12,
    messagesDropped: 3
  }
}
```

### Implementation Effort: ~2-3 days

1. **Backend endpoint** (~4 hrs): New route in `server/src/routes/` that reads current conversation, calls `embedTexts()`, computes pairwise cosine similarity, returns graph JSON
2. **Frontend component** (~6 hrs): React component using `ForceGraph3D`, custom node rendering with Mantine-style colors, hover tooltips showing message preview
3. **Integration** (~4 hrs): Add as a tab/panel in the right sidebar alongside the existing knowledge map, wire up real-time updates via SSE or polling

### Pros
- Minimal new dependencies (single npm package, Three.js bundled)
- Force-directed layout handles positioning automatically (no UMAP needed)
- Built-in interactivity — zero custom event handling
- Nodes naturally cluster by semantic similarity
- Works well for <500 messages (typical conversation scope)

### Cons
- Not a true embedding projection (layout is force-simulated, not mathematically accurate)
- Limited customization vs raw Three.js
- No TypeScript types included (need manual declarations)

---

## Approach B: React Three Fiber + UMAP Point Cloud (Advanced)

### Libraries

| Package | Purpose | Size |
|---|---|---|
| `@react-three/fiber` | React renderer for Three.js | ~50KB |
| `@react-three/drei` | Helpers (OrbitControls, Html, etc.) | ~40KB |
| `umap-js` | UMAP dimensionality reduction in JS | ~15KB |
| `three` | Three.js core (peer dep) | ~150KB |

### How It Works

```
Messages → Embed via melmbox (1024-dim) → UMAP project to 3D → Point cloud
   Each point = one message
   Position = mathematically derived from embedding similarity
   Color = role / topic cluster / relevance score
   Size = token count
   Connections = lines between sequential messages (conversation flow)
   Glow = currently active/kept messages
   Dim = trimmed/dropped messages
```

### UMAP-JS API

```typescript
import { UMAP } from "umap-js";

// Project 1024-dim embeddings to 3D
const umap = new UMAP({
  nComponents: 3,        // output dimensions
  nNeighbors: 15,        // local neighborhood size
  minDist: 0.1,          // minimum distance between points
  spread: 1.0,           // scale of embedded points
});

const embeddings: number[][] = [...]; // N x 1024
const projected: number[][] = umap.fit(embeddings); // N x 3
```

### React Three Fiber Rendering

```tsx
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";

function MemoryCloud({ points }: { points: MemoryPoint[] }) {
  return (
    <Canvas camera={{ position: [0, 0, 50], fov: 60 }}>
      <ambientLight intensity={0.5} />
      <pointLight position={[10, 10, 10]} />
      <OrbitControls enableDamping />

      {/* Instanced points for performance */}
      <instancedMesh args={[undefined, undefined, points.length]}>
        <sphereGeometry args={[0.3, 16, 16]} />
        <meshStandardMaterial />
      </instancedMesh>

      {/* Connection lines between sequential messages */}
      <line>
        <bufferGeometry>
          <bufferAttribute ... />
        </bufferGeometry>
        <lineBasicMaterial color="#3b82f6" opacity={0.3} transparent />
      </line>
    </Canvas>
  );
}
```

### Performance Considerations

| Points | Technique | Expected FPS |
|---|---|---|
| <500 | Individual `<mesh>` per point | 60fps |
| 500–5,000 | `<instancedMesh>` | 60fps |
| 5,000–50,000 | `<points>` with BufferGeometry + custom shader | 60fps |
| 50,000+ | WebGPU compute shader (future) | 60fps |

For conversation memory (typically <500 messages), even the simplest approach works fine.

### Implementation Effort: ~5-7 days

1. **UMAP projection endpoint** (~6 hrs): Backend route that embeds all messages, runs UMAP-JS, returns 3D coordinates + metadata
2. **R3F Canvas component** (~12 hrs): Point cloud with instanced meshes, orbit controls, raycasting for hover/click, custom shaders for glow effects
3. **Interaction layer** (~8 hrs): Hover shows message preview (Html overlay from drei), click scrolls chat to that message, color legend, filter controls
4. **Animation** (~4 hrs): New messages animate in, trimmed messages fade/shrink, UMAP re-projection on significant changes
5. **Integration** (~4 hrs): Panel in right sidebar, performance optimization (debounce re-projection, cache UMAP results)

### Pros
- Mathematically accurate embedding positions — true semantic topology
- Full Three.js power for visual effects (shaders, particles, bloom)
- Scales to large datasets with instanced rendering
- Most impressive visually — point clouds with trails and glow effects

### Cons
- Larger bundle size (~250KB added)
- More implementation work
- UMAP projection is O(N²) — needs debouncing for real-time use
- Requires custom raycasting / event handling

---

## Approach C: Hybrid (Best of Both)

Combine Approach A for the graph view and Approach B for the embedding space view, toggled via a tab:

- **Graph View** (react-force-graph-3d): Shows relationships, conversation flow, trimming decisions
- **Space View** (R3F + UMAP): Shows true semantic topology, clustering patterns

Both views share the same backend data (embeddings + similarity matrix) but render differently.

---

## Visual Design Concepts

### Color Palette (matching existing Mantine/knowledge-map theme)

| Element | Color | Hex |
|---|---|---|
| User messages | Blue | `#3b82f6` |
| Assistant messages | Teal | `#14b8a6` |
| Tool results | Green | `#10b981` |
| System/dropped | Gray | `#64748b` |
| High relevance glow | Amber | `#f59e0b` |
| Connection lines | Slate | `rgba(100,116,139,0.3)` |
| Background | Deep navy | `#0B0D17` (matches knowledge map) |

### Interactive Features

1. **Hover**: Show message preview tooltip with role, timestamp, token count, relevance score
2. **Click**: Highlight message in chat panel, show full content in side panel
3. **Filter**: Toggle visibility by role (user/assistant/tool), relevance threshold slider
4. **Time animation**: Playback slider showing conversation evolution over time
5. **Context window overlay**: Semi-transparent sphere showing the "budget boundary" — messages inside are kept, outside are trimmed
6. **Search**: Type to highlight semantically similar messages (embed query, find nearest neighbors)

---

## Backend API Design

### New Endpoint: `GET /api/system/memory-visualization`

```typescript
interface MemoryVisualizationResponse {
  // Node data
  nodes: {
    id: string;
    role: "user" | "assistant" | "tool" | "system";
    preview: string;       // first ~100 chars
    tokens: number;
    timestamp: number;
    relevance: number;     // cosine similarity to latest user message (0-1)
    kept: boolean;         // whether included in current context window
    embedding3d: [number, number, number]; // UMAP-projected position
    cluster?: number;      // optional cluster ID from DBSCAN/k-means
  }[];

  // Edge data (similarity connections)
  links: {
    source: string;
    target: string;
    similarity: number;    // cosine similarity (only include if > threshold)
  }[];

  // Context window stats
  stats: {
    contextSize: number;
    budgetTotal: number;
    budgetUsed: number;
    messagesTotal: number;
    messagesKept: number;
    kvCacheUsage?: number; // from llama-server /health if available
  };
}
```

### Computation Strategy

- **Embeddings**: Already computed and cached by `embeddingService.ts` during `smartTrimMessages()`
- **UMAP**: Run `umap-js` server-side (Bun supports it) — ~50ms for 100 messages
- **Similarity matrix**: Pairwise cosine similarity — O(N²) but N < 500 so ~25ms
- **Threshold**: Only include links with similarity > 0.6 to keep graph sparse
- **Caching**: Cache UMAP projection until conversation changes, invalidate on new message

---

## Existing Inspirations

| Project | What It Visualizes | Tech | Relevance |
|---|---|---|---|
| [Brendan Bycroft's LLM](https://bbycroft.net/llm) | Full transformer internals in 3D | Custom WebGL | Inspiration for quality, not directly reusable |
| [TensorFlow Embedding Projector](https://projector.tensorflow.org/) | High-dim embeddings via PCA/t-SNE/UMAP | WebGL/Three.js | Closest to our use case — proven UX patterns |
| [Alessio Devoto's LLM Embedding Space](https://alessiodevoto.github.io/LLM-Embedding-Space/) | Token vocabulary clusters in 3D | Plotly | PCA projection approach, simpler but effective |
| [LLM Memory Calculator](https://github.com/deadjoe/llm-memory-calculator) | GPU memory allocation in 3D | Three.js + Tween.js | Shows 3D memory blocks, good animation patterns |
| [Transformer Explainer](https://poloclub.github.io/transformer-explainer/) | Attention weights, token flow | Custom SVG/Canvas | Interactive walkthrough UX patterns |

---

## Recommended Implementation Roadmap

### Phase 1: Force-Graph Memory View (Week 1)
- Install `react-force-graph-3d`
- Add `GET /api/system/memory-visualization` endpoint
- Basic 3D graph: messages as nodes, similarity as edges
- Custom node colors by role, sizes by token count
- Hover tooltips with message preview
- Add as tab in right panel (alongside knowledge map)

### Phase 2: Enhanced Interactions (Week 2)
- Click-to-highlight in chat panel
- Relevance score heatmap (node opacity/glow)
- Context window boundary visualization
- Kept vs trimmed message distinction (solid vs ghost nodes)
- Real-time updates on new messages

### Phase 3: UMAP Point Cloud View (Week 3)
- Add `@react-three/fiber`, `@react-three/drei`, `umap-js`
- Server-side UMAP projection in the API
- Point cloud rendering with instanced meshes
- Animated transitions when new messages arrive
- Tab toggle between graph view and space view

### Phase 4: Polish (Week 4)
- Custom shaders for glow/bloom effects on high-relevance messages
- Time slider for conversation replay
- Semantic search overlay (type query → nearest neighbors highlighted)
- Performance optimization (Web Worker for UMAP, incremental updates)
- Dark theme matching existing `#0B0D17` background

---

## Dependencies to Add

```bash
# Phase 1 (minimal)
npm install react-force-graph-3d

# Phase 3 (full)
npm install three @react-three/fiber @react-three/drei umap-js
npm install -D @types/three
```

---

## Sources

- [react-force-graph (GitHub)](https://github.com/vasturiano/react-force-graph) — React 2D/3D/VR/AR force graph components
- [3d-force-graph (GitHub)](https://github.com/vasturiano/3d-force-graph) — Standalone Three.js 3D force graph
- [umap-js (GitHub, Google PAIR)](https://github.com/PAIR-code/umap-js) — JavaScript UMAP implementation
- [React Three Fiber (docs)](https://r3f.docs.pmnd.rs/) — React renderer for Three.js
- [TensorFlow Embedding Projector](https://projector.tensorflow.org/) — Interactive high-dim embedding visualization
- [LLM Visualization (Brendan Bycroft)](https://bbycroft.net/llm) — 3D animated LLM walkthrough
- [Transformer Explainer](https://poloclub.github.io/transformer-explainer/) — Interactive GPT-2 visualization
- [LLM Memory Calculator (GitHub)](https://github.com/deadjoe/llm-memory-calculator) — 3D memory allocation visualization
- [LLM Embedding Space (Alessio Devoto)](https://alessiodevoto.github.io/LLM-Embedding-Space/) — Token embedding PCA visualization
- [3D Data Visualization with React + Three.js (Medium)](https://medium.com/cortico/3d-data-visualization-with-react-and-three-js-7272fb6de432) — InstancedMesh performance patterns
- [Particles with R3F and Shaders (Maxime Heckel)](https://blog.maximeheckel.com/posts/the-magical-world-of-particles-with-react-three-fiber-and-shaders/) — GPU particle techniques
- [R3FPointsFX](https://pointsfx.vercel.app/) — High-performance R3F particle system
- [Understanding UMAP (Google PAIR)](https://pair-code.github.io/understanding-umap/) — Visual explainer of UMAP algorithm

## Confidence: 0.90/1.0

High confidence on library recommendations and architecture. The main uncertainty is UMAP-JS performance for real-time re-projection with 1024-dim vectors at >200 messages — may need Web Worker offloading. The force-graph approach (Phase 1) has no performance concerns.
