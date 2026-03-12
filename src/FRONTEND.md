# Bonobo Terminal — Frontend Documentation

## Overview

The frontend is a React 19 single-page application that combines an AI chat interface with an embedded terminal emulator. It communicates with the backend via HTTP (SSE streaming) and WebSockets (terminal I/O, tool approvals).

**Tech Stack**: React 19, Mantine 8, Zustand 5, Dexie 4, xterm.js 5.5, React Flow 12, Vite 6, TypeScript 5.7

---

## Quick Start

```bash
cd /home/ishevchenko/terminal-assistant/src
bun install
bun run dev        # Vite dev server on :5173
bun run typecheck  # TypeScript validation
bun run build      # Production build
```

The Vite dev server proxies `/api/*` and `/ws/*` to the backend at `localhost:3000`.

---

## Directory Structure

```
src/
├── main.tsx                          # Entry: React 19 + MantineProvider (dark)
├── App.tsx                           # Renders AppLayout
├── vite.config.ts                    # Proxy + manual chunk splitting
│
├── types/
│   ├── chat.ts                       # ChatMessage, Conversation, ContentPart
│   ├── tools.ts                      # ToolCall, RiskTier, ToolResult
│   └── terminal.ts                   # TerminalSession
│
├── stores/
│   └── appStore.ts                   # Zustand store (4 slices)
│
├── services/
│   ├── api.ts                        # Auth token + apiFetch + wsUrl
│   ├── chatService.ts                # SSE streaming (text + file upload)
│   ├── terminalService.ts            # Terminal WebSocket client
│   ├── storageService.ts             # Dexie IndexedDB persistence
│   └── exportService.ts              # JSON/Markdown export
│
├── hooks/
│   ├── useChat.ts                    # Chat send + stream orchestration
│   ├── useTerminal.ts                # xterm.js lifecycle + WS bridge
│   ├── useConversations.ts           # Conversation CRUD + IndexedDB
│   └── useToolApproval.ts            # Tool approval WebSocket
│
├── components/
│   ├── layout/
│   │   ├── AppLayout.tsx             # Root: header + split pane + footer
│   │   ├── ChatPanel.tsx             # Chat area (sidebar + messages + input)
│   │   ├── RightPanel.tsx            # Tabbed right panel (Terminal + Knowledge)
│   │   ├── TerminalPanel.tsx         # Terminal container (lazy)
│   │   └── StatusBar.tsx             # Model, tools, tokens, speed, context
│   ├── chat/
│   │   ├── ChatInput.tsx             # Textarea + file attach + send
│   │   ├── ChatMessages.tsx          # Scrollable message list
│   │   ├── ChatMessage.tsx           # Single message (text + images)
│   │   ├── ChatSidebar.tsx           # Conversation list + search
│   │   ├── StreamingMarkdown.tsx     # Streamdown markdown renderer
│   │   ├── ThinkingBlock.tsx         # Collapsible thinking section
│   │   ├── ToolCallCard.tsx          # Tool approval UI
│   │   └── InlineCodeBlock.tsx       # Code block with copy/run
│   ├── terminal/
│   │   ├── Terminal.tsx              # xterm.js wrapper
│   │   ├── DistroWatermark.tsx       # Linux distro icon watermark
│   │   └── distroIcons.tsx           # Distro icon definitions
│   ├── knowledge-map/
│   │   ├── KnowledgeMapView.tsx      # React Flow canvas + controls
│   │   ├── KnowledgeMapView.module.css # Wrapper with radial vignette
│   │   ├── KMapNode.tsx              # Custom glassmorphism node component
│   │   ├── KMapNode.module.css       # Node styles + pulse animation
│   │   └── knowledgeMapData.ts       # Graph builder + radial layout algorithm
│   ├── settings/
│   │   ├── SettingsDrawer.tsx        # Right drawer: all settings
│   │   ├── ModelSelector.tsx         # LLM model dropdown
│   │   ├── LlamaManager.tsx          # LLM process control (start/stop/swap)
│   │   ├── McpServerSettings.tsx     # MCP server management
│   │   ├── SshSettings.tsx           # SSH connections + hosts
│   │   ├── TunnelDashboard.tsx       # SSH tunnel viewer
│   │   └── ThemeToggle.tsx           # Dark/light toggle
│   └── ErrorBoundary.tsx             # React error boundary
```

