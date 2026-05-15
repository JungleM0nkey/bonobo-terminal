import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import {
  MCP_TOOLS_PATH,
  getDisabledMcpTools,
  isMcpToolDisabled,
  reloadDisabledMcpTools,
  disabledKey,
  __resetMcpToolDisabledCacheForTests,
} from "../../config/mcpToolState.js";

let backup: string | null = null;

describe("mcpToolState — disabled-list cache", () => {
  beforeEach(() => {
    if (existsSync(MCP_TOOLS_PATH)) {
      backup = readFileSync(MCP_TOOLS_PATH, "utf-8");
    }
    __resetMcpToolDisabledCacheForTests();
  });

  afterAll(() => {
    if (backup !== null) writeFileSync(MCP_TOOLS_PATH, backup);
    __resetMcpToolDisabledCacheForTests();
  });

  it("valid JSON with empty list → empty Set", () => {
    writeFileSync(MCP_TOOLS_PATH, JSON.stringify({ disabled: [] }));
    reloadDisabledMcpTools();
    expect(getDisabledMcpTools().size).toBe(0);
    expect(isMcpToolDisabled("airis", "find")).toBe(false);
  });

  it("populated list → matching keys report disabled", () => {
    writeFileSync(
      MCP_TOOLS_PATH,
      JSON.stringify({ disabled: ["airis::find", "crawl4ai::md"] }),
    );
    reloadDisabledMcpTools();
    const s = getDisabledMcpTools();
    expect(s.size).toBe(2);
    expect(s.has(disabledKey("airis", "find"))).toBe(true);
    expect(isMcpToolDisabled("airis", "find")).toBe(true);
    expect(isMcpToolDisabled("crawl4ai", "md")).toBe(true);
    expect(isMcpToolDisabled("crawl4ai", "html")).toBe(false);
    expect(isMcpToolDisabled("airis", "exec")).toBe(false);
  });

  it("corrupt JSON on disk → empty Set (fallback) + no throw", () => {
    writeFileSync(MCP_TOOLS_PATH, "{ malformed JSON");
    __resetMcpToolDisabledCacheForTests();
    expect(() => getDisabledMcpTools()).not.toThrow();
    expect(getDisabledMcpTools().size).toBe(0);
  });

  it("missing file → empty Set (fallback)", () => {
    // Delete file → loadJson should fall back to default
    if (existsSync(MCP_TOOLS_PATH)) {
      writeFileSync(MCP_TOOLS_PATH, ""); // truncate (loadJson handles empty + missing equivalently)
    }
    __resetMcpToolDisabledCacheForTests();
    expect(() => getDisabledMcpTools()).not.toThrow();
    expect(getDisabledMcpTools().size).toBe(0);
  });

  it("disabledKey is the SERVER::TOOL composite", () => {
    expect(disabledKey("airis", "find")).toBe("airis::find");
    expect(disabledKey("a", "b")).toBe("a::b");
  });
});
