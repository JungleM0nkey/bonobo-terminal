# Unified Toolbox Panel

**Date:** 2026-03-31
**Status:** Proposed
**Author:** Claude + ishevchenko

## Problem

The Connections tab in SettingsDrawer presents three separate sections — MCP Servers, Environment (SSH), and CLI Tools — that share a common purpose (extending the system's capabilities) but use different card designs, different add modals, and different mental models. Meanwhile, the system's 30+ built-in tools and its dynamic keyword-based tool routing are completely invisible to the user.

### Current Layout

```
Connections tab
├── MCP Servers          [+]     ← server cards with expandable tool lists
│   ├── airis-gateway (25 tools)
│   └── crawl4ai (3 tools)
├── ─── divider ───
├── Environment          [+]     ← SSH hosts with reachability dots
│   ├── melmbox ● 192.168.30.50:22
│   └── raidbox ● 192.168.20.2:22
├── ─── divider ───
└── CLI Tools            [+]     ← ocli/mcp2cli profiles with type badges
    ├── gitea-api [api] [read-only]
    └── searxng   [mcp] [read-write]
```

### Pain Points

1. **Fragmented view of capabilities** — MCP servers and CLI tools both provide "tools the model can use" but are in separate sections. Users must look in two places to understand available capabilities.

2. **SSH is an outlier** — SSH hosts are infrastructure endpoints that SSH *tools* connect to. They aren't "connections" in the same sense as MCP servers. Mixing them conflates tool sources with tool targets.

3. **Built-in tools are invisible** — ~30 registered tools organized into 16 keyword-triggered groups are completely hidden from the settings UI. Users only discover them through the Knowledge Map or by asking the model.

4. **No active context visibility** — The tool router dynamically selects 16-24 tools per message based on keyword matching. There's no way to see which tools are currently loaded, which triggers fired, or what the model's tool budget looks like.

5. **Three separate add modals** — MCP and CLI tool modals collect similar information (name, URL, transport) but are distinct implementations with slightly different field sets.

6. **Inconsistent card designs** — MCP cards show chevron + tool count; CLI cards show chevron + type + access badges; SSH cards show status dot + port badge. No shared visual language.

## Solution

Replace the **Connections** tab with a unified **Toolbox** tab that presents all tool sources — built-in, MCP, CLI, and infrastructure — in a single, hierarchical view organized by *source type*. The tab uses a consistent card design across all sources and adds visibility into the dynamic tool selection system.

### Core Principles

1. **Source-oriented hierarchy** — Everything is a "tool source" that provides one or more tools. Built-in groups, MCP servers, and CLI profiles are all sources.
2. **Consistent card design** — Every source card uses the same layout: icon + name + tool count badge + status indicator + actions. Expandable to show individual tools.
3. **Active context visibility** — A compact header shows the current tool budget (e.g., "12 / 16 tools loaded") and which trigger groups fired for the last message.
4. **SSH moves to infrastructure context** — SSH hosts are not tool sources. They appear as a collapsible "Infrastructure" section at the bottom, or move to the Environment scope of `get_system_info`. They remain manageable but aren't mixed with tool sources.

### Architecture

```
Toolbox tab
├── Tool Budget Bar          ← "12 / 16 tools loaded" + trigger badges
├── ─── ───
├── Built-in Tools           ← collapsible, shows keyword-triggered groups
│   ├── Core (always on)       8 tools
│   ├── Code Search            4 tools  [active]
│   ├── Web                    4 tools
│   ├── SSH                    7 tools  [active]
│   ├── Download               2 tools
│   ├── Video                  1 tool
│   ├── ...
│   └── Sub-agent              1 tool   [conditional]
├── ─── ───
├── External Sources    [+]  ← unified add button
│   ├── airis-gateway  ● 25 tools  [mcp]   ← MCP server
│   ├── crawl4ai       ● 3 tools   [mcp]   ← MCP server
│   ├── gitea-api      ● —         [cli]   ← CLI tool (ocli)
│   └── searxng        ● —         [cli]   ← CLI tool (mcp2cli)
├── ─── ───
└── Infrastructure       [+]  ← SSH hosts (collapsed by default)
    ├── melmbox  ● reachable
    └── raidbox  ● reachable
```

## Design Details

### 1. Tool Budget Bar

A compact horizontal bar at the top of the Toolbox tab showing the model's current tool state.

```
┌──────────────────────────────────────────────────┐
│  ■■■■■■■■■■■■░░░░  12 / 16 tools loaded          │
│  [core] [ssh] [search]                           │
└──────────────────────────────────────────────────┘
```

**Data source:** New API field on `GET /api/system/knowledge-map` or a dedicated lightweight endpoint. The `selectToolsWithMeta()` function already returns `triggersFired`, `mcpToolsCount`, and `toolCap` — these just need to be surfaced.

**Challenge:** Tool selection is per-message, not persistent state. Options:
- **Option A (simple):** Show the tool selection from the *last* message in the active conversation. Store `ToolSelectionMeta` in session state after each chat request.
- **Option B (live preview):** As the user types, debounce-run `selectToolsWithMeta(draft)` on the backend and update the bar. More complex but gives real-time feedback.

**Recommendation:** Start with Option A. It answers "what tools did the model have?" which is the more useful diagnostic question. Option B can be added later.

**UI details:**
- Progress bar: filled portion = loaded tools / tool cap. Color: primary when under cap, amber when at cap.
- Trigger badges: small pills showing which keyword groups fired (e.g., `ssh`, `search`, `web`). Same style as the model preset tags.
- Clicking a trigger badge could scroll to / highlight the corresponding built-in group.

### 2. Built-in Tools Section

Shows the 16 keyword-triggered tool groups from `TOOL_TRIGGERS` in `toolRouter.ts`, plus the always-on core tools and conditional sub-agent tools.

```
┌─ Built-in Tools ──────────────────────────────────┐
│                                                    │
│  ▸ Core (always on)              8 tools           │
│  ▾ Code Search                   4 tools  [active] │
│    ├ search_code                                   │
│    ├ find_files                                    │
│    ├ search_code_structural                        │
│    └ list_symbols                                  │
│  ▸ Web                           4 tools           │
│  ▸ SSH                           7 tools  [active] │
│  ▸ Download                      2 tools           │
│  ▸ YouTube                       1 tool            │
│  ▸ Browser                       1 tool            │
│  ▸ System Info                   1 tool            │
│  ▸ Video                         1 tool            │
│  ▸ Knowledge                     1 tool            │
│  ▸ Diagram                       1 tool            │
│  ▸ Sub-agent                     1 tool  [cond.]   │
│                                                    │
└────────────────────────────────────────────────────┘
```

**Data source:** New API endpoint or extend `knowledge-map`:
```typescript
GET /api/system/tool-groups
// Returns:
{
  alwaysOn: { label: "Core", tools: ["exec_command", "read_file", ...] },
  triggered: [
    { label: "ssh", tools: ["ssh_connect", ...], pattern: "..." },
    { label: "search", tools: ["search_code", ...], pattern: "..." },
    ...
  ],
  conditional: [
    { label: "sub-agent", tools: ["analyze_image"], condition: "!preset.vision" }
  ],
  meta: { label: "Meta (remote only)", tools: ["find_tool", "call_tool"] }
}
```

**Behaviors:**
- Expandable chevron to see individual tools in each group
- `[active]` badge on groups that fired for the last message
- `[cond.]` badge on conditional groups (sub-agent) with tooltip explaining the condition
- `[remote only]` badge on meta-tools group
- Read-only — these groups aren't user-configurable (they're code-defined)
- Individual tool rows show just the tool name (no description needed — they're internal)

### 3. External Sources Section

Merges MCP Servers and CLI Tools into a single flat list with a unified card design and a single `[+]` add button.

```
┌─ External Sources ──────────────────────── [+] ──┐
│                                                    │
│  ▸ airis-gateway   ●  25 tools   [mcp]            │
│                                   ↻  ✕             │
│  ▸ crawl4ai        ●  3 tools    [mcp]            │
│                                   ↻  ✕             │
│  ▸ gitea-api       ●  —          [cli] [ro]       │
│                                   ↻                │
│  ▸ searxng         ●  —          [cli] [rw]       │
│                                   ↻  ✕             │
│                                                    │
└────────────────────────────────────────────────────┘
```

**Card layout (unified):**
```
┌────────────────────────────────────────────────┐
│ ▸ {name}    ● {toolCount} tools   [{type}]     │
│                                    [↻] [✕]     │
│ ── expanded ──                                 │
│   url: http://...                              │
│   transport: sse                               │
│   ├ tool_name_1 — brief desc                   │
│   ├ tool_name_2 — brief desc                   │
│   └ tool_name_3 — brief desc                   │
└────────────────────────────────────────────────┘
```

**Fields per source type:**

| Field | MCP Server | CLI (ocli) | CLI (mcp2cli) |
|-------|-----------|------------|---------------|
| Name | server name | profile name | source name |
| Status dot | connected/disconnected | installed/not | installed/not |
| Tool count | from `tools[]` | — (not enumerable) | — |
| Type badge | `mcp` | `cli` | `cli` |
| Access badge | — | access level | access level |
| Expanded: URL | — | apiBaseUrl | url |
| Expanded: transport | inferred | — | transport |
| Expanded: tools list | yes (name + desc) | no | no |
| Actions: refresh | yes | yes | yes |
| Actions: remove | yes (disconnect) | no (read from config) | yes |

**Unified Add Modal:**

Single modal with a source type selector at the top:

```
┌─ Add Tool Source ─────────────────────────────────┐
│                                                    │
│  Type:  [MCP Server]  [CLI Source]                 │
│                                                    │
│  ── MCP Server form ──                             │
│  Name:      [my-server          ]                  │
│  Transport: [SSE (HTTP)       ▾ ]                  │
│  URL:       [http://...         ]                  │
│  Command:   [only for stdio     ]                  │
│  Args:      [only for stdio     ]                  │
│                                                    │
│  ── CLI Source form ──                              │
│  Name:      [my-api             ]                  │
│  URL:       [http://...         ]                  │
│  Transport: [Auto             ▾ ]                  │
│  Auth:      [Bearer <token>     ]                  │
│                                                    │
│             [Cancel]  [Connect]                    │
└────────────────────────────────────────────────────┘
```

The type toggle swaps which form fields are shown. Both forms share the same modal shell.

### 4. Infrastructure Section

SSH hosts move to a collapsible section at the bottom, visually distinct from tool sources.

```
┌─ Infrastructure ───────────────────────── [+] ──┐
│                                                   │
│  ── Active Connections ──                         │
│  m0nkey@melmbox  192.168.30.50:22  connected      │
│                                          [✕]      │
│                                                   │
│  ── SSH Hosts ──                                  │
│  melmbox  ●  m0nkey@192.168.30.50        :22      │
│  raidbox  ●  root@192.168.20.2           :22      │
│                                                   │
└───────────────────────────────────────────────────┘
```

**Rationale for separation:** SSH hosts are *targets* that the SSH tools connect to, not *sources* of tools. The SSH tool group (`ssh_connect`, `ssh_run`, etc.) appears in Built-in Tools where it belongs. The hosts themselves are infrastructure context — the same way `get_system_info` reports network topology.

**Collapsed by default** to keep focus on tool sources. The section header shows active connection count as a badge if > 0.

### 5. Tab Rename

Rename the tab from **Connections** to **Toolbox**.

```typescript
const OTHER_TABS: TabDef[] = [
  { id: "toolbox", label: "Toolbox", icon: <IconTools size={14} /> },
  { id: "general", label: "General", icon: <IconSettings size={14} /> },
];
```

The icon changes from `IconPlugConnected` to `IconTools` (or `IconPuzzle` / `IconBox`) to reflect the broader scope.

## Implementation Plan

### Phase 1: Restructure + Merge (frontend-only)

**Goal:** Merge MCP + CLI into "External Sources", move SSH to "Infrastructure", rename tab.

| File | Change |
|------|--------|
| `SettingsDrawer.tsx` | Rename tab, restructure connections content into 3 sections |
| `ExternalSourceSettings.tsx` | NEW — merged MCP + CLI list with unified card design |
| `AddSourceModal.tsx` | NEW — unified add modal with type toggle |
| `InfrastructureSettings.tsx` | NEW — SSH hosts + active connections (extracted from EnvironmentSettings) |
| `McpServerSettings.tsx` | DELETE (absorbed into ExternalSourceSettings) |
| `CliToolSettings.tsx` | DELETE (absorbed into ExternalSourceSettings) |
| `EnvironmentSettings.tsx` | DELETE (absorbed into InfrastructureSettings) |

**Estimated effort:** Moderate. Mostly reorganizing existing UI code with a new shared card component.

### Phase 2: Built-in Tools Visibility

**Goal:** Add the Built-in Tools section showing keyword-triggered groups.

| File | Change |
|------|--------|
| `server/src/routes/system.ts` | New `GET /api/system/tool-groups` endpoint |
| `BuiltinToolsSection.tsx` | NEW — expandable group list |
| `SettingsDrawer.tsx` | Add BuiltinToolsSection to toolbox tab |

**Backend endpoint returns:**
```typescript
{
  alwaysOn: { label: string; tools: string[] };
  triggered: Array<{ label: string; tools: string[] }>;
  conditional: Array<{ label: string; tools: string[]; condition: string }>;
  meta: Array<{ label: string; tools: string[] }>;
}
```

This is derived from `ALWAYS_ON_TOOLS`, `TOOL_TRIGGERS`, and `SUB_AGENT_TOOLS` + `META_TOOLS` in the tool router — all static data that doesn't change at runtime.

**Estimated effort:** Small. Static data, simple expandable list UI.

### Phase 3: Tool Budget Bar

**Goal:** Show active tool selection state at the top of the Toolbox tab.

| File | Change |
|------|--------|
| `server/src/services/sessionState.ts` | Store last `ToolSelectionMeta` per conversation |
| `server/src/routes/system.ts` | Expose `lastToolSelection` in knowledge-map or new endpoint |
| `ToolBudgetBar.tsx` | NEW — progress bar + trigger badges |
| `SettingsDrawer.tsx` | Add ToolBudgetBar at top of toolbox content |

**Estimated effort:** Small-medium. Needs a new session state field and a lightweight UI component.

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Tab name | "Toolbox" | Broader than "Connections", reflects the unified scope |
| SSH placement | Separate "Infrastructure" section | SSH hosts are tool targets, not tool sources |
| Built-in tools | Read-only expandable list | These are code-defined, not user-configurable |
| Tool budget | Last-message snapshot (Option A) | Simpler, answers the diagnostic question |
| Add modal | Single modal with type toggle | Reduces modal count from 3 to 1 |
| Card design | Unified across all source types | Consistent visual language, less cognitive load |
| Infrastructure | Collapsed by default | Focus on tool sources, SSH is secondary |

## Component Tree (Final State)

```
SettingsDrawer
├── TabBar
│   ├── Inference (dropdown: Local / Remote)
│   ├── Toolbox                              ← renamed from Connections
│   └── General
│
└── Toolbox content
    ├── ToolBudgetBar                        ← Phase 3
    │   ├── Progress bar (loaded / cap)
    │   └── Trigger badges
    ├── BuiltinToolsSection                  ← Phase 2
    │   ├── Core (always on)
    │   ├── Triggered groups (expandable)
    │   └── Conditional groups
    ├── ExternalSourceSettings               ← Phase 1
    │   ├── Unified source cards (MCP + CLI)
    │   └── AddSourceModal (type toggle)
    └── InfrastructureSettings               ← Phase 1
        ├── Active SSH connections
        └── SSH host list
```

## Open Questions

1. **Should built-in tool groups be toggleable?** Currently all groups are code-defined. Letting users disable specific groups (e.g., "never load video tools") could reduce tool cap pressure, but adds complexity. Probably not worth it for Phase 1.

2. **Should the tool budget bar update live as the user types?** Option B (live preview via debounced `selectToolsWithMeta(draft)`) would be cool but adds a backend round-trip per keystroke. Defer to Phase 4 if desired.

3. **Should MCP tool descriptions be searchable/filterable?** With 25+ tools from airis-gateway, scrolling through an expanded list is tedious. A filter input inside the expanded card could help. Low priority.

4. **Should the Infrastructure section stay in Toolbox or move to General?** It's not really about tools. Could go either way. Current proposal keeps it in Toolbox because SSH tools are in the Built-in section and users expect to manage SSH hosts nearby.

5. **Per-source enable/disable toggle?** Allow temporarily disabling an MCP server or CLI source without disconnecting. Would require backend support for a "paused" state. Defer.

## Non-Goals

- **Tool configuration UI** — Built-in tools have no user-configurable parameters (risk tiers, timeouts, etc. are code-defined). Don't add config fields.
- **Tool usage analytics** — Showing how often each tool is used per conversation is interesting but out of scope.
- **Drag-and-drop reordering** — Tool priority is determined by keyword matching order in code, not user preference.