---

## Architecture

### Data Flow: Chat Message Lifecycle

```
User types message + optional image
        │
        ▼
  ChatInput.onSend(message, file?)
        │
        ▼
  ChatPanel.handleSend()
  ├── Creates conversation if none active
  └── Calls useChat.sendMessage(convId, message, file?)
        │
        ▼
  useChat.sendMessage()
  ├── Reads fresh state via useAppStore.getState()
  ├── Builds ContentPart[] if file attached (FileReader → data URL)
  ├── Adds user message to store
  ├── Adds empty assistant placeholder to store
  ├── Sets isStreaming = true
  └── Calls streamChat() or streamChatWithFile()
        │
        ▼
  chatService.streamChat() / streamChatWithFile()
  ├── POST /api/chat (JSON) or /api/chat/upload (FormData)
  ├── Auth: Authorization: Bearer <token>
  └── Reads SSE stream line by line
        │
        ▼
  SSE Events dispatched to callbacks:
  ├── { type: "tools", names }       → setActiveTools()
  ├── { type: "thinking", content }  → updateLastMessageThinking()
  ├── { type: "content", content }   → updateLastMessage()
  ├── { type: "tool_result", ... }   → append to accumulated content
  └── [DONE]                         → setStreaming(false)
        │
        ▼
  Zustand store updates → React re-renders
  ├── ChatMessage renders StreamingMarkdown
  ├── ThinkingBlock shows thinking content
  └── StatusBar shows active tool badges
```

### Authentication Flow

```
Token source: server/.auth-token (copied by user)
        │
        ▼
  SettingsDrawer → PasswordInput
  ├── Zustand store: authToken (persisted)
  └── localStorage: "ta-auth-token" (via api.ts)
        │
   ┌────┴────┐
   ▼         ▼
 HTTP       WebSocket
 apiFetch()  wsUrl()
 Header:     Query param:
 Authorization: Bearer <token>  ?token=<token>
        │
        ▼
  On 401 → dispatches CustomEvent("ta:auth-required")
        → SettingsDrawer auto-opens
```

**Persisted on startup**: `onRehydrateStorage` syncs Zustand's persisted `authToken` to `localStorage` so `api.ts` can read it immediately.

### WebSocket Connections

| Channel | URL | Direction | Payload |
|---------|-----|-----------|---------|
| Terminal I/O | `/ws/terminal/:convId?token=` | Bidirectional | Raw text (keyboard ↔ PTY output) |
| Terminal resize | `/ws/terminal/:convId?token=` | Client → Server | `{ type: "resize", cols, rows }` |
| Tool request | `/ws/approval/:convId?token=` | Server → Client | `{ type: "tool:request", toolCall }` |
| Tool approve/deny | `/ws/approval/:convId?token=` | Client → Server | `{ type: "tool:approve\|deny", toolCallId }` |
| Tool result | `/ws/approval/:convId?token=` | Server → Client | `{ type: "tool:result", toolCallId, content, status }` |

---

## State Management (Zustand)

### Store Slices

```typescript
// appStore.ts — single store with 4 slices

SettingsSlice {
  model: string              // Selected LLM model ID
  llmBaseUrl: string         // Backend URL (default "http://localhost:8080")
  authToken: string          // Bearer token
}

ConversationSlice {
  activeConversationId: string | null
  conversations: Map<string, Conversation>
  // Actions: addConversation, removeConversation, addMessage,
  //          updateLastMessage, updateLastMessageThinking
}

UISlice {
  sidebarOpen: boolean       // Chat sidebar visible
  settingsOpen: boolean      // Settings drawer open
  isStreaming: boolean        // SSE stream active
  activeTools: string[]      // Tools loaded for current request
  streamingTokens: number    // Token count during stream
  streamingSpeed: number     // Tokens per second
  contextUsed: number        // Context window tokens used
  contextMax: number         // Context window limit (131072)
}

ToolSlice {
  pendingApprovals: Map<string, PendingToolCall>
  toolResults: ToolResult[]
}
```

