import { registerTool } from "../services/toolExecutor.js";
import { memoryService } from "../services/memoryService.js";

registerTool("save_memory", async (args, context) => {
  const content = String(args.content ?? "");
  if (!content) {
    return "Error: no content provided";
  }

  const tags = Array.isArray(args.tags)
    ? args.tags.map((t) => String(t))
    : undefined;
  const source = args.source ? String(args.source) : undefined;

  const id = await memoryService.save({
    content,
    metadata: {
      source,
      conversationId: context.convId,
      tags,
    },
  });

  return `Memory saved: ${id}`;
});
