interface McpContent {
  type: string;
  text?: string;
}

interface McpResult {
  content: McpContent[];
}

/** Extract text content from an MCP tool result. */
export function extractMcpText(result: McpResult): string {
  return result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
}
