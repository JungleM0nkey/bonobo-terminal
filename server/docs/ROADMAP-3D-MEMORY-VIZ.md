# Roadmap: 3D Memory Visualization

**Date**: 2026-03-11
**Status**: Phases 1-3 Complete (Implemented 2026-03-12)
**Research**: `server/docs/research-3d-memory-visualization.md`

---

## Goal

Add a new "Memory" tab in the right panel that visualizes **everything the model can see**: conversation messages with their embeddings and relevance scores, context window allocation (kept vs. trimmed), system prompt components, and persistent MindBase memories — all as an interactive 3D force-directed graph.

Clicking a conversation node scrolls the chat panel to that message.

---

## Architecture Overview

```
┌─────────────────────┐       ┌──────────────────────────┐
│  Frontend            │       │  Backend                 │
│                      │       │                          │
│  MemoryGraphView.tsx │◄─────►│  POST /api/system/       │
│  (react-force-graph  │ JSON  │       memory-graph       │
│   -3d)               │       │                          │
│                      │       │  ┌────────────────────┐  │
│  New tab in          │       │  │ embeddingService    │  │
│  RightPanel.tsx      │       │  │ (embedTexts, cosine)│  │
│                      │       │  ├────────────────────┤  │
│  Click node →        │       │  │ contextManager      │  │
│  scroll chat         │       │  │ (buildGroups,       │  │
│                      │       │  │  estimateTokens)    │  │
│                      │       │  ├────────────────────┤  │
│                      │       │  │ memoryService       │  │
│                      │       │  │ (listRecent, search)│  │
│                      │       │  ├────────────────────┤  │
│                      │       │  │ systemPrompt        │  │
│                      │       │  │ (prompt components) │  │
│                      │       │  └────────────────────┘  │
└─────────────────────┘       └──────────────────────────┘
```

---

## Data: What the Model "Sees"

The visualization represents all data sources the model receives in a request:

| Data Source | Visual Representation | Backend Source |
|---|---|---|
| **System prompt** | Central hub node with child nodes for each section (guidelines, tools list, session state, repomap, SSH context) | `systemPrompt.ts` — `buildSystemPrompt()` components |
| **Conversation messages** | Nodes per message group (user→assistant pairs, tool call rounds). Color by role, size by tokens | `contextManager.ts` — `buildGroups()` |
| **Relevance scores** | Node opacity/glow intensity based on cosine similarity to current query | `embeddingService.ts` — `cosineSimilarity()` |
| **Kept vs trimmed** | Solid nodes = kept in context window. Ghost/transparent = would be trimmed | `smartTrimMessages()` logic |
| **Similarity connections** | Edges between semantically similar message groups (cosine > 0.6) | `embeddingService.ts` — pairwise `cosineSimilarity()` |
| **MindBase memories** | Separate cluster of nodes (different color), connected to relevant conversation nodes by similarity | `memoryService.ts` — `listRecent()` |
| **Context budget** | Stats overlay: tokens used / budget, messages kept / total | `computePromptBudget()` |

---

## Phases

### Phase 1: Backend Endpoint (1 day)

**Goal:** Expose all the data the 3D view needs via a single POST endpoint.

#### Files to modify

| File | Change |
|---|---|
| `server/src/services/contextManager.ts` | Export `buildGroups()` (currently private) and `MessageGroup` interface |
| `server/src/routes/system.ts` | Add `POST /system/memory-graph` endpoint |
| `server/src/index.ts` | No change needed — `systemRoutes` already mounted |

#### New endpoint: `POST /api/system/memory-graph`

**Request body** (mirrors chat route pattern — messages come from frontend):
```typescript
{
  history: ChatMessage[];       // conversation history from Zustand store
  currentMessage?: string;      // latest user message (for relevance scoring)
  contextSize?: number;         // from active preset (for budget calculation)
}
```

**Response:**
```typescript
{
  nodes: {
    id: string;
    type: "system" | "user" | "assistant" | "tool" | "memory";
    label: string;              // short preview (first 80 chars)
    fullContent: string;        // full content for detail panel
    tokens: number;
    timestamp?: number;
    relevance: number;          // cosine similarity to currentMessage (0-1)
    kept: boolean;              // included in context window after trimming
    groupIndex: number;         // position in conversation
    messageIndex?: number;      // index in original messages array (for scroll-to)
  }[];
  links: {
    source: string;
    target: string;
    similarity: number;         // cosine similarity (only > 0.6 threshold)
    type: "similarity" | "sequence" | "memory-link";
  }[];
  stats: {
    contextSize: number;
    budgetTotal: number;
    budgetUsed: number;
    messagesTotal: number;
    messagesKept: number;
    embeddingAvailable: boolean;
    mindbaseAvailable: boolean;
    memoriesCount: number;
  };
}
```

