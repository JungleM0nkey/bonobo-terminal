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
  mcpClient: { getCachedTools: () => [fakeTool] },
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
