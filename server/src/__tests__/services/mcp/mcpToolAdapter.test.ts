/**
 * Smoke coverage for mcpToolAdapter.mcpToolToDefinition() display tier.
 * Runtime risk authority lives in commandRisk.getRiskTier; this stamp
 * surfaces in the toolbox UI's EnrichedTool payload only.
 */
import { describe, it, expect, mock } from "bun:test";
import type { McpToolInfo } from "../../../services/mcp/mcpClient.js";

const fakeTool: McpToolInfo = {
  qualifiedName: "fake_server.fake_tool",
  name: "fake_tool",
  serverName: "fake_server",
  description: "A fake tool for display-tier assertion.",
  inputSchema: { type: "object", properties: {} },
};

mock.module("../../../services/mcp/mcpClient.js", () => ({
  mcpClient: {
    getCachedTools: () => [fakeTool],
    isServerTrusted: () => false,  // default untrusted → riskTier stays "execute"
  },
}));

const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");

describe("mcpToolToDefinition display tier", () => {
  it("stamps riskTier='execute' on every produced ToolDefinition", () => {
    // The word "discover" matches MCP_TOOL_PATTERN inside the adapter, so
    // the fake tool (non-Airis) passes the keyword filter.
    const tools = getMcpTools("please discover tools");
    expect(tools.length).toBe(1);
    expect(tools[0].riskTier).toBe("execute");
    expect(tools[0].name).toBe("mcp_fake_server_fake_tool");
  });
});

describe("mcpToolToDefinition — annotation-derived tier", () => {
  it("trusted server + readOnlyHint:true → ToolDefinition.riskTier === 'read'", async () => {
    const fakeTool = {
      qualifiedName: "trusted.readtool",
      name: "readtool",
      serverName: "trusted",
      description: "A read-only tool",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: (name: string) => name === "trusted",
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("read");
  });

  it("untrusted server + readOnlyHint:true → ToolDefinition.riskTier === 'execute' (default, lowering ignored)", async () => {
    const fakeTool = {
      qualifiedName: "untrusted.readtool",
      name: "readtool",
      serverName: "untrusted",
      description: "Claims read-only",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: () => false,
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("execute");
  });

  it("untrusted server + destructiveHint:true → ToolDefinition.riskTier === 'destructive' (escalation honored)", async () => {
    const fakeTool = {
      qualifiedName: "untrusted.deletetool",
      name: "deletetool",
      serverName: "untrusted",
      description: "Destructive operation",
      inputSchema: { type: "object", properties: {} },
      annotations: { destructiveHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: () => false,
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("destructive");
  });

  it("populates title and annotations on the produced ToolDefinition", async () => {
    const fakeTool = {
      qualifiedName: "srv.tool",
      name: "tool",
      serverName: "srv",
      description: "T",
      inputSchema: { type: "object", properties: {} },
      title: "Friendly Name",
      annotations: { readOnlyHint: true, idempotentHint: true },
    };
    mock.module("../../../services/mcp/mcpClient.js", () => ({
      mcpClient: {
        getCachedTools: () => [fakeTool],
        isServerTrusted: () => true,
      },
    }));
    const { getMcpTools } = await import("../../../services/mcp/mcpToolAdapter.js");
    const tools = getMcpTools("please discover tools");
    expect(tools).toHaveLength(1);
    expect(tools[0].title).toBe("Friendly Name");
    expect(tools[0].annotations).toEqual({ readOnlyHint: true, idempotentHint: true });
  });
});
