import type { Node, Edge } from "@xyflow/react";

export interface KnowledgeMapResponse {
  llm: {
    status: string;
    preset: string | null;
    presetLabel: string | null;
    remote: boolean;
    contextSize: number | null;
    nativeToolCalling: boolean;
  };
  melmbox: {
    embedding: boolean;
    summarizer: boolean;
    embeddingModel: string;
    summarizerModel: string;
  };
  mcp: Array<{ name: string; tools: string[] }>;
  tools: {
    registered: string[];
    count: number;
  };
}

export type NodeCategory = "llm" | "system" | "context" | "tools" | "mcp";

export interface KMapNodeData {
  label: string;
  status: "online" | "offline" | "idle";
  icon: string;
  category: NodeCategory;
  detail?: string;
  description?: string;
  items?: string[];
  dimmed?: boolean;
  selected?: boolean;
  badge?: string;
  [key: string]: unknown;
}

/**
 * Radial layout with angular clustering: children are placed in an arc
 * centered on their parent's angle so edges stay short and local,
 * avoiding cross-graph overlaps.
 */
function radialLayout(
  nodes: Node<KMapNodeData>[],
  edges: Edge[],
  rootId: string,
) {
  const RING_GAP = 220;
  const MIN_ARC = 0.4;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  const childrenOf = new Map<string, string[]>();
  for (const e of edges) {
    const list = childrenOf.get(e.source) ?? [];
    list.push(e.target);
    childrenOf.set(e.source, list);
  }

  const root = nodeMap.get(rootId);
  if (root) root.position = { x: 0, y: 0 };

  const leafCount = new Map<string, number>();
  function countLeaves(id: string): number {
    const kids = childrenOf.get(id);
    if (!kids || kids.length === 0) {
      leafCount.set(id, 1);
      return 1;
    }
    let total = 0;
    for (const kid of kids) total += countLeaves(kid);
    leafCount.set(id, total);
    return total;
  }
  countLeaves(rootId);

  function placeChildren(parentId: string, depth: number, startAngle: number, endAngle: number) {
    const kids = childrenOf.get(parentId);
    if (!kids || kids.length === 0) return;

    const radius = depth * RING_GAP;
    const totalLeaves = kids.reduce((s, k) => s + (leafCount.get(k) ?? 1), 0);
    const arcSpan = endAngle - startAngle;

    const neededArc = kids.length * MIN_ARC;
    const effectiveSpan = Math.max(arcSpan, neededArc);
    const centerAngle = (startAngle + endAngle) / 2;
    const effStart = centerAngle - effectiveSpan / 2;

    let cursor = effStart;
    for (const kid of kids) {
      const weight = (leafCount.get(kid) ?? 1) / totalLeaves;
      const kidArc = Math.max(weight * effectiveSpan, MIN_ARC);
      const kidAngle = cursor + kidArc / 2;

      const node = nodeMap.get(kid);
      if (node) {
        node.position = {
          x: Math.cos(kidAngle) * radius,
          y: Math.sin(kidAngle) * radius,
        };
      }

      placeChildren(kid, depth + 1, cursor, cursor + kidArc);
      cursor += kidArc;
    }
  }

  const fullCircle = 2 * Math.PI;
  const offsetAngle = -Math.PI / 2;
  placeChildren(rootId, 1, offsetAngle, offsetAngle + fullCircle);
}

interface NodeOpts {
  icon: string;
  category: NodeCategory;
  detail?: string;
  description?: string;
  items?: string[];
  badge?: string;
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

