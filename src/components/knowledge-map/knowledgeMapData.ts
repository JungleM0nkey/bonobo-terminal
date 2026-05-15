import type { Node, Edge } from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import type { KMapConnection } from "@bonobo/ui";
import type {
  KnowledgeMapResponse,
  KnowledgeMapToolGroup,
  EmbeddingStats,
  QdrantStats,
} from "@bonobo/shared-schemas";

// Re-export for consumers that already import from this module.
export type { KnowledgeMapResponse, QdrantStats };
export type EmbeddingStatsData = EmbeddingStats;

export type NodeCategory = "llm" | "system" | "context" | "tools" | "mcp";

export interface KMapNodeData {
  label: string;
  status: "online" | "offline" | "idle";
  icon: string;
  category: NodeCategory;
  detail?: string;
  /** Optional icon key rendered before `detail`. Currently only `"cloud"`
   *  is recognised — used on the LLM root for remote providers. */
  detailIcon?: "cloud";
  description?: string;
  items?: string[];
  dimmed?: boolean;
  selected?: boolean;
  /** When `"cloud"`, KMapNode renders a cloud glyph badge instead of a
   *  text badge; other string values render as literal text. */
  badge?: string;
  /** Optional HF author handle — when set, KMapNode renders a real avatar
   *  via <ModelAvatar> instead of the generic poly icon. Used for the LLM
   *  root node so the active model's branding is visible at a glance. */
  avatarAuthor?: string | null;
  [key: string]: unknown;
}

/**
 * Hierarchical layout via dagre. Root (LLM) on the left, branches grow
 * rightward (rankdir=LR). LR keeps the overall canvas tall-and-narrow
 * rather than ultra-wide, since each rank stacks siblings vertically
 * instead of fanning them across the screen.
 */
