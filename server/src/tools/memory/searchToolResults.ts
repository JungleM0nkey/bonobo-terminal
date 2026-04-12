import { registerTool } from "../../services/tools/toolExecutor.js";
import { searchToolResults } from "../../services/stores/toolResultStore.js";

registerTool("search_tool_results", async (args, context) => {
  const query = String(args.query ?? "").trim();

  if (!query) {
    return "Error: no search query provided";
  }

  const results = searchToolResults(query, context.convId, 5);

  if (results.length === 0) {
    return `No matching results found for "${query}" in this conversation's tool history.`;
  }

  const parts = results.map((r, i) => {
    return `[${i + 1}] Source: ${r.source_label}\n${r.snippet}`;
  });

  return `Found ${results.length} matching result(s):\n\n${parts.join("\n\n---\n\n")}`;
});