#### Implementation logic

1. Call exported `buildGroups(history)` to get message groups
2. Call `embedTexts()` on group representative texts (first 500 chars each)
3. If `currentMessage` provided, call `embedText(currentMessage)` and compute per-group relevance via `cosineSimilarity()`
4. Compute pairwise similarity matrix between all groups, emit links where similarity > 0.6
5. Simulate `smartTrimMessages()` logic to mark which groups would be kept/dropped at the given `contextSize`
6. Call `memoryService.listRecent(20)` to get MindBase memories
7. If memories exist and embeddings available, compute similarity between memories and conversation groups
8. Build a system prompt "hub" node with child nodes for each component (tools count, session state presence, repomap presence)
9. Return assembled graph JSON

---

### Phase 2: Frontend Component — Force Graph (2-3 days)

**Goal:** New "Memory" tab with interactive 3D force-directed graph.

#### Dependencies to add

```bash
cd /home/ishevchenko/terminal-assistant/src
bun add react-force-graph-3d
```

Note: `react-force-graph-3d` bundles `three` internally. No separate `three` install needed for Phase 2.

#### Files to create

| File | Purpose |
|---|---|
| `src/components/memory-graph/MemoryGraphView.tsx` | Main component: fetch, transform, render ForceGraph3D |
| `src/components/memory-graph/MemoryGraphView.module.css` | Styling: wrapper, stats overlay, detail panel |
| `src/components/memory-graph/memoryGraphData.ts` | Types, data transformation, color/size mappings |

#### Files to modify

| File | Change |
|---|---|
| `src/components/layout/RightPanel.tsx` | Add lazy import + "Memory" tab + panel |
| `src/vite.config.ts` | Add `"vendor-three"` manual chunk |

#### Component architecture

```tsx
// MemoryGraphView.tsx — follows KnowledgeMapView pattern

const MemoryGraphView = () => {
  // 1. Get current conversation messages from Zustand store
  const messages = useAppStore(s => {
    const conv = s.conversations.get(s.activeConversationId ?? "");
    return conv?.messages ?? [];
  });

  // 2. POST to /api/system/memory-graph with messages
  // 3. Debounce: re-fetch on message changes (500ms debounce)
  // 4. Render ForceGraph3D with:
  //    - nodeThreeObject: custom sphere with role-based color + glow
  //    - nodeLabel: hover shows preview + stats tooltip
  //    - onNodeClick: dispatch scroll-to-message event
  //    - linkWidth: proportional to similarity score
  //    - linkColor: type-based (sequence=dim, similarity=bright, memory=cyan)
};
```

#### Color scheme (matching existing Mantine/knowledge-map theme)

| Node Type | Color | Meaning |
|---|---|---|
| System prompt | `#a855f7` (purple) | Always present, central hub |
| User messages | `#3b82f6` (blue) | User input |
| Assistant messages | `#14b8a6` (teal) | Model output |
| Tool calls/results | `#10b981` (green) | Tool execution |
| MindBase memories | `#06b6d4` (cyan) | Persistent knowledge |
| Trimmed (any role) | 30% opacity ghost | Would be dropped by smart trim |
| High relevance | Amber glow ring | cosine similarity > 0.8 to current query |

#### Node sizing

- Size proportional to `sqrt(tokens)` — prevents massive nodes but shows relative weight
- System prompt hub: fixed large size
- Memory entries: fixed small size

#### Click-to-scroll

```tsx
// On node click in MemoryGraphView:
onNodeClick={(node) => {
  if (node.messageIndex != null) {
    window.dispatchEvent(
      new CustomEvent("ta:scroll-to-message", {
        detail: { index: node.messageIndex }
      })
    );
  }
}}

// In ChatMessages.tsx — listen for the event:
useEffect(() => {
  const handler = (e: CustomEvent) => {
    const { index } = e.detail;
    // scroll virtualized list to index
  };
  window.addEventListener("ta:scroll-to-message", handler);
  return () => window.removeEventListener("ta:scroll-to-message", handler);
}, []);
```

This uses the same `CustomEvent` pattern the codebase already uses for `ta:llama-online` and `ta:preset-changed`.

#### Stats overlay

Small overlay panel (bottom-left, similar to knowledge map legend position):
```
Context: 42,180 / 131,072 tokens (32%)
Messages: 18 kept / 24 total
Memories: 7 loaded
Embedding: online | MindBase: online
```

