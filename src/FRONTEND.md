# Bonobo Terminal — Frontend Documentation

## Overview

The frontend is a React 19 single-page application that combines an AI chat interface with an embedded terminal emulator. It communicates with the backend via HTTP (SSE streaming) and WebSockets (terminal I/O, tool approvals).

**Tech Stack**: React 19, Mantine 8, Zustand 5, Dexie 4, xterm.js 5.5, React Flow 12, react-force-graph-3d, Vite 6, TypeScript 5.9

**Component Library**: `@bonobo/ui` — React component library that lives in its own repo (`m0nkey/bonobo-ui` on Gitea) and is installed from Verdaccio (`@bonobo/ui@^0.5.1` in `src/package.json`). Many files below are thin re-export wrappers (marked with `[lib]`) that forward to `@bonobo/ui`. The runtime `/components` viewer fetches a federation bundle directly from Gitea release assets — see `docs/component-viewer.md`.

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

Files marked `[lib]` are re-export wrappers for `@bonobo/ui` components — they contain no local logic. Files marked `[lib+wrap]` wrap a library component with app-specific bindings (e.g., API injection).

```
src/
├── main.tsx                              # Entry: React 19 + MantineProvider (dark)
├── App.tsx                               # Renders AppLayout
├── vite.config.ts                        # Proxy + manual chunk splitting
│
├── types/
│   ├── chat.ts                           # ChatMessage, Conversation, ContentPart
│   ├── tools.ts                          # ToolCall, RiskTier, ToolResult [lib]
│   ├── terminal.ts                       # TerminalSession
│   ├── downloads.ts                      # Download types [lib]
│   ├── events.ts                         # Custom event types
│   ├── api.ts                            # API response types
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
├── config/
│   └── timing.ts                         # UI timing constants [lib]
│
├── services/
│   ├── api.ts                            # Auth token + apiFetch + wsUrl
│   ├── chatService.ts                    # SSE streaming (text + file upload)
│   ├── terminalService.ts                # Terminal WebSocket client
│   ├── storageService.ts                 # Dexie IndexedDB persistence
│   ├── exportService.ts                  # JSON/Markdown export
│   ├── downloadService.ts               # Download manager API client
│   ├── screenshotService.ts             # Screenshot API client (ScreenshotEntry → [lib])
│   ├── benchmarkService.ts             # Streaming benchmark API client
│   ├── knowledgeService.ts             # Knowledge base API client
│   ├── projectApi.ts                    # Project + directory listing API client
│   ├── recordingService.ts             # Session recording
│   └── slashCommands.ts                # Slash command registry + handlers
│
├── hooks/
│   ├── useChat.ts                        # Chat send + stream orchestration
│   ├── useChatActions.ts                 # Slash commands, screenshot, debug dump
│   ├── useConversations.ts               # Conversation CRUD + IndexedDB
│   ├── useToolApproval.ts                # Tool approval WebSocket
│   ├── useTerminal.ts                    # xterm.js lifecycle + WS bridge
│   ├── useFileAttachment.ts             # File state, paste handler, validation [lib]
│   ├── useVram.ts                       # GPU VRAM polling (ResourceStats → [lib])
│   ├── useMelmboxStatus.ts             # Remote service health polling
│   ├── useLlamaActions.ts              # Shared start/stop/restart (deduped)
│   ├── useLlamaStatus.ts              # Llama SSE status stream
│   ├── usePresetSync.ts               # Preset selection sync
│   ├── useDownloads.ts                # Download state management
│   ├── useScreenshots.ts             # Screenshot state management
│   ├── useModelPanelState.ts         # Model panel composite state
│   ├── useProjects.ts                # Project CRUD operations
│   └── useVpnGateway.ts             # VPN gateway status
│
├── utils/
│   ├── streamCallbacks.ts            # SSE callback factory
│   └── toolGroups.ts                  # StatusBar tool categorization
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
│   │   ├── ChatErrorBoundary.tsx        # Error boundary for chat rendering
│   │   ├── ResourcesOverlay.tsx         # Resource overlay panel [lib]
│   │   ├── messages/
│   │   │   ├── ChatMessages.tsx         # Scrollable message list
│   │   │   ├── ChatMessage.tsx          # Single message (text + images)
│   │   │   ├── StreamingMarkdown.tsx    # Streamdown markdown renderer [lib]
│   │   │   └── codeBlockOverrides.css   # Shiki/streamdown overrides
│   │   ├── input/
│   │   │   ├── ChatInput.tsx            # Textarea + file attach + send
│   │   │   ├── ModelPicker.tsx          # Model preset picker (local/remote)
│   │   │   ├── ModelStatusBanner.tsx    # Model status banner [lib]
│   │   │   ├── SlashCommandMenu.tsx     # Slash command autocomplete [lib]
│   │   │   └── FileAttachmentChip.tsx   # File attachment preview chip [lib]
│   │   ├── blocks/                      # Inline message-embedded UI
│   │   │   ├── ThinkingBlock.tsx        # Collapsible thinking section [lib]
│   │   │   ├── ToolCallGroup.tsx        # Grouped tool call display [lib]
│   │   │   ├── ToolCallInline.tsx       # Inline tool call rendering [lib]
│   │   │   ├── SourcesBlock.tsx         # Source reference display [lib]
│   │   │   ├── ErrorBlock.tsx           # Error display block [lib]
│   │   │   ├── AuthErrorBlock.tsx       # Auth error display [lib]
│   │   │   ├── SudoPrompt.tsx           # Password prompt for sudo [lib]
│   │   │   ├── McpServerPicker.tsx      # MCP server selection overlay [lib]
│   │   │   └── ProjectPickerCard.tsx    # Inline project picker card
│   │   ├── sidebar/
│   │   │   ├── ChatSidebar.tsx          # Conversation list + search [lib]
│   │   │   ├── ChatTabBar.tsx           # Tab bar for conversation mgmt
│   │   │   └── AddToProjectMenu.tsx     # Add message/conv to project menu
│   │   └── floating/
│   │       ├── FloatingChatWindow.tsx   # Detachable chat window
│   │       └── HtmlPreviewWindow.tsx    # HTML artifact preview window
│   │
│   ├── settings/
│   │   ├── SettingsDrawer.tsx            # Tabbed settings drawer (Model, Toolbox, etc.)
│   │   ├── ModelPanel.tsx               # Model preset cards, start/stop, speed test
│   │   ├── modelPanelTypes.ts          # Model panel type re-exports [lib]
│   │   ├── InferenceTuning.tsx         # Inference parameter overrides
│   │   ├── GeneralSettingsTab.tsx      # General settings (theme, font, wrapping)
│   │   ├── BuiltinToolsSection.tsx     # Keyword-triggered tool groups list
│   │   ├── ExternalSourceSettings.tsx  # MCP servers + CLI tools unified list
│   │   ├── ToolBudgetBar.tsx           # Loaded/cap tool count progress bar
│   │   ├── CliToolSettings.tsx         # CLI-as-Tool-Layer (ocli/mcp2cli) config
│   │   ├── McpServerSettings.tsx        # MCP server CRUD
│   │   ├── SshSettings.tsx              # SSH connections + hosts
│   │   ├── TunnelDashboard.tsx          # SSH tunnel viewer
│   │   ├── UpdatePanel.tsx             # ik_llama.cpp update management
│   │   ├── InfrastructureSettings.tsx  # SSH + connections (collapsed default)
│   │   ├── AgentsPanel.tsx             # Sub-agent model configuration
│   │   ├── ApiKeysSection.tsx          # API key management
│   │   ├── SpeedTestModal.tsx          # Speed test dialog
│   │   ├── VideoModelSelector.tsx      # Video model selector
│   │   ├── useUpdateState.ts           # Update state hook + types
│   │   ├── update/                     # Update sub-components (5 files)
│   │   ├── PresetCard.tsx              # Model preset card [lib]
│   │   ├── PresetGrid.tsx              # Preset select dropdown [lib]
│   │   ├── ProviderGroup.tsx           # Provider group with presets [lib]
│   │   ├── ResourceBar.tsx             # VRAM/RAM resource bar [lib]
│   │   └── CrashHistoryPanel.tsx       # Crash history display [lib]
│   │
│   ├── knowledge-map/
│   │   ├── KnowledgeMapView.tsx          # React Flow canvas + controls
│   │   ├── KMapNode.tsx                  # Custom node component
│   │   ├── knowledgeMapData.ts           # Graph builder + layout
│   │   ├── KMapDetailPanel.tsx          # Node detail panel [lib]
│   │   ├── KMapLegend.tsx              # Map legend [lib]
│   │   └── polyIcons.tsx               # Poly icon components [lib]
│   │
│   ├── memory-graph/
│   │   ├── MemoryGraphView.tsx           # 3D force-directed graph (Three.js)
│   │   ├── memoryGraphData.ts           # Graph data types + utils [lib]
│   │   ├── memoryGraphRenderers.ts      # Three.js node/link renderers
│   │   ├── useMemoryGraphData.ts        # Data fetching hook
│   │   ├── useNodeAnimation.ts          # Node animation hook
│   │   ├── MemoryStatsOverlay.tsx       # Context budget + service status [lib]
│   │   ├── MemoryLegend.tsx             # Collapsible legend [lib]
│   │   └── MemoryDetailPanel.tsx        # Node detail panel [lib]
│   │
│   ├── knowledge/
│   │   └── KnowledgeView.tsx            # RAG knowledge base management
│   │
│   ├── downloads/
│   │   ├── DownloadsView.tsx             # Downloads tab with progress list
│   │   ├── DownloadItem.tsx             # Single download row [lib]
│   │   └── AddDownloadModal.tsx         # Modal for adding new downloads
│   │
│   ├── screenshots/
│   │   ├── ScreenshotsView.tsx           # Screenshot gallery list
│   │   └── ScreenshotItem.tsx           # Single screenshot row [lib]
│   │
│   ├── projects/
│   │   ├── ProjectsView.tsx              # Project list + management
│   │   ├── ProjectDetail.tsx             # Project detail view
│   │   └── CreateProjectModal.tsx        # New project dialog (uses DirectoryPicker)
│   │
│   ├── terminal/
│   │   ├── Terminal.tsx                  # xterm.js wrapper
│   │   ├── terminalThemes.ts           # Terminal color themes [lib]
│   │   ├── DistroWatermark.tsx          # Linux distro icon watermark [lib]
│   │   ├── distroIcons.tsx              # Distro icon definitions [lib]
│   │   └── TerminalSearch.tsx           # Terminal search overlay [lib]
│   │
│   ├── shared/
│   │   └── DirectoryPicker.tsx          # Directory picker [lib+wrap] (injects fetchDirectories API)
│   │
│   ├── benchmarks/
│   │   └── BenchmarkView.tsx             # Streaming performance benchmarks
│   │
│   └── diagram/ (removed — merged into SvgPanZoomViewer in @bonobo/ui)
```

