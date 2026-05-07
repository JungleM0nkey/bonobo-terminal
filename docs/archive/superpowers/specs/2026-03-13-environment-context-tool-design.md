# Environment Context Tool — Design Spec

**Date:** 2026-03-13
**Status:** Draft
**Author:** Claude + ishevchenko

## Problem

The LLM agent in Bonobo Terminal has no awareness of the hardware, network topology, running services, or OS details of the environment it operates in. The system prompt injects only `OS: linux 6.17.0`, `Shell: bash`, and the working directory. When users ask questions like "can I run this model?", "what GPU do I have?", or "is melmbox reachable?", the agent cannot answer without the user manually providing that context.

Meanwhile, `resourceCollector.ts` already gathers live CPU/RAM/GPU/disk/network metrics from the local machine and remote hosts — but this data only feeds the frontend status bar, never the LLM.

## Solution

A single on-demand tool (`get_system_info`) with a `scope` parameter that returns human-readable text covering four domains: hardware, network topology, running services, and OS/software. Zero system prompt overhead — tokens are only spent when the agent calls the tool.

## Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Injection strategy | On-demand tool | Zero prompt overhead; agent calls it only when needed |
| Tool granularity | Single tool with `scope` param | Keeps tool cap impact at 1 (cap is 16); agent picks what it needs |
| Network topology | Static registry + live health overlay | Topology rarely changes; registry is easy to edit; live probes confirm reachability |
| Output format | Human-readable text (Markdown) | 9B model reasons better over clean text than nested JSON; numbers are still present |
| Architecture | Thin tool wrapper | Minimal new code; reuses existing `resourceCollector.ts` and `sshManager` |

## Architecture

### New Files

#### `server/src/config/networkRegistry.ts`

Static typed array describing known network hosts and their expected services.

```typescript
export interface NetworkService {
  name: string;
  port: number;
  protocol?: string;  // "http" | "ssh" | "mcp-streamable-http", defaults to "http"
  healthPath?: string; // e.g. "/health", "/" — used for HTTP probe
}

export interface NetworkHost {
  id: string;        // "local" | "melmbox" | "raidbox"
  label: string;     // "Local Workstation"
  hostname: string;  // "192.168.30.50" or "localhost"
  role: string;      // "workstation" | "inference-server" | "network-appliance"
  os?: string;       // "Ubuntu 25.10"
  hardware?: string; // "Ryzen 7 5700X, 32GB RAM, RTX 4070 Ti SUPER"
  services: NetworkService[];
}

export const NETWORK_HOSTS: NetworkHost[] = [
  {
    id: "local",
    label: "Local Workstation",
    hostname: "localhost",
    role: "workstation",
    os: "Ubuntu 25.10",
    hardware: "16 threads, 92GB RAM, RTX 5070 Ti 16GB",
    services: [],  // local services checked programmatically
  },
  {
    id: "melmbox",
    label: "Melmbox",
    hostname: "192.168.30.50",
    role: "inference-server",
    os: "NixOS 25.05",
    hardware: "AMD Ryzen 7 5700X, 32GB RAM, RTX 4070 Ti SUPER 16GB",
    services: [
      { name: "Ollama", port: 11434, healthPath: "/api/tags" },
      { name: "MindBase", port: 18003, healthPath: "/health" },
      { name: "Meilisearch", port: 7700, healthPath: "/health" },
      { name: "Crawl4AI", port: 11235, healthPath: "/health" },
    ],
  },
  {
    id: "raidbox",
    label: "Raidbox",
    hostname: "192.168.20.2",
    role: "network-appliance",
    services: [
      { name: "SearXNG MCP", port: 3000, protocol: "mcp-streamable-http", healthPath: "/mcp" },
    ],
  },
];
```

#### `server/src/tools/systemInfo.ts`

Tool implementation with four scope handlers and a text formatter.

**Scope handlers:**

