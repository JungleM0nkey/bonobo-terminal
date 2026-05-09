# Frontend Technical Debt Remediation Roadmap

**Date**: 2026-03-31
**Scope**: Frontend stability, memory leaks, TypeScript safety, rendering performance, error handling
**Approach**: 6 phases, each independently deployable. Ordered by impact — stability and data-loss bugs first, then leaks, then perf.

---

## Rollback Strategy

Each phase committed as a single commit group. `git revert <phase-commit>` to roll back any phase. Phases are independently revertible.

---

## Phase 1: Stability & Data Loss Prevention

**Goal**: Fix bugs that cause silent data loss, unrecoverable UI crashes, and race conditions.

**Estimated effort: 1-2 hours**

### 1.1 Root ErrorBoundary — `App.tsx`

Currently `App.tsx` renders `<AppLayout />` with no error boundary. Only the chat message list is wrapped (`ChatErrorBoundary`). Any throw in StatusBar, SettingsDrawer, RightPanel, or layout code causes an unrecoverable white screen.

**Fix**: Wrap `AppLayout` in the existing `ErrorBoundary` component:

```tsx
// src/App.tsx
import { ErrorBoundary } from "./components/ErrorBoundary";

export function App() {
  return (
    <ErrorBoundary>
      <AppLayout />
    </ErrorBoundary>
  );
}
```

### 1.2 Conversation hydration race — `appStore.ts:355`

`activeConversationId` is persisted to localStorage via Zustand `persist`, but `conversations` Map is hydrated async from IndexedDB via `useConversations`. Between cold reload and hydration, `conversations.get(activeConversationId)` returns `undefined`. Messages sent in this window are silently dropped by `useChat.sendMessage` (early return when `conv` is falsy).

**Fix**: Remove `activeConversationId` from `partialize`. Let `useConversations` set it after hydration completes (it already selects the first conversation if none is active). This eliminates the race entirely.

```typescript
// src/stores/appStore.ts — partialize
partialize: (state) => ({
  model: state.model,
  presetLabel: state.presetLabel,
  authToken: state.authToken,
  // REMOVED: activeConversationId
}),
```

If preserving the selected conversation across reloads is desired, gate the chat input on a `conversationsReady` flag:

```typescript
// Alternative: add a loading gate
conversationsReady: false,
setConversationsReady: (v: boolean) => set({ conversationsReady: v }),
```

Then in `useConversations`, call `setConversationsReady(true)` after IndexedDB hydration. Disable the send button while `!conversationsReady`.

### 1.3 localStorage try/catch — `api.ts:4-11`

`localStorage.getItem()`/`setItem()` throws `SecurityError` in Safari private browsing and when storage is disabled. If `getAuthToken()` throws, every `apiFetch()` call in the app fails with an unhandled exception.

**Fix**:

```typescript
export function getAuthToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ""; }
  catch { return ""; }
}

export function setAuthToken(token: string): void {
  try { localStorage.setItem(TOKEN_KEY, token); }
  catch { /* storage unavailable */ }
}
```

### 1.4 Sudo prompt not cleared on unmount — `useToolApproval.ts:91`

The cleanup function drains pending approvals but doesn't clear the sudo prompt state. If a `sudo:request` is active when the component unmounts, `sudoPrompt` remains set, and the resolve callback targets a closed WebSocket.

**Fix**: Add `setSudoPrompt(null)` before the drain loop:

```typescript
return () => {
  cancelled = true;
  setSudoPrompt(null);  // <-- add this
  const pending = useAppStore.getState().pendingApprovals;
  for (const [, entry] of pending) {
    entry.resolve(false);
  }
  ws.close();
  wsRef.current = null;
};
```

### 1.5 URL.revokeObjectURL sync after click — `exportService.ts:10`

`URL.revokeObjectURL(url)` fires immediately after `a.click()`. The browser downloads the blob asynchronously — revoking immediately can produce zero-byte downloads in Firefox.

**Fix**: Delay revocation:

```typescript
a.click();
setTimeout(() => URL.revokeObjectURL(url), 1000);
```

---

## Phase 2: Memory & Resource Leaks

**Goal**: Fix GPU memory leaks and cleanup omissions in Three.js components.

**Estimated effort: 2-3 hours**

### 2.1 Three.js texture cache leak — `MemoryGraphView.tsx:40`

`iconTextureCache` is a module-level `Map<string, THREE.CanvasTexture>` that persists across component mount/unmount cycles. After a remount (tab switch), the cached textures reference a destroyed WebGL context, causing silent render corruption. The textures are also never `.dispose()`d — a GPU memory leak over long sessions.

