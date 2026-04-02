# Bonobo Terminal — Frontend Documentation

## Overview

The frontend is a React 19 single-page application that combines an AI chat interface with an embedded terminal emulator. It communicates with the backend via HTTP (SSE streaming) and WebSockets (terminal I/O, tool approvals).

**Tech Stack**: React 19, Mantine 8, Zustand 5, Dexie 4, xterm.js 5.5, React Flow 12, react-force-graph-3d, Vite 6, TypeScript 5.9

---

## Quick Start

```bash
cd /home/ishevchenko/bonobo-terminal
bun install
bun run dev:client   # Vite dev server on :5173
bun run typecheck    # TypeScript validation (frontend: tsc --noEmit -p src/tsconfig.json)
bun run build        # Production build
```

The Vite dev server proxies `/api/*` and `/ws/*` to the backend at `localhost:3000`.

---

## Directory Structure

```
src/
├── main.tsx                              # Entry: React 19 + MantineProvider (dark)
├── App.tsx                               # Renders AppLayout
├── vite.config.ts                        # Proxy + manual chunk splitting
│
├── types/
│   ├── chat.ts                           # ChatMessage, Conversation, ContentPart
│   ├── tools.ts                          # ToolCall, RiskTier, ToolResult
│   ├── terminal.ts                       # TerminalSession
│   ├── downloads.ts                      # Download types
│   ├── three.d.ts                        # Three.js ambient declarations
│   └── react-force-graph-3d.d.ts         # Force graph type shim
│
├── stores/
│   ├── settingsStore.ts                  # Auth, model, preset label
│   ├── conversationStore.ts              # Conversations + message mutations
│   ├── uiStore.ts                        # UI state, llama status, signals
│   ├── toolStore.ts                      # Approvals, tool results, sudo
│   ├── downloadStore.ts                  # Downloads CRUD
│   └── index.ts                          # Barrel re-export
│
├── services/
│   ├── api.ts                            # Auth token + apiFetch + wsUrl
│   ├── chatService.ts                    # SSE streaming (text + file upload)
│   ├── terminalService.ts                # Terminal WebSocket client
│   ├── storageService.ts                 # Dexie IndexedDB persistence
│   ├── exportService.ts                  # JSON/Markdown export
│   ├── downloadService.ts               # Download manager API client
│   ├── screenshotService.ts             # Screenshot API client
│   ├── benchmarkService.ts             # Streaming benchmark API client
│   ├── knowledgeService.ts             # Knowledge base API client
│   ├── recordingService.ts             # Session recording
│   └── slashCommands.ts                # Slash command registry + handlers
│
├── hooks/
│   ├── useChat.ts                        # Chat send + stream orchestration
│   ├── useChatActions.ts                 # Slash commands, screenshot, debug dump
│   ├── useConversations.ts               # Conversation CRUD + IndexedDB
│   ├── useToolApproval.ts                # Tool approval WebSocket
│   ├── useTerminal.ts                    # xterm.js lifecycle + WS bridge
│   ├── useInputHistory.ts               # Shell-style up/down cycling
│   ├── useFileAttachment.ts             # File state, paste handler, validation
│   ├── useDragDrop.ts                   # Generic drag-and-drop
│   ├── useVram.ts                       # GPU VRAM polling
│   ├── useMelmboxStatus.ts             # Remote service health polling
│   ├── useLlamaActions.ts              # Shared start/stop/restart (deduped)
│   ├── useLlamaStatus.ts              # Llama SSE status stream
│   ├── usePresetSync.ts               # Preset selection sync
│   ├── useDownloads.ts                # Download state management
│   └── useScreenshots.ts             # Screenshot state management
│
├── utils/
│   ├── content.ts                        # Content part helpers
│   ├── fileValidation.ts               # File type/size validation
│   ├── fileToDataUrl.ts                # File → data URL conversion
│   ├── formatters.ts                   # Number/size formatting
│   ├── groupToolCalls.ts              # Group tool calls for rendering
│   ├── streamCallbacks.ts            # SSE callback factory
│   ├── toolGroups.ts                  # StatusBar tool categorization
│   └── sourceExtractor.ts            # Extract source references from text
│
├── components/
│   ├── layout/
│   │   ├── AppLayout.tsx                 # Root: header + split pane + footer
│   │   ├── ChatPanel.tsx                 # Chat area (sidebar + messages + input)
│   │   ├── RightPanel.tsx                # Tabbed panel (Terminal, Knowledge, Memory, etc.)
│   │   ├── TerminalPanel.tsx             # Terminal container (lazy)
│   │   └── StatusBar.tsx                 # Model, tools, tokens, speed, context
│   │
│   ├── chat/
│   │   ├── ChatInput.tsx                 # Textarea + file attach + model picker + send
│   │   ├── ChatMessages.tsx              # Scrollable message list
│   │   ├── ChatMessage.tsx               # Single message (text + images)
│   │   ├── ChatSidebar.tsx               # Conversation list + search
│   │   ├── ChatTabBar.tsx               # Tab bar for conversation management
│   │   ├── ModelPicker.tsx              # Model preset picker (local/remote tabs)
│   │   ├── StreamingMarkdown.tsx         # Streamdown markdown renderer
│   │   ├── ThinkingBlock.tsx             # Collapsible thinking section
│   │   ├── ToolCallCard.tsx              # Tool approval UI (approve/deny)
│   │   ├── ToolCallGroup.tsx            # Grouped tool call display
│   │   ├── ToolCallInline.tsx           # Inline tool call rendering
│   │   ├── InlineCodeBlock.tsx           # Code block with copy/run
│   │   ├── FileAttachmentChip.tsx       # File attachment preview chip
│   │   ├── ErrorBlock.tsx               # Error display block
│   │   ├── SourcesBlock.tsx             # Source reference display
│   │   ├── SudoPrompt.tsx               # Password prompt for sudo commands
│   │   ├── SlashCommandMenu.tsx         # Autocomplete for slash commands
│   │   ├── McpServerPicker.tsx          # MCP server selection overlay
│   │   ├── ResourcesOverlay.tsx         # Resource overlay panel
│   │   ├── ChatErrorBoundary.tsx        # Error boundary for chat rendering
│   │   ├── MessageSkeleton.tsx          # Loading skeleton for messages
│   │   │
│   │   ├── tool-results/                # Structured tool result renderers
│   │   │   ├── ToolResultRenderer.tsx   # Dispatcher for result type
│   │   │   ├── CommandResult.tsx        # exec_command output
│   │   │   ├── FileContentResult.tsx    # read_file output
│   │   │   ├── FileTreeResult.tsx       # Directory tree view
│   │   │   ├── FileListResult.tsx       # find_files output
│   │   │   ├── SymbolListResult.tsx     # list_symbols output
│   │   │   ├── SearchResult.tsx         # search_code output
│   │   │   ├── ToolListResult.tsx       # Tool discovery results
│   │   │   ├── VideoResult.tsx          # Video generation result
│   │   │   └── RawResult.tsx            # Fallback raw text display
│   │   │
│   │   └── shared/                      # Shared chat sub-components
│   │       ├── CopyIconButton.tsx       # Reusable copy-to-clipboard button
│   │       ├── PathChip.tsx             # File path display chip
│   │       └── CollapsibleSection.tsx   # Reusable collapsible section
│   │
│   ├── settings/
│   │   ├── SettingsDrawer.tsx            # Tabbed settings drawer (Model, Toolbox, Infrastructure)
│   │   ├── ModelPanel.tsx               # Model preset cards, start/stop, speed test
│   │   ├── PresetGrid.tsx              # Grid of model preset cards
│   │   ├── InferenceTuning.tsx         # Inference parameter overrides
│   │   ├── BuiltinToolsSection.tsx     # Keyword-triggered tool groups list
│   │   ├── ExternalSourceSettings.tsx  # MCP servers + CLI tools unified list
│   │   ├── ToolBudgetBar.tsx           # Loaded/cap tool count progress bar
│   │   ├── CliToolSettings.tsx         # CLI-as-Tool-Layer (ocli/mcp2cli) config
│   │   ├── McpServerSettings.tsx        # MCP server CRUD
│   │   ├── SshSettings.tsx              # SSH connections + hosts
│   │   ├── TunnelDashboard.tsx          # SSH tunnel viewer
│   │   ├── UpdatePanel.tsx             # ik_llama.cpp update management
│   │   ├── EnvironmentSettings.tsx     # Environment configuration
│   │   ├── InfrastructureSettings.tsx  # SSH + connections (collapsed default)
│   │   ├── ThemeToggle.tsx              # Dark/light mode toggle
│   │   ├── modelPanelTypes.ts          # Model panel type definitions
│   │   └── shared.tsx                  # Shared settings sub-components
│   │
│   ├── knowledge-map/
│   │   ├── KnowledgeMapView.tsx          # React Flow canvas + controls
│   │   ├── KMapNode.tsx                  # Custom node component
│   │   ├── KMapDetailPanel.tsx          # Node detail panel on click
│   │   ├── KMapLegend.tsx              # Map legend
│   │   ├── knowledgeMapData.ts           # Graph builder + layout
│   │   └── polyIcons.tsx               # Inline SVG poly icon components
│   │
│   ├── memory-graph/
│   │   ├── MemoryGraphView.tsx           # 3D force-directed graph (Three.js)
│   │   ├── MemoryLegend.tsx             # Collapsible legend (node shapes + link colors)
│   │   ├── MemoryStatsOverlay.tsx       # Context budget + service status
│   │   └── MemoryDetailPanel.tsx        # Node detail panel on click
│   │
│   ├── knowledge/
│   │   └── KnowledgeView.tsx            # RAG knowledge base management
│   │
│   ├── downloads/
│   │   ├── DownloadsView.tsx             # Downloads tab with progress list
│   │   ├── DownloadItem.tsx             # Single download with progress bar
│   │   └── AddDownloadModal.tsx         # Modal for adding new downloads
│   │
│   ├── screenshots/
│   │   ├── ScreenshotsView.tsx           # Screenshot gallery grid
│   │   └── ScreenshotItem.tsx           # Single screenshot with actions
│   │
│   ├── diagram/
│   │   └── DiagramPanelView.tsx          # Pan/zoom SVG diagram viewer
│   │
│   ├── benchmarks/
│   │   └── BenchmarkView.tsx             # Streaming performance benchmarks
│   │
│   ├── terminal/
│   │   ├── Terminal.tsx                  # xterm.js wrapper
│   │   ├── DistroWatermark.tsx          # Linux distro icon watermark
│   │   └── distroIcons.tsx              # Distro icon definitions
│   │
│   └── ErrorBoundary.tsx                 # React error boundary
```