- **`hardware`** — Calls `collectLocal()` from `resourceCollector.ts`. Augments with CPU model name (`grep "model name" /proc/cpuinfo | head -1`) and AVX-512 flag (`grep -q avx512 /proc/cpuinfo`), both via `Bun.spawn`. Formats as readable text.
- **`network`** — Reads `NETWORK_HOSTS` registry. Probes each remote host for reachability (HTTP health check with 3s timeout or SSH connection check). Reports status per host and service.
- **`services`** — Checks live status of llama-server (`llamaManager.status`), active model preset, Ollama, MindBase, Meilisearch, SearXNG, and connected MCP servers (`mcpClient.getConnectedServers()`).
- **`os`** — Local distro via parsing `/etc/os-release` for `PRETTY_NAME` (e.g., "Ubuntu 25.10" — `getLocalDistro()` only returns a `DistroId` like `"ubuntu"`, not the full display name). Kernel via `os.release()`, shell, Bun version (`Bun.version`), Python/Node versions via `which` + `--version`.

**`all`** concatenates all four sections.

### Modified Files

#### `server/src/config/toolDefinitions.ts`

Add a new exported constant and tool definition:

```typescript
// In toolDefinitions.ts
export const SYSTEM_INFO_TOOLS: ToolDefinition[] = [
  {
    name: "get_system_info",
    description: "Get hardware specs, network topology, running services, and OS details for the local machine and known network hosts.",
    parameters: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["all", "hardware", "network", "services", "os"],
          description: "What category of system information to return. Defaults to 'all'."
        }
      }
    },
    riskTier: "read",
  },
];
```

Note: `scope` is intentionally optional — defaults to `"all"` in the implementation.

#### `server/src/tools/index.ts`

Register `get_system_info` handler:

```typescript
import "./systemInfo.js";
```

#### `server/src/services/toolRouter.ts`

Import and add to `TOOL_TRIGGERS`:

```typescript
import { SYSTEM_INFO_TOOLS } from "../config/toolDefinitions.js";

// In TOOL_TRIGGERS array:
{
  label: "system-info",
  pattern: /\b(hardware|gpu|vram|cpu cores|ram usage|memory capacity|system info|specs|topology|disk space|what machine|what server|nvidia|radeon|fit in (?:vram|memory)|model.*(?:run|fit)|system resources)\b/i,
  tools: SYSTEM_INFO_TOOLS,
}
```

**Keyword overlap mitigation:** Patterns are specific (`cpu cores` not `cpu`, `ram usage`/`memory capacity` not bare `memory`, no bare `server`/`network`/`services`) to avoid false matches with SSH tools, memory tools, or generic queries. The tool router's `addedNames` Set prevents duplicate tool loading regardless.

**Intent-based patterns:** Added `fit in (vram|memory)` and `model.*(run|fit)` to catch indirect hardware questions like "can this model fit in memory?" or "will this model run on my GPU?" where the user doesn't explicitly mention hardware keywords.

#### `server/src/services/systemPrompt.ts`

Add tool usage examples to the `TOOL_GUIDELINES` section so the 9B model reliably connects environment questions to calling this tool:

```
User: "What GPU do I have?" → get_system_info(scope="hardware")
User: "Can I run a 70B model?" → get_system_info(scope="hardware")
User: "Is melmbox reachable?" → get_system_info(scope="network")
User: "What services are running?" → get_system_info(scope="services")
User: "What's my system setup?" → get_system_info(scope="all")
```

### Unchanged Files

- `resourceCollector.ts` — reused as-is via `collectLocal()`
- `chatOrchestrator.ts` — tool execution already handled generically

## Output Examples

Output uses `**bold**` labels instead of `##` headers so the model incorporates the info naturally into its response rather than copy-pasting a formatted block.

### `scope: "hardware"`

```
**Local Hardware**
CPU: AMD (16 threads, AVX-512) — load 12%, 52°C
RAM: 42.1 / 92.0 GB (46%)
GPU: NVIDIA RTX 5070 Ti — 3.2 / 16.0 GB VRAM (20%, 54°C)
Disk: 234 / 500 GB (47%) on /
```

### `scope: "network"`