**Fix**: Move the cache inside the component via `useRef`. Dispose all textures on unmount:

```typescript
const textureCacheRef = useRef(new Map<string, THREE.CanvasTexture>());

useEffect(() => {
  return () => {
    for (const tex of textureCacheRef.current.values()) tex.dispose();
    textureCacheRef.current.clear();
  };
}, []);
```

Update `getIconTexture()` to accept the cache ref.

### 2.2 Three.js geometry disposal — `MemoryGraphView.tsx:432-487`

`makeGeometry()` creates `BufferGeometry` objects inside the `nodeThreeObject` callback. When graph data updates, new geometries are allocated for existing nodes without disposing the old ones. Each retained geometry holds a GPU buffer.

**Fix**: Track created geometries in a `useRef<Set<THREE.BufferGeometry>>`, dispose all on unmount and on graph data change:

```typescript
const geoSetRef = useRef(new Set<THREE.BufferGeometry>());

// inside nodeThreeObject callback:
const geo = makeGeometry(n.type, radius);
geoSetRef.current.add(geo);

// cleanup:
useEffect(() => {
  return () => {
    for (const geo of geoSetRef.current) geo.dispose();
    geoSetRef.current.clear();
  };
}, []);
```

### 2.3 Grid setup effect missing dependency array — `MemoryGraphView.tsx:226`

The `useEffect` at line 226 has no dependency array. Runs after every render. The `gridAdded.current` guard prevents duplicate grids but the effect body still executes unnecessarily on every streaming token.

**Fix**: Add `[]` dependency array. The effect only needs to run once on mount:

```typescript
useEffect(() => {
  // ... grid setup, d3 force config ...
}, []);
```

### 2.4 Move `makeGeometry` outside component

`makeGeometry()` is a pure function (no closures) declared inside the component body. Move it to module scope to avoid recreation on every render:

```typescript
// Module scope (before component function)
function makeGeometry(type: MemoryGraphNode["type"], r: number): THREE.BufferGeometry {
  switch (type) { /* ... */ }
}
```

---

## Phase 3: Error Handling Gaps

**Goal**: Add missing catch handlers and null guards to prevent unhandled promise rejections and silent failures.

**Estimated effort: 1-2 hours**

### 3.1 Unhandled promise rejections — 7 sites

Add `.catch()` or try/catch to these fire-and-forget async calls:

| File | Line | Call | Fix |
|------|------|------|-----|
| `useDownloads.ts` | 16 | `fetchDownloads().then(...)` | Add `.catch(() => {})` |
| `useScreenshots.ts` | 16 | `refresh()` body | Wrap in try/catch |
| `ModelPicker.tsx` | 29 | `.catch(() => {})` | Already handled — but log for visibility |
| `ChatInput.tsx` | 87 | `catch { /* ignore */ }` | Add `console.debug("[ChatInput] preset fetch failed:", e)` |
| `EnvironmentSettings.tsx` | 60 | `disconnectSsh(id)` | Wrap in `.catch(console.debug)` |
| `InfrastructureSettings.tsx` | 60 | `disconnectSsh(id)` | Same |
| `McpServerSettings.tsx` | 45 | `disconnectServer(id)` | Same |

### 3.2 navigator.clipboard without catch — 5 sites

`navigator.clipboard.writeText()` rejects when page is unfocused or lacks permission. Add `.catch(() => {})`:

- `StreamingMarkdown.tsx` lines 51, 116, 217, 366
- `ErrorBlock.tsx` line 18

### 3.3 Response `.ok` check before `.json()` — `RightPanel.tsx:98`

```typescript
// Before:
apiFetch("/api/system/distro").then((r) => r.json()).then(...)

// After:
apiFetch("/api/system/distro")
  .then((r) => r.ok ? r.json() : null)
  .then((data) => { if (data) setDistro(data.distro); })
  .catch(() => {});
```

---

## Phase 4: Rendering Performance

**Goal**: Reduce unnecessary re-renders during streaming and preset changes.

**Estimated effort: 2-3 hours**

### 4.1 Consolidate ModelPanel cascading store updates — `ModelPanel.tsx:239-253`

Currently 7 separate `useEffect` hooks each call individual `set()` on preset change. Each triggers independent subscriber re-renders. Additionally, these flags are only refreshed when ModelPanel is mounted (SettingsDrawer open).