---

## Architecture

### Data Flow: Chat Message Lifecycle

```
User types message + optional image/file
        |
        v
  ChatInput.onSend(message, file?)
        |
        v
  ChatPanel.handleSend()
  +-- Creates conversation if none active
  +-- Calls useChat.sendMessage(convId, message, file?)
        |
        v
  useChat.sendMessage()
  +-- Reads fresh state via useConversationStore.getState()
  +-- Builds ContentPart[] if file attached
  +-- Adds user message to store
  +-- Adds empty assistant placeholder to store
  +-- Sets isStreaming = true
  +-- Calls streamChat() or streamChatWithFile()
        |
        v
  chatService (SSE stream)
  +-- POST /api/chat (JSON) or /api/chat/upload (FormData)
  +-- Auth: Authorization: Bearer <token>
  +-- Reads SSE stream line by line
        |
        v
  SSE Events dispatched to callbacks (streamCallbacks.ts):
  +-- { type: "tools", names }        -> setActiveTools()
  +-- { type: "thinking", content }   -> updateLastMessageThinking()
  +-- { type: "content", content }    -> updateLastMessage()
  +-- { type: "tool_calls", calls }   -> ToolCallGroup/ToolCallInline rendering
  +-- { type: "tool_executing", ... } -> tool execution status
  +-- { type: "tool_result", ... }    -> append to accumulated content
  +-- { type: "usage", ... }          -> token/speed stats
  +-- [DONE]                          -> setStreaming(false)
        |
        v
  Zustand store updates -> React re-renders
```

