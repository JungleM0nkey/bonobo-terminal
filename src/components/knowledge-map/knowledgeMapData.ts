import type { Node, Edge } from "@xyflow/react";

export interface QdrantStats {
  collectionName: string;
  host: string;
  pointCount: number;
  segmentCount: number;
  vectorSize: number;
  distance: string;
  diskUsageBytes: number;
}

export interface EmbeddingStatsData {
  model: string;
  host: string;
  dimensions: number;
  quantization: string | null;
  parameterSize: string | null;
  family: string | null;
  cache: { size: number; maxSize: number; hits: number; misses: number; hitRate: number };
}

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
    embeddingStats?: EmbeddingStatsData;
    qdrantStats?: QdrantStats;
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
 * Compact tree layout — root at bottom, children grow upward.
 *
 * Leaf children of a node are arranged in a grid (max MAX_COLS columns)
 * so wide branches (like tools with 12+ children) stay compact.
 * Branch children (those with their own children) get a full horizontal
 * row above the leaf grid so their subtrees can expand naturally.
 */
function treeLayout(
  nodes: Node<KMapNodeData>[],
  edges: Edge[],
  rootId: string,
) {
  const NODE_W = 158;
  const NODE_H = 44;
  const H_GAP = 14;
  const V_GAP = 44;
  const MAX_COLS = 3; // max leaf children per row

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const childrenOf = new Map<string, string[]>();
  for (const e of edges) {
    const list = childrenOf.get(e.source) ?? [];
    list.push(e.target);
    childrenOf.set(e.source, list);
  }

  const isLeaf = (id: string) => {
    const kids = childrenOf.get(id);
    return !kids || kids.length === 0;
  };

  // Compute the bounding box { w, h } each subtree needs (upward from root).
  // Returns { w: pixels wide, h: pixels tall (above the node) }
  type Box = { w: number; h: number };
  const boxCache = new Map<string, Box>();

  function subtreeBox(id: string): Box {
    if (boxCache.has(id)) return boxCache.get(id)!;
    const kids = childrenOf.get(id);
    if (!kids || kids.length === 0) {
      const b = { w: NODE_W, h: 0 };
      boxCache.set(id, b);
      return b;
    }

    // Split children into branches (have kids) and leaves (no kids)
    const branches = kids.filter((k) => !isLeaf(k));
    const leaves = kids.filter((k) => isLeaf(k));

    // Leaf grid: rows of MAX_COLS
    const leafCols = Math.min(leaves.length, MAX_COLS);
    const leafRows = Math.ceil(leaves.length / MAX_COLS);
    const leafGridW = leafCols > 0 ? leafCols * NODE_W + (leafCols - 1) * H_GAP : 0;
    const leafGridH = leafRows > 0 ? leafRows * NODE_H + (leafRows - 1) * H_GAP : 0;

    // Branch row: each branch subtree side by side
    let branchRowW = 0;
    let branchRowH = 0;
    for (const b of branches) {
      const bb = subtreeBox(b);
      branchRowW += bb.w;
      branchRowH = Math.max(branchRowH, NODE_H + bb.h);
    }
    if (branches.length > 1) branchRowW += (branches.length - 1) * H_GAP;

    // Total width: max of leaf grid and branch row
    const totalW = Math.max(NODE_W, leafGridW, branchRowW);

    // Total height: leaf grid above parent, then V_GAP, then branches above that
    let totalH = 0;
    if (leafGridH > 0) totalH += V_GAP + leafGridH;
    if (branchRowH > 0) totalH += V_GAP + branchRowH;

    const box = { w: totalW, h: totalH };
    boxCache.set(id, box);
    return box;
  }
  subtreeBox(rootId);

  // Place nodes. Root at (cx, rootY), children grow upward.
  function place(id: string, cx: number, y: number) {
    const node = nodeMap.get(id);
    if (node) node.position = { x: cx - NODE_W / 2, y };

    const kids = childrenOf.get(id);
    if (!kids || kids.length === 0) return;

    const branches = kids.filter((k) => !isLeaf(k));
    const leaves = kids.filter((k) => isLeaf(k));

    let nextY = y;

    // Place leaf grid directly above parent
    if (leaves.length > 0) {
      const leafCols = Math.min(leaves.length, MAX_COLS);
      const leafRows = Math.ceil(leaves.length / MAX_COLS);
      const leafGridW = leafCols * NODE_W + (leafCols - 1) * H_GAP;
      const gridLeft = cx - leafGridW / 2;

      for (let i = 0; i < leaves.length; i++) {
        const col = i % MAX_COLS;
        const row = Math.floor(i / MAX_COLS);
        // Bottom row closest to parent, additional rows stack above
        const lx = gridLeft + col * (NODE_W + H_GAP);
        const ly = y - V_GAP - NODE_H - row * (NODE_H + H_GAP);
        const leafNode = nodeMap.get(leaves[i]);
        if (leafNode) leafNode.position = { x: lx, y: ly };
      }

      const leafGridH = leafRows * NODE_H + (leafRows - 1) * H_GAP;
      nextY = y - V_GAP - leafGridH;
    }

    // Place branches above the leaf grid
    if (branches.length > 0) {
      let branchRowW = 0;
      for (const b of branches) branchRowW += subtreeBox(b).w;
      if (branches.length > 1) branchRowW += (branches.length - 1) * H_GAP;

      let cursor = cx - branchRowW / 2;
      const branchY = nextY - V_GAP;

      for (const b of branches) {
        const bb = subtreeBox(b);
        const bCx = cursor + bb.w / 2;
        place(b, bCx, branchY);
        cursor += bb.w + H_GAP;
      }
    }
  }

  // Start root at y=0, everything above is negative Y.
  // Then shift so the topmost node has y=0.
  place(rootId, 0, 0);

  // Find min Y and shift everything down so top is at y=0
  let minY = Infinity;
  for (const n of nodes) {
    if (n.position.y < minY) minY = n.position.y;
  }
  if (minY < 0) {
    for (const n of nodes) n.position.y -= minY;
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
    items: ["Core (8)", "Code Search (4)", "Memory (2)", "Web (4)", "SSH (7)", "Download", "YouTube", "Video", "System Info", "Browser", "MCP servers"],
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
  edge("system", "rules");
  edge("system", "session");
  edge("system", "memctx");
  edge("system", "repomap");
  edge("system", "clitools");
  edge("system", "ssh");
  edge("system", "termctx");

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

  // ---- Ring 2: Tool System children ----
  add("core", "Core Tools", "online", {
    icon: "terminal",
    category: "tools",
    detail: "7 tools",
    description: "Always-available tools for execution, file I/O, and web access",
    items: ["exec_command", "read_terminal", "read_file", "write_file", "web_scrape", "query_url", "batch_commands"],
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
    detail: "Qdrant",
    description: "Semantic memory via Qdrant for persistent knowledge across conversations",
    items: ["save_memory", "search_memory"],
  });
  add("web", "Web Tools", "idle", {
    icon: "world",
    category: "tools",
    detail: "Keyword-triggered",
    description: "Extended web capabilities injected when messages mention URLs, research, or browsing",
    items: ["web_crawl", "internet_search (SearXNG)", "discover_tools", "search_web_index"],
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
  add("download", "Download", "idle", {
    icon: "file-description",
    category: "tools",
    detail: "Keyword-triggered",
    description: "File download with chunked resume support to ~/Downloads",
    items: ["download_file"],
  });
  add("download-media", "Media Download", "idle", {
    icon: "world",
    category: "tools",
    detail: "yt-dlp / gallery-dl",
    description: "Media download from YouTube and DeviantArt via URL-based site detection",
    items: ["download_media"],
  });
  add("sysinfo", "System Info", "idle", {
    icon: "terminal-2",
    category: "tools",
    detail: "Keyword-triggered",
    description: "Live hardware, network, services, and OS details for local and remote hosts",
    items: ["get_system_info"],
  });
  add("videogen", "Video Gen", "idle", {
    icon: "world",
    category: "tools",
    detail: "LTX-2.3",
    description: "Image-to-video generation via ComfyUI + LTX-2.3 on melmbox",
    items: ["generate_video"],
  });
  add("diagram", "Diagram", "idle", {
    icon: "world",
    category: "tools",
    detail: "Mermaid",
    description: "Network topology diagram generation with Docker bridge and service details",
    items: ["generate_network_diagram"],
  });
  add("knowledge", "Knowledge", "idle", {
    icon: "search",
    category: "tools",
    detail: "Keyword-triggered",
    description: "Search uploaded documents in the local knowledge base",
    items: ["search_knowledge"],
  });
  edge("tools", "core");
  edge("tools", "search");
  edge("tools", "memory");
  edge("tools", "web");
  edge("tools", "browser");
  edge("tools", "sshtools");
  edge("tools", "download");
  edge("tools", "youtube");
  edge("tools", "sysinfo");
  edge("tools", "videogen");
  edge("tools", "diagram");
  edge("tools", "knowledge");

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

  treeLayout(nodes, edges, "model");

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