**Persisted fields** (localStorage `"bonobo-terminal-settings"`): `model`, `llmBaseUrl`, `authToken`, `sidebarOpen`

### Access Patterns

| Context | Pattern | Rationale |
|---------|---------|-----------|
| Component render | `useAppStore((s) => s.field)` | Selector-based, re-renders only on change |
| Async callbacks | `useAppStore.getState()` | Reads fresh state, avoids stale closures |
| Streaming loop | `getState().updateLastMessage()` | High-frequency updates without re-registering callbacks |

---

## Services

### api.ts — Authentication & HTTP

```typescript
getAuthToken(): string           // Read from localStorage
setAuthToken(token: string)      // Write to localStorage

apiFetch(input, init?): Promise<Response>
  // Auto-adds Authorization header
  // Auto-adds Content-Type: application/json for non-GET (unless already set)
  // Dispatches "ta:auth-required" on 401

wsUrl(path: string): string
  // Builds ws(s)://host/path?token=<token>
```

### chatService.ts — SSE Streaming

```typescript
streamChat(message, conversationId, history, model, callbacks, signal?)
  // POST /api/chat → SSE stream

streamChatWithFile(message, conversationId, history, model, file, callbacks, signal?)
  // POST /api/chat/upload (FormData) → SSE stream

// SSE callbacks:
interface SSECallbacks {
  onToken(token: string)                                    // Content delta
  onThinking(token: string)                                 // Thinking delta
  onTools(names: string[])                                  // Active tools
  onToolResult(data: { tool_call_id: string; result: string }) // Tool output
  onDone()
  onError(error: Error)
}
```

### terminalService.ts — Terminal WebSocket

```typescript
class TerminalWS {
  connect(conversationId: string)  // Opens WS to /ws/terminal/:convId
  send(data: string)               // Send keyboard input
  resize(cols: number, rows: number)  // Send resize event
  onData(cb: (data: string) => void)  // Receive terminal output
  onClose(cb: () => void)
  disconnect()
  get connected(): boolean
}
```

### storageService.ts — IndexedDB (Dexie)

```typescript
// Database: "terminal-assistant"
// Tables: conversations (id, updatedAt), messages (id, conversationId, timestamp)

storageService.listConversations()              // Ordered by updatedAt DESC
storageService.saveConversation(conv)
storageService.deleteConversation(id)           // Cascading delete with messages
storageService.getMessages(conversationId)      // Deserializes ContentPart[]
storageService.saveMessage(conversationId, msg) // Serializes ContentPart[]
```

**ContentPart[] serialization**: Vision messages with images are stored as JSON strings in IndexedDB (via `serializeContent` / `deserializeContent` helpers in `types/chat.ts`).

### exportService.ts — Conversation Export

```typescript
exportAsJSON(conversation: Conversation)     // Downloads .json file
exportAsMarkdown(conversation: Conversation) // Downloads .md with sections per message
```

---

## Hooks

### useChat()

Orchestrates the chat streaming lifecycle.

```typescript
const { sendMessage, stopStreaming } = useChat();

sendMessage(conversationId: string, message: string, file?: File)
  // 1. Reads fresh state via getState()
  // 2. Builds ContentPart[] if file present (data URL)
  // 3. Adds user message + assistant placeholder to store
  // 4. Calls streamChat/streamChatWithFile with accumulating callbacks
  // 5. Updates store as tokens arrive

stopStreaming()
  // Aborts the AbortController, sets isStreaming = false
```

### useTerminal({ conversationId })

Manages xterm.js terminal instance and WebSocket bridge.