### Authentication Flow

```
Token source: server/.auth-token
        |
        v
  SettingsDrawer -> PasswordInput
  +-- Zustand store: authToken (persisted)
  +-- localStorage: "ta-auth-token" (via api.ts)
        |
   +----+----+
   v         v
 HTTP       WebSocket
 apiFetch()  wsUrl()
 Header:     Query param:
 Authorization: Bearer <token>  ?token=<token>
        |
        v
  On 401 -> dispatches CustomEvent("ta:auth-required")
         -> SettingsDrawer auto-opens
```

### WebSocket Connections

| Channel | URL | Direction | Payload |
|---------|-----|-----------|---------|
| Terminal I/O | `/ws/terminal/:convId?token=` | Bidirectional | Raw text (keyboard <-> PTY output) |
| Terminal resize | `/ws/terminal/:convId?token=` | Client -> Server | `{ type: "resize", cols, rows }` |
| Tool request | `/ws/approval/:convId?token=` | Server -> Client | `{ type: "tool:request", toolCall }` |
| Tool approve/deny | `/ws/approval/:convId?token=` | Client -> Server | `{ type: "tool:approve|deny", toolCallId }` |
| Tool result | `/ws/approval/:convId?token=` | Server -> Client | `{ type: "tool:result", toolCallId, content, status }` |