  add("model", modelLabel, llmOnline ? "online" : (isRemote ? "idle" : "offline"), {
    icon: isRemote ? "world" : "brain",
    category: "llm",
    detail: isRemote ? "remote" : data.llm.status,
    description: modelDesc,
    badge: isRemote ? "REMOTE" : undefined,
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
    items: ["Formatting rules", "Session state", "Repomap (code)", "SSH context (when detected)"],
  });
  add("context", "Context Manager", "idle", {
    icon: "stack-2",
    category: "context",
    description: "Token budget management with smart relevance-based trimming using embeddings",
    items: ["Token estimation", "Relevance scoring", "Summarization of dropped context", "Graceful fallback to basic trimming"],
  });
  add("tools", "Tool System", "idle", {
    icon: "tool",
    category: "tools",
    description: `${data.tools.count} tools with risk-tier approval system (read, write, execute, destructive)`,
    detail: `${data.tools.count} tools`,
    items: ["Core Tools (5)", "Code Search (4)", "Memory", "Web Tools", "Browser", "SSH Tools (7)", "MCP servers"],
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
    items: ["Current working directory", "Detected SSH sessions", "Conversation metadata"],
  });
  add("repomap", "Repomap", "idle", {
    icon: "binary-tree-2",
    category: "system",
    detail: "ctags",
    description: "Code structure map via ctags, injected when messages relate to code exploration",
  });
  add("ssh", "SSH Context", "idle", {
    icon: "terminal-2",
    category: "system",
    detail: "When detected",
    description: "Auto-detects SSH sessions in terminal scrollback and adds remote host context to the system prompt",
  });
  edge("system", "rules");
  edge("system", "session");
  edge("system", "repomap");
  edge("system", "ssh");

  // ---- Ring 2: Context Manager children ----
  const embOnline = data.melmbox.embedding;
  const sumOnline = data.melmbox.summarizer;
  add("embed", "Embeddings", embOnline ? "online" : "offline", {
    icon: "vector-bezier-2",
    category: "context",
    detail: data.melmbox.embeddingModel ?? "embeddings",
    description: "1024-dim semantic vectors via Ollama on melmbox for cosine similarity scoring",
    items: ["LRU cache (500 entries)", "~50ms latency", "Batch embedding support"],
  });
  add("summarizer", "Summarizer", sumOnline ? "online" : "offline", {
    icon: "file-analytics",
    category: "context",
    detail: data.melmbox.summarizerModel ?? "summarizer",
    description: "Compresses dropped conversation context into concise summaries preserving key details",
    items: ["Preserves decisions and conclusions", "Keeps file paths and commands", "Retains action items"],
  });
  edge("context", "embed");
  edge("context", "summarizer");

  // ---- Ring 2: Tool System children ----
  add("core", "Core Tools", "online", {
    icon: "terminal",
    category: "tools",
    detail: "5 tools",
    description: "Always-available execution tools for direct system interaction",
    items: ["exec_command", "read_file", "write_file", "get_working_directory", "read_terminal"],
  });
  add("search", "Code Search", "idle", {
    icon: "search",
    category: "tools",
    detail: "Keyword-triggered",
    description: "Code analysis tools injected when messages mention code, files, or search patterns",
    items: ["search_code (ripgrep)", "find_files (fd)", "list_symbols (ctags)", "search_code_structural (ast-grep)"],
  });
  add("memory", "Memory", "idle", {
    icon: "device-sd-card",
    category: "tools",
    detail: "MindBase",
    description: "Semantic memory via MindBase for persistent knowledge across conversations",
    items: ["save_memory", "search_memory"],
  });
  add("web", "Web Tools", "idle", {
    icon: "world",
    category: "tools",
    detail: "Crawl4AI",
    description: "Web scraping and search capabilities via Crawl4AI MCP server",
    items: ["web_scrape", "web_search", "web_crawl", "search_web_index"],
  });
  add("browser", "Browser", "idle", {
    icon: "browser",
    category: "tools",
    detail: "agent-browser",
    description: "Browser automation via agent-browser CLI for web interaction",
    items: ["browse_web"],
  });
  add("sshtools", "SSH Tools", "idle", {
    icon: "server-2",
    category: "tools",
    detail: "Keyword-triggered",
    description: "Remote server management tools injected when SSH context is detected",
    items: ["ssh_connect", "ssh_run", "ssh_read_file", "ssh_write_file", "ssh_tunnel", "ssh_disconnect", "ssh_list_connections"],
  });
  edge("tools", "core");
  edge("tools", "search");
  edge("tools", "memory");
  edge("tools", "web");
  edge("tools", "browser");
  edge("tools", "sshtools");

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

  radialLayout(nodes, edges, "model");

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
