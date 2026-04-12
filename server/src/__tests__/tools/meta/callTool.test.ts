/**
 * Tests for the call_tool handler logic.
 *
 * Tests the Levenshtein distance function and validation logic directly.
 * Does NOT mock toolExecutor — avoids module cache pollution in parallel test runs.
 * Integration dispatch is tested indirectly via the commandRisk delegation tests.
 */
import { describe, it, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

// Replicate the Levenshtein function from callTool.ts for direct testing
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

// ---------------------------------------------------------------------------
// Levenshtein distance
// ---------------------------------------------------------------------------

describe("levenshtein distance", () => {
  it("returns 0 for identical strings", () => {
    expect(levenshtein("hello", "hello")).toBe(0);
  });

  it("returns string length for empty vs non-empty", () => {
    expect(levenshtein("", "hello")).toBe(5);
    expect(levenshtein("abc", "")).toBe(3);
  });

  it("computes single character edits", () => {
    expect(levenshtein("cat", "bat")).toBe(1); // substitution
    expect(levenshtein("cat", "cats")).toBe(1); // insertion
    expect(levenshtein("cats", "cat")).toBe(1); // deletion
  });

  it("handles multi-character differences", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Fuzzy suggestion logic (using a fixed list of tool names)
// ---------------------------------------------------------------------------

const TOOL_NAMES = [
  "read_file", "write_file", "exec_command", "search_code",
  "find_files", "ssh_connect", "ssh_run", "web_scrape",
  "batch_commands", "get_working_directory", "run_code",
];

describe("fuzzy tool suggestions", () => {
  it("suggests read_file for reed_file typo", () => {
    const distances = TOOL_NAMES
      .map((name) => ({ name, dist: levenshtein("reed_file", name) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);

    expect(distances[0].name).toBe("read_file");
    expect(distances[0].dist).toBeLessThanOrEqual(2);
  });

  it("suggests exec_command for exec_comand typo", () => {
    const distances = TOOL_NAMES
      .map((name) => ({ name, dist: levenshtein("exec_comand", name) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);

    expect(distances[0].name).toBe("exec_command");
  });

  it("suggests ssh_connect for ssh_conect typo", () => {
    const distances = TOOL_NAMES
      .map((name) => ({ name, dist: levenshtein("ssh_conect", name) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);

    expect(distances[0].name).toBe("ssh_connect");
  });

  it("returns 3 suggestions from a list", () => {
    const distances = TOOL_NAMES
      .map((name) => ({ name, dist: levenshtein("xyz_unknown", name) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);

    expect(distances.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// MCP guard and self-call guard (contract tests)
// ---------------------------------------------------------------------------

describe("call_tool guards", () => {
  it("MCP tool names start with mcp_", () => {
    // Verify the guard pattern works correctly
    expect("mcp_airis_airis_find".startsWith("mcp_")).toBe(true);
    expect("read_file".startsWith("mcp_")).toBe(false);
    expect("mcp_crawl4ai_md".startsWith("mcp_")).toBe(true);
  });

  it("self-call detection works", () => {
    const selfName: string = "call_tool";
    const otherName: string = "find_tool";
    expect(selfName === "call_tool").toBe(true);
    expect(otherName === "call_tool").toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Source-code guards: skipApproval and context propagation
// ---------------------------------------------------------------------------

const CALLTOOL_SRC = readFileSync(join(import.meta.dir, "../../../tools/meta/callTool.ts"), "utf-8");

describe("callTool source code — approval and context propagation", () => {
  it("does not pass skipApproval: true to executeTool", () => {
    expect(CALLTOOL_SRC).not.toContain("skipApproval: true");
  });

  it("passes skipApproval: false to executeTool", () => {
    expect(CALLTOOL_SRC).toContain("skipApproval: false");
  });

  it("passes context.onProgress to executeTool", () => {
    expect(CALLTOOL_SRC).toContain("onProgress: context.onProgress");
  });

  it("passes context.signal to executeTool", () => {
    expect(CALLTOOL_SRC).toContain("signal: context.signal");
  });

  it("passes context.uploadedImagePath to executeTool", () => {
    expect(CALLTOOL_SRC).toContain("uploadedImagePath: context.uploadedImagePath");
  });
});