---

## State Management (Zustand)

Five focused stores (split from the original monolithic appStore):

| Store | File | Purpose |
|-------|------|---------|
| `useSettingsStore` | `settingsStore.ts` | Auth, model ID, preset label (persisted to localStorage) |
| `useConversationStore` | `conversationStore.ts` | Conversations Map, message mutations (DRY helpers) |
| `useUIStore` | `uiStore.ts` | UI state, llama status, preset meta, signal counters |
| `useToolStore` | `toolStore.ts` | Tool approvals, results, sudo prompt |
| `useDownloadStore` | `downloadStore.ts` | Downloads CRUD |

Client-side persistence via Dexie (IndexedDB) for conversations. Settings persisted via Zustand `persist` middleware to localStorage `"bonobo-terminal-settings"`.

**Persisted fields** (localStorage): `model`, `presetLabel`, `authToken`

### Access Patterns

| Context | Pattern | Rationale |
|---------|---------|-----------|
| Component render | `useAppStore((s) => s.field)` | Selector-based, re-renders only on change |
| Async callbacks | `useAppStore.getState()` | Reads fresh state, avoids stale closures |
| Streaming loop | `getState().updateLastMessage()` | High-frequency updates without re-registering callbacks |

---

## SSE Event Types

| Event `type` | Payload | Handler |
|-------------|---------|---------|
| `"tools"` | `{ names: string[] }` | `setActiveTools()` -> StatusBar badges |
| `"thinking"` | `{ content: string }` | Accumulate -> `updateLastMessageThinking()` |
| `"content"` | `{ content: string }` | Accumulate -> `updateLastMessage()` |
| `"tool_calls"` | `{ calls: ToolCall[] }` | ToolCallGroup/ToolCallInline rendering |
| `"tool_executing"` | `{ tool_call_id, name }` | Execution status indicator |
| `"tool_result"` | `{ tool_call_id, result }` | Structured result renderers |
| `"usage"` | `{ prompt_tokens, completion_tokens, ... }` | Token/speed stats |
| `"[DONE]"` | -- | `setStreaming(false)` |

---

## Bundle Optimization

### Chunk Splitting (vite.config.ts)

| Chunk | Contents | Rationale |
|-------|----------|-----------|
| `vendor-mantine` | @mantine/core, @mantine/hooks | Large UI library, stable, cache-friendly |
| `vendor-xterm` | @xterm/xterm, fit addon, web-links addon | Only used in terminal panel |
| `vendor-streamdown` | streamdown | Markdown streaming library |
| Main chunk | App code | Remaining application code |

### Lazy Loading

`RightPanel` lazy-loads panels via `React.lazy`:
- `TerminalView` defers the xterm.js bundle until the Terminal tab is active
- `KnowledgeMapView` defers the React Flow bundle until the Knowledge tab is active
- `MemoryGraphView` defers the Three.js/force-graph bundle until the Memory tab is active

---

## Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| State in callbacks | `useAppStore.getState()` | Avoids stale closures in async streaming callbacks |
| Conversations as Map | `Map<string, Conversation>` | O(1) lookup vs O(n) array scan |
| Auth dual-storage | Zustand + localStorage | Zustand for UI reactivity, localStorage for non-React reads |
| File upload | FormData (no Content-Type header) | Browser auto-sets multipart boundary |
| WS auth | Query param `?token=` | WebSocket constructor doesn't support custom headers |
| SSE format | Structured `{ type, content }` | Backend sanitizes LLM output before forwarding |
| Tool result rendering | Type-dispatched renderers | Each tool result type gets a specialized visual treatment |
| Model picker | Custom overlay (not Popover) | Matches blocky terminal-like design aesthetic |
| Settings layout | Tabbed drawer (Model, Toolbox, Infrastructure) | Organized by concern, replaces old accordion layout |
