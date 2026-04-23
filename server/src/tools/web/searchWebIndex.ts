import { registerTool } from "../../services/tools/toolExecutor.js";
import { searchService } from "../../services/search/meilisearchClient.js";

registerTool("search_web_index", async (args, _context) => {
  const query = String(args.query ?? "");
  if (!query) {
    return "Error: no query provided";
  }

  const limit = args.limit ? Number(args.limit) : 10;

  const results = await searchService.search(query, "scraped_pages", limit);

  if (results.length === 0) {
    return "No matching web content found.";
  }

  const formatted = results
    .map((r, i) => {
      const parts = [`${i + 1}. ${r.title ?? "Untitled"}`];
      if (r.url) {
        parts.push(`   URL: ${r.url}`);
      }
      if (r.content) {
        parts.push(`   ${r.content}`);
      }
      return parts.join("\n");
    })
    .join("\n\n");

  return formatted;
});