---

### Phase 3: Detail Panel + Polish (1-2 days)

**Goal:** Click a node to see full content in a side panel, visual polish.

#### Detail panel (right side, matches KnowledgeMapView's NodeDetailPanel)

- Shows: full message content (rendered markdown), role, timestamp, token count, relevance score bar, kept/trimmed badge
- For memory nodes: shows content, tags, source, relevance
- For system prompt nodes: shows which components are active

#### Visual polish

- Animated entry: new nodes spring in with physics
- Glow shader on high-relevance nodes (CSS `box-shadow` on HTML overlay or Three.js post-processing)
- Sequence lines: thin dashed lines connecting messages in chronological order
- Similarity lines: solid lines connecting semantically similar nodes
- Background: `#0B0D17` matching knowledge map
- Camera auto-focuses on most relevant cluster on load

---

### Phase 4: Real-time Updates (1 day)

**Goal:** Visualization updates live as conversation progresses.

#### Trigger mechanism

- After each assistant response completes (SSE `[DONE]`), re-fetch memory graph
- Use `window.dispatchEvent(new CustomEvent("ta:message-complete"))` from `chatService.ts`
- `MemoryGraphView` listens and re-fetches with 1s debounce
- New nodes animate into position via force simulation (react-force-graph handles this natively — just update `graphData` prop)

#### Incremental optimization

- Cache embeddings server-side (already done by `EmbeddingCache`)
- Only re-embed new messages; reuse cached embeddings for existing ones
- Frontend caches last graph and merges incrementally

---

### Phase 5 (Future): UMAP Point Cloud View

**Goal:** Add a second visualization mode showing true semantic topology.

#### Additional dependencies

```bash
bun add three @react-three/fiber @react-three/drei umap-js
bun add -d @types/three
```

#### What it adds

- Toggle between "Graph" and "Space" view modes
- UMAP projects 1024-dim embeddings to 3D coordinates (server-side via `umap-js` on Bun)
- Point cloud rendering with instanced meshes
- Points positioned by actual semantic similarity (mathematically accurate, not force-simulated)
- Custom shaders for glow/bloom effects

This is a separate effort (~5 days) and can be deferred.

---

## File Summary

### New files (Phases 1-4)

| File | Phase |
|---|---|
| `src/components/memory-graph/MemoryGraphView.tsx` | 2 |
| `src/components/memory-graph/MemoryGraphView.module.css` | 2 |
| `src/components/memory-graph/memoryGraphData.ts` | 2 |

### Modified files

| File | Phase | Change |
|---|---|---|
| `server/src/services/contextManager.ts` | 1 | Export `buildGroups()` + `MessageGroup` |
| `server/src/routes/system.ts` | 1 | Add `POST /system/memory-graph` |
| `src/components/layout/RightPanel.tsx` | 2 | Add Memory tab |
| `src/vite.config.ts` | 2 | Add vendor-three chunk |
| `src/components/chat/ChatMessages.tsx` | 2 | Listen for `ta:scroll-to-message` |
| `src/services/chatService.ts` | 4 | Dispatch `ta:message-complete` event |

### Dependencies to add

| Package | Phase | Workspace |
|---|---|---|
| `react-force-graph-3d` | 2 | `src/` |
| `three`, `@react-three/fiber`, `@react-three/drei`, `umap-js` | 5 (future) | `src/` |

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Embedding service (melmbox) down | Graceful degradation: show graph without similarity edges, all relevance = 0 |
| MindBase unreachable | Show graph without memory nodes (already handles this) |
| Large conversations (200+ messages) | Batch embedding already supports this (~2s for 200 texts). Group-level embedding (not per-message) keeps N small |
| react-force-graph-3d no TS types | Write a local `.d.ts` declaration file |
| Three.js bundle size | `manualChunks` keeps it in a separate vendor chunk, lazy-loaded only when tab is opened |
| Pairwise similarity O(N^2) | N = number of groups (typically 20-50), not messages. 50^2 = 2500 comparisons = <1ms |

---

## Estimated Timeline

| Phase | Effort | Cumulative |
|---|---|---|
| Phase 1: Backend endpoint | 1 day | 1 day |
| Phase 2: Frontend force graph | 2-3 days | 3-4 days |
| Phase 3: Detail panel + polish | 1-2 days | 4-6 days |
| Phase 4: Real-time updates | 1 day | 5-7 days |
| Phase 5: UMAP point cloud (future) | 5 days | — |