**Fix**: Move derived preset state computation into `usePresetSync` hook (which already fetches presets from the server). Replace 7 individual setters with a single batch action:

```typescript
// appStore.ts — add a single batch action:
setActivePresetMeta: (meta: {
  isRemote: boolean;
  supportsVision: boolean;
  provider: string | null;
  pricing: object | null;
  contextSize: number | null;
  modelId: string;
  label: string;
}) => set({ ... }),
```

Then in `usePresetSync`, call `setActivePresetMeta(...)` once when presets or activePresetId changes. Remove the 7 useEffects from ModelPanel.

### 4.2 Inline callbacks in ChatPanel — `ChatPanel.tsx:175,180`

Two inline arrow functions (`onStop`, `onRegenerate`) create new references every render, forcing `ChatInput` to re-render on every parent update:

**Fix**: Extract to `useCallback`:

```typescript
const handleStop = useCallback(() => {
  if (activeConversationId) stopStreaming(activeConversationId);
}, [activeConversationId, stopStreaming]);

const handleRegenerate = useCallback(() => {
  if (activeConversationId) regenerate(activeConversationId);
}, [activeConversationId, regenerate]);
```

Pass `handleStop` and `handleRegenerate` as props. Conditionally render the button (or pass `disabled`) instead of conditionally passing the callback.

### 4.3 React.memo on ChatMessage — `ChatMessage.tsx`

`ChatMessage` re-renders when the parent message list updates for any message. Wrap in `React.memo` with a custom comparator:

```typescript
export const ChatMessage = memo(function ChatMessage({ ... }: ChatMessageProps) {
  // ... existing body
});
```

Also memoize `extractContent` and `extractError` inside the component:

```typescript
const { text: rawText, images } = useMemo(
  () => extractContent(message.content),
  [message.content]
);
```

### 4.4 Combine useAppStore subscriptions in ChatInput — `ChatInput.tsx:41-46`

Six separate `useAppStore` selectors trigger re-renders independently. Combine with `useShallow`:

```typescript
import { useShallow } from "zustand/react/shallow";

const { speed, llamaStatus, llamaError, presetIsRemote, presetLabel, syntheticQuota } =
  useAppStore(useShallow((s) => ({
    speed: s.streamingSpeed,
    llamaStatus: s.llamaStatus,
    llamaError: s.llamaError,
    presetIsRemote: s.presetIsRemote,
    presetLabel: s.presetLabel,
    syntheticQuota: s.syntheticQuota,
  })));
```

### 4.5 Inline styles constant extraction — `ModelPanel.tsx:728`

Move repeated inline style objects to module scope:

```typescript
const API_KEY_INPUT_STYLES = {
  input: { fontFamily: "var(--font-mono)", fontSize: "10px", borderRadius: 0 },
} as const;
```

### 4.6 ChatMessages useEffect dependency — `ChatMessages.tsx:44`

`inlineToolCalls` is an array reference that changes on every tool result update. Replace with scalar:

```typescript
// Before:
messages[messages.length - 1]?.inlineToolCalls

// After:
messages[messages.length - 1]?.inlineToolCalls?.length
```

---

## Phase 5: Bundle Size & Code Splitting

**Goal**: Reduce initial bundle size by lazy-loading heavy libraries.

**Estimated effort: 1-2 hours**

### 5.1 Lazy-load mermaid — `StreamingMarkdown.tsx:7`

Mermaid is ~300KB minified, imported eagerly. Only needed when a message contains mermaid code blocks (which is rare).

**Fix**: Dynamic import on first use:

```typescript
let mermaidInstance: typeof import("mermaid").default | null = null;

async function getMermaid() {
  if (!mermaidInstance) {
    const m = await import("mermaid");
    mermaidInstance = m.default;
    mermaidInstance.initialize({ /* ... */ });
  }
  return mermaidInstance;
}
```

Call `getMermaid()` inside `preprocessMermaid()` and the toolbar render callback. Until loaded, show a loading placeholder in the mermaid container.

### 5.2 Selective Three.js imports — `MemoryGraphView.tsx:3`

Replace wildcard import with selective:

```typescript
// Before:
import * as THREE from "three";

// After:
import {
  GridHelper,
  CanvasTexture,
  MeshBasicMaterial,
  SphereGeometry,
  BoxGeometry,
  // ... only what's used
} from "three";
```

Estimated savings: ~100-150KB after tree-shaking.

### 5.3 Vite manual chunks — `vite.config.ts`

Add vendor chunks for mermaid and memory-graph:

```typescript
manualChunks(id) {
  if (id.includes("mermaid")) return "vendor-mermaid";
  // existing chunks...
}
```

---

## Phase 6: TypeScript Hardening

**Goal**: Replace unsafe type patterns with proper type guards and interfaces.

**Estimated effort: 2-3 hours**

### 6.1 ForceGraph3D typed ref — `MemoryGraphView.tsx:197`

Replace `useRef<any>` with a proper interface:

```typescript
// src/types/react-force-graph-3d.d.ts — add:
interface ForceGraph3DInstance {
  scene(): THREE.Scene;
  camera(): THREE.Camera;
  renderer(): THREE.WebGLRenderer;
  d3Force(name: string, force?: unknown): unknown;
  d3ReheatSimulation(): void;
}

// Component:
const graphRef = useRef<ForceGraph3DInstance | null>(null);
```

### 6.2 Replace double casts with type guards — 8+ sites

The `as unknown as MemoryGraphNode` pattern in MemoryGraphView callbacks can be replaced by defining proper generics on the ForceGraph3D component:

```typescript
<ForceGraph3D<MemoryGraphNode, MemoryGraphLink>
  nodeThreeObject={(node: MemoryGraphNode) => { ... }}
  onNodeClick={(node: MemoryGraphNode) => { ... }}
/>
```

If the library doesn't support this, add a narrowing helper:

```typescript
function asGraphNode(node: { [key: string]: unknown }): MemoryGraphNode {
  return node as MemoryGraphNode; // single cast point, documented
}
```

### 6.3 Replace non-null assertions with guards — 7 sites

| File | Line | Pattern | Fix |
|------|------|---------|-----|
| `main.tsx` | 79 | `document.getElementById("root")!` | `?? throw` |
| `MemoryGraphView.tsx` | 153 | `canvas.getContext("2d")!` | `if (!ctx) return fallback` |
| `useChat.ts` | 103, 112 | `abortControllers.get(id)!` | Guard with `if (!ctrl) return` |
| `chatService.ts` | 54 | `clearTimeout(staleTimerId!)` | `if (staleTimerId) clearTimeout(staleTimerId)` |
| `SymbolListResult.tsx` | 43-46 | Regex destructure `match[1]!` | Guard with `if (!match) continue` |
| `FileTreeResult.tsx` | 59 | `connectorMatch[1]!` | `connectorMatch?.[1] ?? ""` |

### 6.4 Imperative handle via proper React pattern — `SlashCommandMenu.tsx:121`

Replace the cast-to-add-property pattern with `useImperativeHandle` + `forwardRef`:

```typescript
// SlashCommandMenu.tsx
export const SlashCommandMenu = forwardRef<{ handleKeyDown: (e: KeyboardEvent) => boolean }, Props>(
  (props, ref) => {
    useImperativeHandle(ref, () => ({
      handleKeyDown,
    }));
    // ...
  }
);
```

### 6.5 Stable keys for mutable lists — 4 sites

| File | Line | List | Stable key |
|------|------|------|------------|
| `ResourcesOverlay.tsx` | 143 | `processes` | `proc.name` |
| `FileTreeResult.tsx` | 128 | `nodes` | `` `${node.depth}-${node.name}` `` |
| `ChatMessage.tsx` | 161 | `images` | Image URL or `src` |
| `SearchResult.tsx` | 109 | `paths` | `p` (the path string itself) |

---

## Phase Summary

| Phase | Focus | Effort | Impact |
|-------|-------|--------|--------|
| 1 | Stability & data loss | 1-2h | Prevents silent message loss, white-screen crashes |
| 2 | Memory leaks | 2-3h | Fixes GPU memory leaks in long sessions |
| 3 | Error handling | 1-2h | Eliminates unhandled rejections, silent failures |
| 4 | Rendering performance | 2-3h | Reduces re-renders during streaming by ~60-70% |
| 5 | Bundle size | 1-2h | ~400KB reduction in initial load |
| 6 | TypeScript hardening | 2-3h | Eliminates unsafe casts and non-null assertions |

**Total estimated effort: 10-15 hours across all phases.**

---

## Verification

After each phase, verify:

1. `cd src && bun run typecheck` — no new TS errors
2. `bun run build` — production build succeeds
3. Manual smoke test: load app, switch conversations, stream a response, open settings, switch to memory graph tab, export a conversation
4. Check browser DevTools console for unhandled rejections
5. For Phase 2 specifically: open Memory Graph, switch tabs back and forth 5x, check GPU memory in `chrome://gpu` or DevTools Performance Monitor