---

## @bonobo/ui Component Library

Many frontend components have been extracted into `@bonobo/ui`, which lives in its own repo (`m0nkey/bonobo-ui` on Gitea) and is installed from Verdaccio — there is **no workspace mirror** in this repo. The app uses two patterns to consume it:

**Pure re-export** (`[lib]`): The app file contains only `export { Foo } from "@bonobo/ui"`. Used when the library component is fully self-contained and needs no app-specific wiring.

**Wrapper** (`[lib+wrap]`): The app file wraps the library component with app-specific bindings — typically injecting API calls, store values, or callbacks. Example: `DirectoryPicker` wraps the library's `DirectoryPicker` with `onFetchDirectories={fetchDirectories}`.

When adding new components, decide:
- **Library** (`~/bonobo-ui/`): Pure display, callback props, no store access, reusable across projects. Add to library, bump version, publish to Verdaccio, then bump `src/package.json`.
- **App** (`src/components/`): Business logic, store dependencies, API calls, app-specific behavior.

See the library's published `index.d.ts` (`node_modules/@bonobo/ui/dist/index.d.ts`) or `~/bonobo-ui/src/index.ts` for the complete export list.

**Build note:** `src/vite.config.ts` sets `build.target = "esnext"` because the Module Federation runtime emits top-level await, which the default `es2020` target rejects.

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
| `"content_rollback"` | `{ count: number }` | Trim last N chars from accumulated content |
| `"tool_calls"` | `{ calls: ToolCall[] }` | ToolCallGroup/ToolCallInline rendering |
| `"tool_executing"` | `{ tool_call_id, name }` | Execution status indicator |
| `"tool_result"` | `{ tool_call_id, result }` | Structured result renderers |
| `"usage"` | `{ prompt_tokens, completion_tokens, ... }` | Token/speed stats |
| `"fallback"` | `{ from, to, reason }` | Model fallback notification |
| `"rate_limit"` | `{ message, retryAfter }` | Rate limit notification |
| `"auth_error"` | `{ message }` | Auth error notification |
| `"error"` | `{ message }` | General error notification |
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
| Component library | `@bonobo/ui` with re-export wrappers | Reuse across projects; app files are thin wrappers, zero consumer changes |
| State in callbacks | `useAppStore.getState()` | Avoids stale closures in async streaming callbacks |
| Conversations as Map | `Map<string, Conversation>` | O(1) lookup vs O(n) array scan |
| Auth dual-storage | Zustand + localStorage | Zustand for UI reactivity, localStorage for non-React reads |
| File upload | FormData (no Content-Type header) | Browser auto-sets multipart boundary |
| WS auth | Query param `?token=` | WebSocket constructor doesn't support custom headers |
| SSE format | Structured `{ type, content }` | Backend sanitizes LLM output before forwarding |
| Tool result rendering | Type-dispatched renderers | Each tool result type gets a specialized visual treatment |
| Model picker | Custom overlay (not Popover) | Matches blocky terminal-like design aesthetic |
| Settings layout | Tabbed drawer (Model, Toolbox, Infrastructure) | Organized by concern |
| API injection pattern | Wrapper components with callback props | Library components stay pure; app wrappers inject API calls |
