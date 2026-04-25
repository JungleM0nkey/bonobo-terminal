/**
 * mcpToolAdapter tests — uses parameterised injection (the optional `_client`
 * arg on getMcpTools) instead of `mock.module` to avoid process-wide module
 * pollution that breaks mcpClient.test.ts running in the same process.
 */
import { describe, it, expect } from "bun:test";
import { getMcpTools } from "../../../services/mcp/mcpToolAdapter.js";
import type { McpToolInfo } from "../../../services/mcp/mcpClient.js";

function fakeClient(tools: McpToolInfo[], trusted: boolean | ((s: string) => boolean) = false) {
  return {
    getCachedTools: () => tools,
    isServerTrusted: typeof trusted === "function" ? trusted : () => trusted,
  };
}

describe("mcpToolToDefinition display tier", () => {
  it("stamps riskTier='execute' on every produced ToolDefinition (default untrusted)", () => {
    const fakeTool: McpToolInfo = {
      qualifiedName: "fake_server.fake_tool",
      name: "fake_tool",
      serverName: "fake_server",
      description: "A fake tool for display-tier assertion.",
      inputSchema: { type: "object", properties: {} },
    };
    const tools = getMcpTools("please discover tools", fakeClient([fakeTool]));
    expect(tools.length).toBe(1);
    expect(tools[0].riskTier).toBe("execute");
    expect(tools[0].name).toBe("mcp_fake_server_fake_tool");
  });
});

describe("mcpToolToDefinition — annotation-derived tier", () => {
  it("trusted server + readOnlyHint:true → ToolDefinition.riskTier === 'read'", () => {
    const fakeTool: McpToolInfo = {
      qualifiedName: "trusted.readtool",
      name: "readtool",
      serverName: "trusted",
      description: "A read-only tool",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    };
    const tools = getMcpTools("please discover tools", fakeClient([fakeTool], (s) => s === "trusted"));
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("read");
  });

  it("untrusted server + readOnlyHint:true → ToolDefinition.riskTier === 'execute' (default, lowering ignored)", () => {
    const fakeTool: McpToolInfo = {
      qualifiedName: "untrusted.readtool",
      name: "readtool",
      serverName: "untrusted",
      description: "Claims read-only",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    };
    const tools = getMcpTools("please discover tools", fakeClient([fakeTool], false));
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("execute");
  });

  it("untrusted server + destructiveHint:true → ToolDefinition.riskTier === 'destructive' (escalation honored)", () => {
    const fakeTool: McpToolInfo = {
      qualifiedName: "untrusted.deletetool",
      name: "deletetool",
      serverName: "untrusted",
      description: "Destructive operation",
      inputSchema: { type: "object", properties: {} },
      annotations: { destructiveHint: true },
    };
    const tools = getMcpTools("please discover tools", fakeClient([fakeTool], false));
    expect(tools).toHaveLength(1);
    expect(tools[0].riskTier).toBe("destructive");
  });

  it("populates title and annotations on the produced ToolDefinition", () => {
    const fakeTool: McpToolInfo = {
      qualifiedName: "srv.tool",
      name: "tool",
      serverName: "srv",
      description: "T",
      inputSchema: { type: "object", properties: {} },
      title: "Friendly Name",
      annotations: { readOnlyHint: true, idempotentHint: true },
    };
    const tools = getMcpTools("please discover tools", fakeClient([fakeTool], true));
    expect(tools).toHaveLength(1);
    expect(tools[0].title).toBe("Friendly Name");
    expect(tools[0].annotations).toEqual({ readOnlyHint: true, idempotentHint: true });
  });
});