```typescript
const { attach } = useTerminal({ conversationId });

// attach is a callback ref for the container div:
<div ref={attach} />

// Internally:
// - Creates xterm Terminal with FitAddon + WebLinksAddon
// - Connects TerminalWS on mount
// - Bridges: term.onData → ws.send, ws.onData → term.write
// - ResizeObserver + rAF debounce for responsive resize
// - Cleans up on unmount
```

### useConversations()

Loads conversations from IndexedDB on mount, provides CRUD.

```typescript
const { conversations, activeConversationId, setActiveConversation,
        createConversation, deleteConversation } = useConversations();
```

### useToolApproval(conversationId)

Manages the tool approval WebSocket and pending approval state.

```typescript
const { approve, deny } = useToolApproval(conversationId);

approve(toolCallId: string)  // Sends tool:approve via WS
deny(toolCallId: string)     // Sends tool:deny via WS
```

---

## Components

### Layout

| Component | Purpose |
|-----------|---------|
| `AppLayout` | Root layout: header toolbar (sidebar toggle, new chat, settings, theme) + resizable split pane (chat \| right panel) + status bar footer |
| `ChatPanel` | Chat area: optional sidebar + message list + input bar. Creates conversations on first message. |
| `RightPanel` | Tabbed panel: Terminal tab + Knowledge tab. Both lazy-loaded via `React.lazy`. |
| `TerminalPanel` | Terminal container. Shows placeholder when no conversation active. |
| `StatusBar` | Footer showing: model name, streaming badge, active tool group badges (color-coded), token count, speed (t/s), context usage bar |

### Chat

| Component | Props | Purpose |
|-----------|-------|---------|
| `ChatInput` | `onSend(msg, file?), disabled?` | Textarea (autosize 1-8 rows), Enter to send, Shift+Enter for newline. Paperclip button for image attachment with preview (jpeg/png/webp/gif, max 10MB). |
| `ChatMessages` | `messages[], streamingMessageId?` | Scrollable message list with auto-scroll (pauses when user scrolls up >100px). Empty state placeholder. |
| `ChatMessage` | `message, isStreaming?` | Renders user (blue icon) or assistant (teal icon). Extracts text + images from `ContentPart[]`. Shows ThinkingBlock, image gallery, StreamingMarkdown. |
| `ChatSidebar` | — | Searchable conversation list (filters titles + message content). Per-conversation menu: Export JSON, Export Markdown, Delete. |
| `StreamingMarkdown` | `content, isStreaming?` | Streamdown wrapper. Mode: `"streaming"` (animated fadeIn) or `"static"`. |
| `ThinkingBlock` | `content, isStreaming?` | Collapsible thinking section with violet accent. Auto-opens when streaming starts. |
| `ToolCallCard` | `toolCall, onApprove, onDeny` | Displays tool name, risk tier badge (color-coded), JSON arguments. Approve/Deny buttons. |
| `InlineCodeBlock` | `code, language?, onRun?, runnable?` | Code block with copy button, optional run-in-terminal button for shell commands, language label. |

### Settings

| Component | Purpose |
|-----------|---------|
| `SettingsDrawer` | Right drawer: model selector, LLM manager, auth token input, MCP servers, SSH settings. Auto-opens on 401. |
| `LlamaManager` | ik_llama.cpp process control: start/stop server, swap model presets (local + remote), status display. |
| `ModelSelector` | Dropdown fetching from `/api/models`. Auto-selects first model. |
| `McpServerSettings` | Connect/disconnect/test MCP servers. Shows discovered tools per server. Add form (SSE or stdio transport). |
| `SshSettings` | Active SSH connections with state badges + disconnect. Lists `~/.ssh/config` hosts. Embeds TunnelDashboard. |
| `TunnelDashboard` | Active SSH tunnels: local:port → remote:port, stream count, close button. Only renders when tunnels exist. |
| `ThemeToggle` | Dark/light mode ActionIcon using Mantine's `useMantineColorScheme`. |

### Knowledge Map

