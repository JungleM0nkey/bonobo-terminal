import type { ToolCall, ToolResult } from "../types/index.js";
import { needsApproval, getRiskTier } from "./toolRouter.js";
import { requestApproval, sendToolResult } from "../ws/approvalHandler.js";
import { ptyManager } from "./ptyManager.js";
import { getSessionState } from "./sessionState.js";
import { mcpClient } from "./mcpClient.js";
import { getErrorMessage } from "../utils/errorMessage.js";

// Tool implementation registry
type ToolHandler = (
  args: Record<string, unknown>,
  context: ToolContext
) => Promise<string>;

interface ToolContext {
  convId: string;
  cwd: string;
}

const toolHandlers = new Map<string, ToolHandler>();

/**
 * Register a tool implementation.
 */
export function registerTool(name: string, handler: ToolHandler): void {
  toolHandlers.set(name, handler);
}

/** Return the names of all registered built-in tools. */
export function getRegisteredToolNames(): string[] {
  return Array.from(toolHandlers.keys());
}

/**
 * Execute a tool call with approval flow.
 *
 * 1. Check risk tier
 * 2. If read-only: auto-approve
 * 3. If write/execute: request approval via WebSocket
 * 4. Execute the tool
 * 5. Record action in session state
 * 6. Return result
 */
export async function executeTool(
  convId: string,
  toolCall: ToolCall
): Promise<ToolResult> {
  const handler = toolHandlers.get(toolCall.name);

  if (!handler) {
    // Check if this is a dynamically discovered MCP tool
    const mcpResult = await tryMcpTool(convId, toolCall);
    if (mcpResult) return mcpResult;

    return {
      toolCallId: toolCall.id,
      content: `Unknown tool: ${toolCall.name}`,
      status: "error",
    };
  }

  // Check if approval is needed (pass args for safe-command / destructive detection)
  if (needsApproval(toolCall.name, toolCall.arguments)) {
    const riskTier = getRiskTier(toolCall.name, toolCall.arguments);
    const isShellTool = ["exec_command", "bash", "execute_command", "run_command"].includes(toolCall.name);
    const shellCmd = isShellTool ? String(toolCall.arguments.command ?? toolCall.arguments.cmd ?? "") : "";

    // Show command preview in terminal while awaiting approval
    if (isShellTool && shellCmd) {
      const DIM = "\x1b[2m";
      const CYAN = "\x1b[36m";
      const YELLOW = "\x1b[33m";
      const RESET = "\x1b[0m";
      const preview = [
        `\r\n${DIM}──── AI: exec_command (pending) ────${RESET}`,
        `${CYAN}$ ${shellCmd}${RESET}`,
        `${YELLOW}[awaiting approval...]${RESET}`,
      ].join("\r\n");
      ptyManager.writeOutput(convId, preview);
    }

    const approved = await requestApproval(convId, toolCall, riskTier);

    if (!approved) {
      // Update terminal preview to show denial
      if (isShellTool && shellCmd) {
        const RED = "\x1b[31m";
        const DIM = "\x1b[2m";
        const RESET = "\x1b[0m";
        ptyManager.writeOutput(convId, `\r\n${RED}[denied]${RESET}\r\n${DIM}──────────────────────────────────${RESET}\r\n`);
      }
      const result: ToolResult = {
        toolCallId: toolCall.id,
        content: `Tool call denied by user: ${toolCall.name}`,
        status: "denied",
      };
      sendToolResult(convId, result);
      return result;
    }

    // Update terminal preview to show executing
    if (isShellTool && shellCmd) {
      const CYAN = "\x1b[36m";
      const RESET = "\x1b[0m";
      ptyManager.writeOutput(convId, `\r\n${CYAN}[executing...]${RESET}`);
    }
  }

  // Execute the tool
  const session = getSessionState(convId);
  const context: ToolContext = {
    convId,
    cwd: session.cwd,
  };

  try {
    const output = await handler(toolCall.arguments, context);

    const result: ToolResult = {
      toolCallId: toolCall.id,
      content: output,
      status: "success",
    };

    // Record in session state
    session.recordAction(toolCall.name, toolCall.arguments, output);

    sendToolResult(convId, result);
    return result;
  } catch (err) {
    const errorMsg = getErrorMessage(err);

    const result: ToolResult = {
      toolCallId: toolCall.id,
      content: `Error executing ${toolCall.name}: ${errorMsg}`,
      status: "error",
    };

    session.recordAction(
      toolCall.name,
      toolCall.arguments,
      errorMsg,
      1
    );

    sendToolResult(convId, result);
    return result;
  }
}

// ---------------------------------------------------------------------------
// MCP tool fallback
// ---------------------------------------------------------------------------

/**
 * Attempt to route a tool call to an MCP server.
 *
 * Tool names from the LLM use underscores (e.g. "crawl4ai_md") while MCP
 * qualified names use dots (e.g. "crawl4ai.md"). We match by converting dots
 * to underscores and comparing.
 *
 * MCP tools default to "read" risk tier. The approval flow still applies if
 * RISK_TIERS has an explicit override for the tool name.
 */
async function tryMcpTool(
  convId: string,
  toolCall: ToolCall,
): Promise<ToolResult | null> {
  const cached = mcpClient.getCachedTools();

  // Find the MCP tool whose qualified name matches (mcp_ prefix + dots replaced with _)
  const mcpTool = cached.find(
    (t) => "mcp_" + t.qualifiedName.replace(/\./g, "_") === toolCall.name,
  );
  if (!mcpTool) return null;

  // MCP tools default to read — check approval if the risk tier says otherwise
  if (needsApproval(toolCall.name, toolCall.arguments)) {
    const riskTier = getRiskTier(toolCall.name, toolCall.arguments);
    const approved = await requestApproval(convId, toolCall, riskTier);

    if (!approved) {
      const result: ToolResult = {
        toolCallId: toolCall.id,
        content: `Tool call denied by user: ${toolCall.name}`,
        status: "denied",
      };
      sendToolResult(convId, result);
      return result;
    }
  }

  const session = getSessionState(convId);

  try {
    const callResult = await mcpClient.callTool(
      mcpTool.serverName,
      mcpTool.name,
      toolCall.arguments,
    );

    const text = callResult.content
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");

    const status = callResult.isError ? "error" : "success";

    const result: ToolResult = {
      toolCallId: toolCall.id,
      content: text,
      status,
    };

    session.recordAction(
      toolCall.name,
      toolCall.arguments,
      text,
      callResult.isError ? 1 : 0,
    );

    sendToolResult(convId, result);
    return result;
  } catch (err) {
    const errorMsg = `MCP error: ${getErrorMessage(err)}`;

    const result: ToolResult = {
      toolCallId: toolCall.id,
      content: errorMsg,
      status: "error",
    };

    session.recordAction(toolCall.name, toolCall.arguments, errorMsg, 1);

    sendToolResult(convId, result);
    return result;
  }
}
