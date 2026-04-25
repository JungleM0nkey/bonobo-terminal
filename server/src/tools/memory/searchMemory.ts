import { registerTool } from "../../services/tools/toolExecutor.js";
import { memoryService } from "../../services/knowledge/memoryService.js";

registerTool("search_memory", async (args, _context) => {
  const query = String(args.query ?? "");
  if (!query) {
    return "Error: no query provided";
  }

  const limit = args.limit ? Number(args.limit) : 10;

  const results = await memoryService.search(query, limit, { types: ["fact"] });

  if (results.length === 0) {
    return "No matching memories found.";
  }

  const formatted = results
    .map((r, i) => {
      const parts = [`${i + 1}. ${r.content}`];
      const tags = r.metadata?.tags as string[] | undefined;
      if (tags?.length) {
        parts.push(`   Tags: ${tags.join(", ")}`);
      }
      if (r.metadata?.source) {
        parts.push(`   Source: ${String(r.metadata.source)}`);
      }
      if (r.score !== undefined) {
        parts.push(`   Relevance: ${(r.score * 100).toFixed(0)}%`);
      }
      return parts.join("\n");
    })
    .join("\n\n");

  return formatted;
});
