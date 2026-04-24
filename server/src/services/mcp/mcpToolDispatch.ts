/**
 * MCP tool dispatch — routes tool calls to connected MCP servers.
 *
 * Extracted from toolExecutor.ts so the generic executor stays focused
 * on built-in tool lifecycle (approval, execution, session recording)
 * while MCP-specific routing and fallback logic lives here.
 */

import type { ToolCall, ToolResult } from "../../types/index.js";
import { needsApproval, getRiskTier } from "../tools/toolRouter.js";
import { requestApprovalBoolean, sendToolResult } from "../../ws/approvalHandler.js";
import { getSessionState } from "../sessionState.js";
import { mcpClient } from "./mcpClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { runAsUser } from "../tools/runAsUser.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("mcp-dispatch");

// ---------------------------------------------------------------------------
// MeTube -> yt-dlp local fallback
// ---------------------------------------------------------------------------

import { DOWNLOADS_DIR } from "../../config/paths.js";

/**
 * When MeTube MCP fails (server unreachable, timeout), fall back to local
 * yt-dlp to download the video into ~/Downloads.
 */
async function ytdlpFallback(
  url: string,
): Promise<string | null> {
  try {
    // Ensure Downloads dir exists
    await runAsUser(`mkdir -p "${DOWNLOADS_DIR}"`, { cwd: DOWNLOADS_DIR });

    const result = await runAsUser(
      `yt-dlp -o "${DOWNLOADS_DIR}/%(title)s [%(id)s].%(ext)s" ${JSON.stringify(url)}`,
      { cwd: DOWNLOADS_DIR, timeout: 120_000 },
    );

    if (result.exitCode === 0) {
      const output = result.stdout.trim();
      // Extract the destination filename from yt-dlp output
      const destMatch = output.match(/Destination:\s*(.+)/);
      const mergeMatch = output.match(/Merging formats into "(.+)"/);
      const filename = mergeMatch?.[1] ?? destMatch?.[1] ?? "video";
      return `[yt-dlp fallback] Downloaded: ${filename}`;
    }

    const errOutput = (result.stderr || result.stdout).slice(0, 500);
    return `[yt-dlp fallback] Download failed (exit ${result.exitCode}): ${errOutput}`;
  } catch {
    return null; // fallback itself failed -- return null so original error surfaces
  }
}

/**
 * If the tool call targets MeTube and the original MCP request failed (error
 * result or network exception), try downloading via local yt-dlp instead.
 *
 * Returns the fallback ToolResult when successful, or null if the tool isn't
 * MeTube, no URL was provided, or the yt-dlp fallback itself failed.
 */
async function tryYtdlpFallback(
  toolCall: ToolCall,
  convId: string,
  session: ReturnType<typeof getSessionState>,
  originalError: string,
): Promise<ToolResult | null> {
  if (toolCall.name !== "mcp_metube_metube_add_download") return null;

  const url = (toolCall.arguments as Record<string, unknown>).url;
  if (typeof url !== "string" || url.length === 0) return null;

  log.warn(`MeTube failed, falling back to local yt-dlp: ${originalError}`);
  const fallbackResult = await ytdlpFallback(url);
  if (!fallbackResult) return null;

  const result: ToolResult = {
    toolCallId: toolCall.id,
    content: fallbackResult,
    status: fallbackResult.includes("failed") ? "error" : "success",
  };
  session.recordAction(toolCall.name, toolCall.arguments, fallbackResult, 0);
  sendToolResult(convId, result);
  return result;
}

// ---------------------------------------------------------------------------
// MCP tool dispatch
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
export async function tryMcpTool(
  convId: string,
  toolCall: ToolCall,
  options?: { skipApproval?: boolean },
): Promise<ToolResult | null> {
  const cached = mcpClient.getCachedTools();

  // Find the MCP tool whose qualified name matches (mcp_ prefix + dots replaced with _)
  const mcpTool = cached.find(
    (t) => "mcp_" + t.qualifiedName.replace(/\./g, "_") === toolCall.name,
  );
  if (!mcpTool) return null;

  // MCP tools default to read -- check approval unless skipApproval is set
  if (!options?.skipApproval && needsApproval(toolCall.name, toolCall.arguments)) {
    const riskTier = getRiskTier(toolCall.name, toolCall.arguments);
    const approved = await requestApprovalBoolean(convId, toolCall, riskTier);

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

    const text = extractMcpText(callResult);

    const status = callResult.isError ? "error" : "success";

    // Fallback: if MeTube API returned an error, try local yt-dlp
    if (callResult.isError) {
      const fallback = await tryYtdlpFallback(toolCall, convId, session, text);
      if (fallback) return fallback;
    }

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

    // Fallback: if metube_add_download failed, try local yt-dlp
    const fallback = await tryYtdlpFallback(toolCall, convId, session, errorMsg);
    if (fallback) return fallback;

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