| Component | Purpose |
|-----------|---------|
| `KnowledgeMapView` | React Flow canvas showing a live system knowledge graph. Dark theme (`#0B0D17`), dual backgrounds (dots + lines), MiniMap, Controls. Polls `/api/system/knowledge-map` every 30s. Robust fitView with triple trigger (onInit + ResizeObserver + useEffect). |
| `KMapNode` | Custom node with glassmorphism styling. Status-colored accent border + dot (teal=online, blue=idle, gray=offline). Pulse animation on online nodes. Tooltip shows detail on hover. |
| `knowledgeMapData.ts` | Builds the graph from API response. Radial layout with angular clustering: children placed in an arc centered on parent's angle, weighted by subtree leaf count. Exports `buildGraph()` and `getConnectedNodeIds()`. |

**Neighbor highlighting**: On `onNodeMouseEnter`, connected nodes stay bright while unconnected nodes dim to 0.15 opacity. Connected edges brighten to gray-300, others fade. Original edge styles (including animated flag) are restored on `onNodeMouseLeave` via `baseEdgesRef`.

**Layout algorithm** (`radialLayout()`):
- Root at center (0,0), ring-1 spread over full circle starting from top
- Each parent's children placed in a proportional angular arc
- `RING_GAP = 280px` between rings, `MIN_ARC = 0.35 rad` minimum per child
- Subtree leaf count determines arc weight to prevent cramming

### Terminal

| Component | Purpose |
|-----------|---------|
| `Terminal` (TerminalView) | xterm.js container, wired via `useTerminal` hook |
| `DistroWatermark` | Faded Linux distribution icon in terminal background |

### Other

| Component | Purpose |
|-----------|---------|
| `ErrorBoundary` | Class component catching React errors. "Try again" / "Reload" buttons. |
| `ChatErrorBoundary` | Error boundary specific to chat rendering |
| `SudoPrompt` | Password prompt for sudo commands in terminal |

---

## Types

### chat.ts

```typescript
interface ChatMessage {
  id: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[] | null;  // Widened for vision
  thinking?: string | null;
  tool_calls?: ToolCallInfo[];
  tool_call_id?: string;
  timestamp: number;
}

type ContentPart = TextContentPart | ImageContentPart;
// TextContentPart: { type: "text", text: string }
// ImageContentPart: { type: "image_url", image_url: { url: string } }

// Helpers:
getTextContent(content): string | null        // Extracts text from any content format
serializeContent(content): string | null      // ContentPart[] → JSON string (for storage)
deserializeContent(content): string | ContentPart[] | null  // Reverse
```

### tools.ts

```typescript
type RiskTier = "read" | "write" | "execute" | "destructive";

interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  riskTier?: RiskTier;
}

interface ToolResult {
  toolCallId: string;
  content: string;
  status: "success" | "error" | "denied";
}
```

---

## Bundle Optimization

### Chunk Splitting (vite.config.ts)

| Chunk | Contents | Rationale |
|-------|----------|-----------|
| `vendor-mantine` | @mantine/core, @mantine/hooks | Large UI library, stable, cache-friendly |
| `vendor-xterm` | @xterm/xterm, fit addon, web-links addon | Only used in terminal panel |
| `vendor-streamdown` | streamdown | Markdown streaming library |
| Main chunk | App code | ~337KB (down from 1,370KB before splitting) |

### Lazy Loading

`RightPanel` lazy-loads both `TerminalView` and `KnowledgeMapView` via `React.lazy`:
- `TerminalView` defers the ~295KB xterm.js bundle until the Terminal tab is active
- `KnowledgeMapView` defers the React Flow bundle until the Knowledge tab is active

---

## Backend Integration Summary

### HTTP Endpoints Consumed

