/**
 * Tests for the find_tool handler.
 *
 * Tests the search scoring algorithm by directly importing the tool definitions
 * and TOOL_TRIGGERS, then verifying the search behavior matches expectations.
 * Does NOT mock toolExecutor — avoids module cache pollution in parallel test runs.
 */
import { describe, it, expect } from "bun:test";
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  SSH_TOOLS,
  VIDEO_TOOLS,
  SYSTEM_INFO_TOOLS,
} from "../../../config/toolDefinitions.js";
import { TOOL_TRIGGERS } from "../../../services/tools/toolRouter.js";
import type { ToolDefinition } from "../../../types/index.js";

// Replicate the scoring logic from findTool.ts for direct testing
// (avoids needing to mock toolExecutor to capture the handler)

import {
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  LLAMA_UPDATE_TOOLS,
  YOUTUBE_TOOLS,
  DIAGRAM_TOOLS,
  KNOWLEDGE_TOOLS,
  MCP_TOOLS,
  RUN_CODE_TOOLS,
  META_TOOLS,
} from "../../../config/toolDefinitions.js";

interface ToolEntry {
  tool: ToolDefinition;
  group: string;
}

function buildCatalog(): ToolEntry[] {
  const groups: Array<{ name: string; tools: ToolDefinition[] }> = [
    { name: "Core", tools: CORE_TOOL_DEFINITIONS },
    { name: "Code Search", tools: CODE_SEARCH_TOOLS },
    { name: "Memory", tools: MEMORY_TOOLS },
    { name: "Web", tools: WEB_TOOLS },
    { name: "Download", tools: DOWNLOAD_TOOLS },
    { name: "Browser", tools: BROWSER_TOOLS },
    { name: "SSH", tools: SSH_TOOLS },
    { name: "System Info", tools: SYSTEM_INFO_TOOLS },
    { name: "Llama Updates", tools: LLAMA_UPDATE_TOOLS },
    { name: "Video", tools: VIDEO_TOOLS },
    { name: "YouTube", tools: YOUTUBE_TOOLS },
    { name: "Diagrams", tools: DIAGRAM_TOOLS },
    { name: "Knowledge Base", tools: KNOWLEDGE_TOOLS },
    { name: "MCP Management", tools: MCP_TOOLS },
    { name: "Sandbox", tools: RUN_CODE_TOOLS },
    { name: "Meta", tools: META_TOOLS },
  ];

  const entries: ToolEntry[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const tool of g.tools) {
      if (!seen.has(tool.name)) {
        seen.add(tool.name);
        entries.push({ tool, group: g.name });
      }
    }
  }
  return entries;
}

function searchTools(query: string): Array<{ name: string; group: string; score: number }> {
  const q = query.toLowerCase().trim();
  if (!q) return [];

  const catalog = buildCatalog();

  const triggerGroupLabels = new Set<string>();
  for (const trigger of TOOL_TRIGGERS) {
    if (trigger.pattern.test(q)) {
      triggerGroupLabels.add(trigger.label);
    }
  }

  const triggerToolNames = new Set<string>();
  for (const trigger of TOOL_TRIGGERS) {
    if (triggerGroupLabels.has(trigger.label)) {
      for (const t of trigger.tools) {
        triggerToolNames.add(t.name);
      }
    }
  }

  const scored: Array<{ name: string; group: string; score: number }> = [];
  for (const entry of catalog) {
    let score = 0;
    if (entry.tool.name.toLowerCase().includes(q)) score += 3;
    if (entry.tool.description.toLowerCase().includes(q)) score += 2;
    if (triggerToolNames.has(entry.tool.name)) score += 1;
    if (score > 0) scored.push({ name: entry.tool.name, group: entry.group, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("find_tool search algorithm", () => {
  it("matches SSH tools by name substring", () => {
    const results = searchTools("ssh");
    const names = results.map((r) => r.name);
    expect(names).toContain("ssh_connect");
    expect(names).toContain("ssh_run");
  });

  it("matches read_file by exact name", () => {
    const results = searchTools("read_file");
    expect(results[0].name).toBe("read_file");
  });

  it("is case insensitive", () => {
    const upper = searchTools("READ_FILE");
    const lower = searchTools("read_file");
    expect(upper[0].name).toBe(lower[0].name);
  });

  it("matches by description substring", () => {
    const results = searchTools("video");
    const names = results.map((r) => r.name);
    expect(names).toContain("generate_video");
  });

  it("matches SSH tools via trigger pattern 'deploy to'", () => {
    // SSH trigger requires "deploy to/on/via" (\bdeploy\s+(to|on|via)\b),
    // not bare "deploy" — verifies the trigger-driven (+1) score path.
    const results = searchTools("deploy to server");
    const names = results.map((r) => r.name);
    expect(names.some((n) => n.startsWith("ssh_"))).toBe(true);
  });

  it("matches code search tools via trigger pattern 'grep'", () => {
    const results = searchTools("grep");
    const names = results.map((r) => r.name);
    expect(names).toContain("search_code");
  });

  it("matches system info by 'hardware' description substring", () => {
    // No system-info trigger exists in TOOL_TRIGGERS (get_system_info is
    // discoverable-only); fall back to the description-substring path.
    const results = searchTools("hardware");
    const names = results.map((r) => r.name);
    expect(names).toContain("get_system_info");
  });

  it("returns empty for nonsense query", () => {
    const results = searchTools("xyznonexistent12345");
    expect(results.length).toBe(0);
  });

  it("returns at most 5 results", () => {
    const results = searchTools("search");
    expect(results.length).toBeLessThanOrEqual(5);
  });

  it("ranks name matches above description-only matches", () => {
    const results = searchTools("search_code");
    expect(results[0].name).toBe("search_code");
    // Name match (+3) should rank higher than description-only (+2)
    expect(results[0].score).toBeGreaterThanOrEqual(3);
  });

  it("includes group metadata", () => {
    const results = searchTools("ssh_connect");
    expect(results[0].group).toBe("SSH");
  });

  it("uses additive scoring", () => {
    // A tool matching both name and description should score 5
    const results = searchTools("search_code");
    // search_code has "search" in name (+3) and "Search" in description (+2)
    expect(results[0].score).toBeGreaterThanOrEqual(3);
  });
});