```
**Network Topology**
Local Workstation (this machine)
  OS: Ubuntu 25.10, 16 threads, 92GB RAM, RTX 5070 Ti 16GB

Melmbox (192.168.30.50) — REACHABLE
  Role: inference-server, OS: NixOS 25.05
  Hardware: AMD Ryzen 7 5700X, 32GB RAM, RTX 4070 Ti SUPER 16GB
  Services: Ollama (:11434), MindBase (:18003), Meilisearch (:7700), Crawl4AI (:11235)

Raidbox (192.168.20.2) — REACHABLE
  Role: network-appliance
  Services: SearXNG MCP (:3000)
```

### `scope: "services"`

```
**Running Services**
llama-server: running (qwen3.5-9b-q8, native tools enabled)
Ollama (melmbox:11434): UP
MindBase (melmbox:18003): UP
Meilisearch (melmbox:7700): UP
Crawl4AI (melmbox:11235): UP
SearXNG MCP (raidbox:3000): UP
MCP servers connected: airis-gateway, crawl4ai, searxng
```

### `scope: "os"`

```
**OS & Software**
Distro: Ubuntu 25.10
Kernel: 6.17.0-14-generic
Shell: bash
Bun: 1.2.5
Python: 3.12.8
Docker: active
```

## Health Probe Strategy

| Target | Method | Timeout |
|--------|--------|---------|
| Remote HTTP services | `fetch(url, { signal: AbortSignal.timeout(3000) })` — check for 200 | 3s |
| MCP StreamableHTTP | Same HTTP fetch to `healthPath` — these endpoints return 405 on GET but confirm reachability | 3s |
| SSH hosts | Check `sshManager.listConnections()` for existing connection; do not initiate new connections | Instant |
| Local llama-server | `llamaManager.status` (in-memory) | Instant |
| Local MCP servers | `mcpClient.getConnectedServers()` (in-memory) | Instant |

All probes run via `Promise.allSettled()` (consistent with `resourceCollector.ts`). Services that fail the probe are reported as "DOWN" or "UNREACHABLE" rather than throwing errors.

## Result Caching

Lightweight in-memory TTL cache (30s) on probe results to prevent redundant SSH/HTTP calls during multi-round tool loops. If the model calls `get_system_info(scope="all")` and then `get_system_info(scope="hardware")` within the same conversation turn, the second call reuses cached data.

```typescript
let cachedResults: Map<string, { data: string; ts: number }> = new Map();
const CACHE_TTL_MS = 30_000;

function getCached(scope: string): string | null {
  const entry = cachedResults.get(scope);
  if (!entry || Date.now() - entry.ts > CACHE_TTL_MS) return null;
  return entry.data;
}
```

The `all` scope populates individual scope caches as well, so a subsequent scoped call is a cache hit. Static data (registry, OS info) could use a longer TTL but 30s keeps the implementation simple and covers the multi-round case.

## Token Budget Impact

| Component | Tokens |
|-----------|--------|
| Tool definition (when keyword-matched) | ~80 |
| `all` scope result | ~300-400 |
| Single scope result | ~80-120 |
| System prompt impact | 0 (on-demand only) |

## Risk Assessment

- **Low risk**: No changes to the critical chat path. Tool is additive — if it fails, the agent simply doesn't get the info.
- **Health probes**: 3s timeout prevents stalling. Failures are caught and reported as text, never thrown.
- **SSH reuse**: Does not initiate new SSH connections. Only checks existing connections from `sshManager`.
- **Registry maintenance**: Adding a new host requires editing one array in `networkRegistry.ts`. No database, no config files to sync.

## Testing Strategy

- Unit test `networkRegistry.ts` exports (type safety, all hosts have required fields)
- Unit test formatters in `systemInfo.ts` with mocked metric data (inject mock `HostMetrics` objects rather than calling real collectors)
- Unit test `services` scope with mocked `llamaManager` and `mcpClient` singletons (mock at module level via `bun:test` mock)
- Integration test via `GET /api/chat` with a message like "what GPU do I have?" to verify the tool router loads `get_system_info`