| Endpoint | Method | Service | Purpose |
|----------|--------|---------|---------|
| `/api/chat` | POST | chatService | Stream chat completion (SSE) |
| `/api/chat/upload` | POST | chatService | Stream chat with image (SSE) |
| `/api/models` | GET | ModelSelector | List available LLM models |
| `/api/mcp/servers` | GET/POST/DELETE | McpServerSettings | MCP server CRUD |
| `/api/ssh/connections` | GET/DELETE | SshSettings | SSH connection management |
| `/api/ssh/hosts` | GET | SshSettings | List SSH config hosts |
| `/api/ssh/tunnels` | GET/DELETE | TunnelDashboard | SSH tunnel management |
| `/api/system/distro` | GET | RightPanel | Local Linux distro detection |
| `/api/system/knowledge-map` | GET | KnowledgeMapView | LLM, melmbox, MCP status |
| `/api/llama/status` | GET | LlamaManager | ik_llama.cpp process status |
| `/api/llama/start` | POST | LlamaManager | Start LLM with preset |
| `/api/llama/stop` | POST | LlamaManager | Stop LLM process |
| `/api/llama/presets` | GET | LlamaManager | Available model presets |
| `/api/llama/swap` | POST | LlamaManager | Hot-swap model (router mode) |
| `/health` | GET | -- | Health check (no auth) |

### SSE Event Types

| Event `type` | Payload | Handler |
|-------------|---------|---------|
| `"tools"` | `{ names: string[] }` | `setActiveTools()` → StatusBar badges |
| `"thinking"` | `{ content: string }` | Accumulate → `updateLastMessageThinking()` |
| `"content"` | `{ content: string }` | Accumulate → `updateLastMessage()` |
| `"tool_calls"` | `{ calls: ToolCall[] }` | (Displayed in chat flow) |
| `"tool_result"` | `{ tool_call_id, result }` | Appended to accumulated content |
| `"[DONE]"` | — | `setStreaming(false)` |

---

## Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| State in callbacks | `useAppStore.getState()` | Avoids stale closures in async streaming callbacks. Empty `[]` dependency arrays. |
| Conversations as Map | `Map<string, Conversation>` | O(1) lookup vs O(n) array scan. Immutable updates via `new Map()`. |
| Auth dual-storage | Zustand (persisted) + localStorage | Zustand for UI reactivity, localStorage for `api.ts` non-React reads. Synced via `onRehydrateStorage`. |
| ContentPart[] in DB | Serialized as JSON string | IndexedDB `StoredMessage.content` stays `string|null`. Transparent via serialize/deserialize helpers. |
| File upload | FormData (no Content-Type header) | Browser auto-sets multipart boundary. Server receives raw File. |
| WS auth | Query param `?token=` | WebSocket constructor doesn't support custom headers. |
| SSE format | Structured `{ type, content }` | Backend sanitizes LLM output (strips `<think>` markup) before forwarding. |
| Knowledge Map fitView | Triple trigger: onInit + ResizeObserver + useEffect | Tab is lazy-loaded; container may have zero dimensions when data loads. `onInit` captures `ReactFlowInstance`, ResizeObserver fires when tab becomes visible, double `requestAnimationFrame` ensures React Flow has measured nodes before fitting. |
| Knowledge Map layout | Angular clustering radial layout | Children placed in arcs near their parent to prevent smoothstep edges from crossing unrelated nodes. Weighted by subtree size. |

---

## Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| react | 19.1.0 | UI framework |
| @mantine/core | 8.0.0 | Component library |
| @mantine/hooks | 8.0.0 | Utility hooks |
| zustand | 5.0.0 | State management |
| dexie | 4.0.0 | IndexedDB wrapper |
| @xterm/xterm | 5.5.0 | Terminal emulator |
| @xterm/addon-fit | 0.10.0 | Terminal auto-resize |
| @xterm/addon-web-links | 0.11.0 | Clickable URLs in terminal |
| streamdown | 2.4.0 | Streaming markdown renderer |
| @xyflow/react | 12.x | Graph/flow visualization (Knowledge Map) |
| react-resizable-panels | 2.x | Split pane layout |
| @tabler/icons-react | 3.x | Icon set |
| vite | 6.3.0 | Build tool + dev server |
| typescript | 5.7.0 | Type checking |
