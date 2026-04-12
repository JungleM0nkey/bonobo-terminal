import { registerTool } from "../../services/tools/toolExecutor.js";
import { memoryService } from "../../services/knowledge/memoryService.js";
import { str, num, optStr } from "../../utils/toolArgs.js";

registerTool("search_knowledge", async (args, _context) => {
  const query = str(args, "query");
  if (!query) {
    return "Error: no query provided";
  }

  const requestedLimit = Math.min(args.limit ? num(args, "limit", 10) : 10, 50);
  const sourceFilter = optStr(args, "source") ?? null;

  // Overfetch when filtering by source to compensate for mixed results (capped at 100)
  const fetchLimit = sourceFilter ? Math.min(requestedLimit * 3, 100) : requestedLimit;

  const results = await memoryService.search(query, fetchLimit);

  let filtered = results;
  if (sourceFilter) {
    filtered = results.filter((r) => {
      const source = r.metadata?.source as string | undefined;
      return source === sourceFilter;
    });
    filtered = filtered.slice(0, requestedLimit);
  }

  if (filtered.length === 0) {
    if (sourceFilter && results.length > 0) {
      return `No results matching source='${sourceFilter}' in top ${fetchLimit} results. Try without the source filter.`;
    }
    return "No matching knowledge found.";
  }

  const formatted = filtered
    .map((r, i) => {
      const parts: string[] = [];
      const docName = r.metadata?.documentName as string | undefined;
      const section = r.metadata?.sectionTitle as string | undefined;
      const source = r.metadata?.source as string | undefined;

      const relevance = r.score !== undefined && r.score > 0
        ? ` (relevance: ${(r.score * 100).toFixed(0)}%)`
        : "";

      if (docName && section) {
        parts.push(`${i + 1}. [Source: ${docName} | ${section}]${relevance}`);
      } else if (docName) {
        parts.push(`${i + 1}. [Source: ${docName}]${relevance}`);
      } else if (source) {
        parts.push(`${i + 1}. [${source}]${relevance}`);
      } else {
        parts.push(`${i + 1}.${relevance}`);
      }

      parts.push(`   ${r.content}`);
      return parts.join("\n");
    })
    .join("\n\n");

  return `## Knowledge Search Results\n\n${formatted}`;
});