function dagreLayout(
  nodes: Node<KMapNodeData>[],
  edges: Edge[],
  rootId: string,
) {
  const NODE_W = 168;
  const NODE_W_ROOT = 220;
  const NODE_H = 44;
  const NODE_H_ROOT = 56;

  const g = new dagre.graphlib.Graph({ multigraph: false, compound: false });
  g.setGraph({
    rankdir: "LR",          // root on left, children stacked vertically per rank
    align: "UL",
    nodesep: 16,            // vertical gap between siblings within a rank
    ranksep: 96,             // horizontal gap between ranks
    edgesep: 12,
    marginx: 24,
    marginy: 24,
    ranker: "tight-tree",
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of nodes) {
    const isRoot = n.id === rootId;
    g.setNode(n.id, {
      width: isRoot ? NODE_W_ROOT : NODE_W,
      height: isRoot ? NODE_H_ROOT : NODE_H,
    });
  }
  for (const e of edges) {
    g.setEdge(e.source, e.target);
  }

  dagre.layout(g);

  for (const n of nodes) {
    const layout = g.node(n.id);
    if (!layout) continue;
    // dagre returns the centre point; React Flow positions are top-left.
    n.position = {
      x: layout.x - layout.width / 2,
      y: layout.y - layout.height / 2,
    };
  }
}

interface NodeOpts {
  icon: string;
  category: NodeCategory;
  detail?: string;
  description?: string;
  items?: string[];
  badge?: string;
}

/**
 * Per-tool-group presentation metadata. `id` matches the `id` field emitted
 * by the backend's buildToolGroups(). Additions on the backend need a
 * matching entry here or they fall back to DEFAULT_TOOL_GROUP_DECORATION.
 */
const TOOL_GROUP_DECORATION: Record<string, { icon: string; description: string; label?: string }> = {
  core: {
    icon: "terminal",
    description: "Always-available tools for execution, file I/O, and web access",
    label: "Core Tools",
  },
  search: {
    icon: "search",
    description: "Code analysis tools injected when messages mention code, files, or search patterns",
    label: "Code Search",
  },
  web: {
    icon: "world",
    description: "Extended web capabilities injected when messages mention URLs, research, or browsing",
    label: "Web Tools",
  },
  research: {
    icon: "world",
    description: "Autonomous research agent + web tools injected on research/investigate triggers",
    label: "Research",
  },
  "internet-search": {
    icon: "search",
    description: "SearXNG-backed internet search injected when the message asks to search online",
    label: "Internet Search",
  },
  discover: {
    icon: "plug",
    description: "Tool-discovery and MCP server tools injected on find-a-tool intent",
    label: "Discover",
  },
  browser: {
    icon: "browser",
    description: "Browser automation via agent-browser CLI for web interaction",
    label: "Browser",
  },
  knowledge: {
    icon: "search",
    description: "Search uploaded documents in the local knowledge base",
    label: "Knowledge",
  },
  "tool-results": {
    icon: "history",
    description: "Recall prior tool results by semantic or literal search",
    label: "Tool Results",
  },
  mcp: {
    icon: "plug",
    description: "MCP server management — discover and connect external tool providers",
    label: "MCP",
  },
  ssh: {
    icon: "server-2",
    description: "Remote server management tools injected when SSH context is detected",
    label: "SSH Tools",
  },
  meta: {
    icon: "tool",
    description: "Meta-tools for dynamic tool discovery (remote presets only)",
    label: "Meta",
  },
  "sub-agent": {
    icon: "robot",
    description: "Sub-agent delegation tools — injected when the active preset lacks vision",
    label: "Sub-agent",
  },
  discoverable: {
    icon: "eye",
    description: "Tools reachable via find_tool/call_tool, not injected into <tools>",
    label: "Discoverable",
  },
};

const DEFAULT_TOOL_GROUP_DECORATION = {
  icon: "tool",
  description: "Tool group",
} as const;

function labelFor(group: KnowledgeMapToolGroup): string {
  return TOOL_GROUP_DECORATION[group.id]?.label ?? group.label;
}

export function buildGraph(data: KnowledgeMapResponse): {
  nodes: Node<KMapNodeData>[];
  edges: Edge[];
} {
  const nodes: Node<KMapNodeData>[] = [];
  const edges: Edge[] = [];

  const add = (
    id: string,
    label: string,
    status: "online" | "offline" | "idle",
    opts: NodeOpts,
  ) => {
    nodes.push({
      id,
      type: "kmap",
      data: {
        label,
        status,
        icon: opts.icon,
        category: opts.category,
        detail: opts.detail,
        description: opts.description,
        items: opts.items,
        badge: opts.badge,
      },
      position: { x: 0, y: 0 },
    });
  };

  const statusOf = (id: string): KMapNodeData["status"] | undefined =>
    nodes.find((n) => n.id === id)?.data.status;

  const edge = (source: string, target: string) => {
    const isOnline =
      statusOf(source) === "online" || statusOf(target) === "online";
    edges.push({
      id: `${source}-${target}`,
      source,
      target,
      type: "smoothstep",
      animated: isOnline,
      style: isOnline
        ? { stroke: "rgba(20,184,166,0.45)", strokeWidth: 1 }
        : { stroke: "rgba(100,116,139,0.35)", strokeWidth: 1 },
    });
  };

  // ---- Root ----
  const llmOnline = data.llm.status === "running";
  const isRemote = data.llm.remote;
  const modelLabel = data.llm.presetLabel ?? data.llm.preset ?? "LLM";
  const ctxStr = data.llm.contextSize
    ? `${Math.round(data.llm.contextSize / 1024)}k context`
    : "";
  const modelDesc = isRemote
    ? `Remote model via Synthetic API${ctxStr ? ` — ${ctxStr}` : ""}`
    : `Local LLM on ik_llama.cpp${ctxStr ? ` — ${ctxStr}` : ""}`;

  // Remote models surface the actual provider id ("synthetic", "deepinfra",
  // "anthropic", ...) under the model name; fall back to "remote" when the
  // payload predates the provider field. The badge becomes a cloud glyph
  // (rendered by KMapNode when `badge === "cloud"`) instead of the literal
  // word "REMOTE" so it reads as a status icon rather than a tag.
  const providerLabel = isRemote ? (data.llm.provider ?? "remote") : undefined;
  add("model", modelLabel, llmOnline ? "online" : (isRemote ? "idle" : "offline"), {
    icon: isRemote ? "world" : "brain",
    category: "llm",
    // Local LLM: status word alone says it (Online/Offline). Skip the
    // detail to avoid "Offline | stopped" duplication. Remote surfaces
    // the provider so the user can see which API serves requests.
    detail: providerLabel,
    detailIcon: isRemote ? "cloud" : undefined,
    description: modelDesc,
    badge: isRemote ? "cloud" : undefined,
    items: [
      ctxStr || null,
      data.llm.nativeToolCalling ? "Native tool calling" : "XML tool injection",
      isRemote ? "Remote provider" : "Local GPU inference",
    ].filter((x): x is string => typeof x === "string"),
  });

  // ---- Ring 1 ----
  add("system", "System Prompt", "idle", {
    icon: "file-description",
    category: "system",
    description: "Dynamic prompt builder with conditional sections injected based on context",
    items: ["Formatting rules", "Session state", "Memory context", "Repomap (code)", "CLI tools", "SSH context", "Terminal context"],
  });
  add("context", "Context Manager", "idle", {
    icon: "stack-2",
    category: "context",
    description: "3-layer adaptive context compaction with embedding-based relevance scoring",
    items: ["Layer 1: Tool result aging", "Layer 2: Rolling conversation compaction", "Layer 3: Smart trim (last resort)", "Knowledge base (Qdrant + SQLite)"],
  });
  add("tools", "Tool System", "idle", {
    icon: "tool",
    category: "tools",
    description: `${data.tools.count} tools with risk-tier approval system (read, write, execute, destructive)`,
    detail: `${data.tools.count} tools`,
    items: data.tools.groups.map((g) => `${g.label} (${g.tools.length})`),
  });
  edge("model", "system");
  edge("model", "context");
  edge("model", "tools");

  // ---- Ring 2: System Prompt children ----
  add("rules", "Formatting Rules", "idle", {
    icon: "list-check",
    category: "system",
    description: "Markdown formatting, code blocks, and structured output rules injected into every prompt",
  });
  add("session", "Session State", "idle", {
    icon: "history",
    category: "system",
    description: "Per-conversation state tracking: working directory, detected sessions, task context",
    items: ["Current working directory", "Shell and OS info", "Model and preset"],
  });
  add("memctx", "Memory Context", "idle", {
    icon: "device-sd-card",
    category: "system",
    description: "Relevant memories from previous conversations injected automatically into the prompt",
  });
  add("repomap", "Repomap", "idle", {
    icon: "binary-tree-2",
    category: "system",
    detail: "ctags",
    description: "Code structure map via ctags, injected when messages relate to code exploration",
  });
  add("clitools", "CLI Tools", "idle", {
    icon: "terminal",
    category: "system",
    description: "Active ocli profiles and MCP2CLI endpoints injected as available service context",
  });
  add("ssh", "SSH Context", "idle", {
    icon: "terminal-2",
    category: "system",
    detail: "When detected",
    description: "Auto-detects SSH sessions in terminal scrollback and adds remote host context to the system prompt",
  });
  add("termctx", "Terminal Context", "idle", {
    icon: "terminal",
    category: "system",
    description: "Recent terminal scrollback activity injected so the model can reference what the user sees",
  });
  add("skills", "Skills", "idle", {
    icon: "tool",
    category: "system",
    detail: "SKILL.md bundles",
    description: "User-imported SKILL.md bundles surfaced to the model with a description + matching triggers",
    items: ["Per-skill toggle", "Skill script gate (auto-escalates risk)", "Broken/pendingReview skills are hard-rejected"],
  });
  add("planmode", "Plan Mode", "idle", {
    icon: "list-check",
    category: "system",
    detail: "per-conversation",
    description: "When the Plan Mode chip is on, a Plan-First Workflow block is appended to the system prompt",
  });
  add("taskpatterns", "Task Patterns", "idle", {
    icon: "list-check",
    category: "system",
    detail: "trigger-matched",
    description: "Step-by-step guides injected on trigger keyword match (600-token cap, priority-ordered)",
    items: ["video-generation", "ssh-operations", "browser-interaction", "web-research", "download-workflows", "sandbox-code"],
  });
  edge("system", "rules");
  edge("system", "session");
  edge("system", "memctx");
  edge("system", "repomap");
  edge("system", "clitools");
  edge("system", "ssh");
  edge("system", "termctx");
  edge("system", "skills");
  edge("system", "planmode");
  edge("system", "taskpatterns");

  // ---- Ring 2: Context Manager children ----
  const embOnline = data.melmbox.embedding;
  const sumOnline = data.melmbox.summarizer;
  add("ager", "Tool Result Ager", "idle", {
    icon: "history",
    category: "context",
    description: "Layer 1 — compresses stale tool results the model has already responded to (~1714 to ~250 tokens)",
  });
  add("compactor", "Compactor", sumOnline ? "online" : "offline", {
    icon: "file-analytics",
    category: "context",
    detail: data.melmbox.summarizerModel ?? "summarizer",
    description: "Layer 2 — rolling conversation summary when history exceeds 60% of soft context budget",
    items: ["Absorbs previous summaries", "Preserves key decisions", "Summarizer fallback chain"],
  });
  // Build dynamic embeddings items from live stats
  const es = data.melmbox.embeddingStats;
  const embItems: string[] = [];
  if (es) {
    embItems.push(`Model: ${es.model}`);
    if (es.family) embItems.push(`Family: ${es.family}`);
    if (es.quantization) embItems.push(`Quantization: ${es.quantization}`);
    if (es.parameterSize) embItems.push(`Parameters: ${es.parameterSize}`);
    embItems.push(`Dimensions: ${es.dimensions}`);
    embItems.push(`Host: ${es.host.replace(/^https?:\/\//, "")}`);
    embItems.push(`Cache: ${es.cache.size}/${es.cache.maxSize} entries`);
    const hitPct = (es.cache.hitRate * 100).toFixed(1);
    embItems.push(`Hit rate: ${hitPct}% (${es.cache.hits} hits, ${es.cache.misses} misses)`);
  } else {
    embItems.push("LRU cache (500 entries)", "~50ms latency", "Batch embedding support");
  }
  add("embed", "Embeddings", embOnline ? "online" : "offline", {
    icon: "vector-bezier-2",
    category: "context",
    detail: data.melmbox.embeddingModel ?? "embeddings",
    description: es
      ? `${es.dimensions}-dim semantic vectors via Ollama for cosine similarity scoring`
      : "1024-dim semantic vectors via Ollama on melmbox for cosine similarity scoring",
    items: embItems,
  });

  // Build dynamic Qdrant items from live stats
  const qs = data.melmbox.qdrantStats;
  const kbItems: string[] = [];
  const kbStatus: "online" | "offline" | "idle" = qs ? "online" : embOnline ? "idle" : "offline";
  if (qs) {
    kbItems.push(`Collection: ${qs.collectionName}`);
    kbItems.push(`Host: ${qs.host.replace(/^https?:\/\//, "")}`);
    kbItems.push(`Points: ${qs.pointCount.toLocaleString()}`);
    kbItems.push(`Segments: ${qs.segmentCount}`);
    kbItems.push(`Vectors: ${qs.vectorSize}-dim ${qs.distance}`);
    const diskMB = (qs.diskUsageBytes / (1024 * 1024)).toFixed(2);
    kbItems.push(`Disk usage: ${diskMB} MB`);
  } else {
    kbItems.push("Chunked document storage", "Content hash tracking", "Semantic search");
  }
  add("knowledgebase", "Knowledge Base", kbStatus, {
    icon: "file-description",
    category: "context",
    detail: qs ? `${qs.pointCount.toLocaleString()} points` : "Qdrant + SQLite",
    description: qs
      ? `Qdrant vector database with ${qs.pointCount.toLocaleString()} points across ${qs.segmentCount} segment${qs.segmentCount !== 1 ? "s" : ""}`
      : "Document ingestion with semantic chunking, SHA-256 dedup, and vector search via Qdrant",
    items: kbItems,
  });
  edge("context", "ager");
  edge("context", "compactor");
  edge("context", "embed");
  edge("context", "knowledgebase");

  add("localsum", "Local Summarizer", "idle", {
    icon: "file-analytics",
    category: "context",
    detail: "Granite 350M",
    description: "Local Ollama (port 11434) summarizer used by tool result aging, query expansion, and the local-only fallback path",
    items: ["Granite 4.0 350M", "<1GB RAM, CPU-only", "~100ms latency", "Auto-started on boot"],
  });
  edge("context", "localsum");

  // ---- Ring 2: Tool System children (data-driven from data.tools.groups) ----
  // The Meta group hosts the always-on dispatch tools (find_tool, call_tool,
  // exec_tool_chain) that reach every other tool. So we route the Tool
  // System branch through Meta first, then fan out from Meta to the other
  // groups. If the backend doesn't surface a meta group, fall back to the
  // flat layout so the map still renders.
  const metaGroup = data.tools.groups.find(
    (g) => g.id === "meta" && g.tools.length > 0,
  );
  const otherGroups = data.tools.groups.filter(
    (g) => g.tools.length > 0 && g.id !== "meta",
  );

  if (metaGroup) {
    const decoration =
      TOOL_GROUP_DECORATION[metaGroup.id] ?? DEFAULT_TOOL_GROUP_DECORATION;
    const metaNodeId = `toolgroup-${metaGroup.id}`;
    const metaDetail = metaGroup.alwaysOn
      ? `${metaGroup.tools.length} tool${metaGroup.tools.length !== 1 ? "s" : ""}`
      : metaGroup.condition ?? "Keyword-triggered";
    add(metaNodeId, labelFor(metaGroup), metaGroup.alwaysOn ? "online" : "idle", {
      icon: decoration.icon,
      category: "tools",
      detail: metaDetail,
      description: decoration.description,
      items: metaGroup.tools,
    });
    edge("tools", metaNodeId);
  }

  // Parent for the remaining groups: meta when available, else the root.
  const toolBranchRoot = metaGroup ? `toolgroup-${metaGroup.id}` : "tools";
  for (const group of otherGroups) {
    const decoration = TOOL_GROUP_DECORATION[group.id] ?? DEFAULT_TOOL_GROUP_DECORATION;
    const nodeId = `toolgroup-${group.id}`;
    const detail = group.alwaysOn
      ? `${group.tools.length} tool${group.tools.length !== 1 ? "s" : ""}`
      : group.condition ?? "Keyword-triggered";
    add(nodeId, labelFor(group), group.alwaysOn ? "online" : "idle", {
      icon: decoration.icon,
      category: "tools",
      detail,
      description: decoration.description,
      items: group.tools,
    });
    edge(toolBranchRoot, nodeId);
  }

  // Sandbox layer used by run_code / exec_command / exec_script.
  add("sandbox", "Sandbox", "idle", {
    icon: "shield",
    category: "tools",
    detail: "SmolVM / bwrap",
    description: "run_code dispatcher: SmolVM libkrun microVM with bwrap fallback. exec_command/exec_script run under bwrap exec_profile (cap-drop ALL, network on, cgroup limits)",
    items: ["SmolVM libkrun microVM", "bwrap exec_profile fallback", "MemoryHigh=1GiB, CPUQuota=200%", "Pre-flight banned-globals scan (chains)"],
  });
  edge("tools", "sandbox");

  // ---- Ring 1: Sub-agents (delegation when active model lacks capability) ----
  add("subagents", "Sub-agents", "idle", {
    icon: "robot",
    category: "tools",
    detail: "delegation",
    description: "Specialist agents invoked when the active model lacks a capability (vision, deep research)",
  });
  add("vision-agent", "Vision Agent", "idle", {
    icon: "eye",
    category: "tools",
    detail: "gemma3:4b → remote",
    description: "analyze_image: melmbox Ollama gemma3:4b (60s) → remote vision (30s). Injected only when the active preset is non-vision",
  });
  add("research-agent", "Research Agent", "idle", {
    icon: "search",
    category: "tools",
    detail: "qwen3:1.7b → 8b",
    description: "delegate_research: up to 6 rounds of internet_search + web_scrape. Local qwen3:1.7b → melmbox qwen3:8b-q4_K_M",
  });
  edge("model", "subagents");
  edge("subagents", "vision-agent");
  edge("subagents", "research-agent");

  // ---- Ring 2: MCP servers ----
  for (const server of data.mcp) {
    const sid = `mcp-${server.name}`;
    const toolCount = server.tools.length;
    add(sid, server.name, "online", {
      icon: "plug",
      category: "mcp",
      detail: `${toolCount} tool${toolCount !== 1 ? "s" : ""}`,
      description: `MCP server providing ${toolCount} external tool${toolCount !== 1 ? "s" : ""} via the Model Context Protocol`,
      items: server.tools.length > 0 ? server.tools : undefined,
    });
    edge("tools", sid);
  }

  dagreLayout(nodes, edges, "model");

  return { nodes, edges };
}

/**
 * Return the set of node IDs directly connected to `nodeId`
 * (both as source and target neighbours).
 */
export function getConnectedNodeIds(
  edges: Edge[],
  nodeId: string,
): Set<string> {
  const connected = new Set<string>();
  for (const e of edges) {
    if (e.source === nodeId) connected.add(e.target);
    if (e.target === nodeId) connected.add(e.source);
  }
  return connected;
}

/**
 * Build a list of `KMapConnection` records for the new <KMapDetailSheet>
 * connections rail. Out-edges (this node → neighbour) come first, then
 * in-edges (neighbour → this node); each preserves the order it appears
 * in `edges`. Unknown neighbour ids are skipped silently so the rail
 * never renders broken references.
 */
export function getConnectionsForNode(
  nodeId: string,
  edges: Edge[],
  nodes: Node<KMapNodeData>[],
): KMapConnection[] {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const out: KMapConnection[] = [];
  const incoming: KMapConnection[] = [];
  for (const e of edges) {
    if (e.source === nodeId) {
      const neighbour = byId.get(e.target);
      if (!neighbour) continue;
      out.push({
        id: neighbour.id,
        label: neighbour.data.label,
        icon: neighbour.data.icon,
        category: neighbour.data.category,
        status: neighbour.data.status,
        direction: "out",
      });
    } else if (e.target === nodeId) {
      const neighbour = byId.get(e.source);
      if (!neighbour) continue;
      incoming.push({
        id: neighbour.id,
        label: neighbour.data.label,
        icon: neighbour.data.icon,
        category: neighbour.data.category,
        status: neighbour.data.status,
        direction: "in",
      });
    }
  }
  // Outgoing first (most natural reading order: "this thing drives →
  // these children"), then incoming. Within each group the original
  // edge order is preserved so the rail mirrors the visual layout.
  return [...out, ...incoming];
}
