import { registerTool, getRegisteredToolNames, executeTool } from "../../services/tools/toolExecutor.js";
import type { ToolCall } from "../../types/index.js";

/** Simple Levenshtein distance for fuzzy matching. */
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

registerTool("call_tool", async (args, context) => {
  const toolName = args.tool_name;

  // Validate tool_name is a string
  if (typeof toolName !== "string" || toolName.trim().length === 0) {
    return "Error: tool_name must be a non-empty string.";
  }

  // Self-call guard
  if (toolName === "call_tool") {
    return "Error: call_tool cannot invoke itself.";
  }

  // exec_tool_chain guard — must be called directly so the approval gate shows the code
  if (toolName === "exec_tool_chain") {
    return "Error: call_tool cannot invoke exec_tool_chain. Call it directly so the code is shown to the user for approval.";
  }

  // MCP guard
  if (toolName.startsWith("mcp_")) {
    return "Use mcp_airis_airis_exec for MCP tools. call_tool handles built-in tools only.";
  }

  // Check tool exists
  const registeredNames = getRegisteredToolNames();
  if (!registeredNames.includes(toolName)) {
    // Compute Levenshtein distances and suggest top 3
    const distances = registeredNames
      .map((name) => ({ name, dist: levenshtein(toolName, name) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);

    const suggestions = distances.map((d) => `  - ${d.name} (distance: ${d.dist})`).join("\n");
    return `Unknown tool: "${toolName}". Did you mean:\n${suggestions}\n\nUse find_tool to discover available tools.`;
  }

  // Build inner ToolCall — normalize common model mistakes with arg key naming.
  // Models frequently use "parameters", "params", "arguments", or "input" instead of "args".
  const innerArgs = (
    args.args ??
    args.parameters ??
    args.params ??
    args.arguments ??
    args.input ??
    {}
  ) as Record<string, unknown>;

  const innerToolCall: ToolCall = {
    id: crypto.randomUUID(),
    name: toolName,
    arguments: innerArgs,
  };

  // Dispatch without skipping approval — inner tools must go through normal approval
  // flow. call_tool is now always-on (local models too), so dangerous operations like
  // write_file and exec_command invoked through call_tool must still require user approval.
  const result = await executeTool(context.convId, innerToolCall, undefined, {
    skipApproval: false,
    onProgress: context.onProgress,
    signal: context.signal,
    uploadedImagePath: context.uploadedImagePath,
  });

  return result.content;
});
