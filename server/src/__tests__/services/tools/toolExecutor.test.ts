import { describe, it, expect, beforeEach } from "bun:test";
import { registerTool, executeTool } from "../../../services/tools/toolExecutor.js";
import { getSessionState, destroySessionState } from "../../../services/sessionState.js";

// Use known read-tier tool names so needsApproval() returns false
// and we skip the WS approval flow in tests.
// "get_working_directory" and "read_terminal" are read-tier tools.

const TEST_CONV = "test-conv-executor";

describe("toolExecutor", () => {
  beforeEach(() => {
    destroySessionState(TEST_CONV);
  });

  it("returns error for unknown tool", async () => {
    const result = await executeTool(TEST_CONV, {
      id: "call_unknown",
      name: "nonexistent_tool_xyz_12345",
      arguments: {},
    });

    expect(result.status).toBe("error");
    expect(result.content).toContain("Unknown tool");
    expect(result.toolCallId).toBe("call_unknown");
  });

  it("executes a registered read-tier tool without approval", async () => {
    // Override the read_terminal handler for testing
    registerTool("read_terminal", async (args) => {
      return `test result: ${args.lines ?? "default"}`;
    });

    const result = await executeTool(TEST_CONV, {
      id: "call_read",
      name: "read_terminal",
      arguments: { lines: 10 },
    });

    expect(result.status).toBe("success");
    expect(result.content).toBe("test result: 10");
    expect(result.toolCallId).toBe("call_read");
  });

  it("records action in session state after execution", async () => {
    registerTool("get_working_directory", async () => "/home/test");

    await executeTool(TEST_CONV, {
      id: "call_track",
      name: "get_working_directory",
      arguments: {},
    });

    const state = getSessionState(TEST_CONV);
    const serialized = state.serialize();
    expect(serialized).toContain("get_working_directory");
  });

  it("handles tool handler errors gracefully", async () => {
    registerTool("read_terminal", async () => {
      throw new Error("Something broke");
    });

    const result = await executeTool(TEST_CONV, {
      id: "call_err",
      name: "read_terminal",
      arguments: {},
    });

    expect(result.status).toBe("error");
    expect(result.content).toContain("Something broke");
    expect(result.toolCallId).toBe("call_err");
  });

  it("records errors in session state", async () => {
    registerTool("read_terminal", async () => {
      throw new Error("tracked error");
    });

    await executeTool(TEST_CONV, {
      id: "call_err2",
      name: "read_terminal",
      arguments: {},
    });

    const state = getSessionState(TEST_CONV);
    const serialized = state.serialize();
    expect(serialized).toContain("tracked error");
  });

  it("passes context with cwd to handler", async () => {
    let receivedContext: any = null;

    registerTool("read_terminal", async (_args, context) => {
      receivedContext = context;
      return "ok";
    });

    await executeTool(TEST_CONV, {
      id: "call_ctx",
      name: "read_terminal",
      arguments: {},
    });

    expect(receivedContext).not.toBeNull();
    expect(receivedContext.convId).toBe(TEST_CONV);
    expect(typeof receivedContext.cwd).toBe("string");
  });
});
