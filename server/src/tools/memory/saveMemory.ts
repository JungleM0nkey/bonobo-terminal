import { registerTool } from "../../services/tools/toolExecutor.js";
import { memoryService } from "../../services/knowledge/memoryService.js";
import { getSessionState } from "../../services/sessionState.js";
import { createLogger } from "../../utils/logger.js";
import { str, optStr } from "../../utils/toolArgs.js";

const log = createLogger("save-memory");

/** Cosine similarity threshold — above this, an existing memory is considered a match. */
const REPLACE_THRESHOLD = 0.65;

// Serialize dedup-delete-save to prevent concurrent calls from both
// finding the same match, both deleting it, and both writing — producing duplicates.
let saveLock: Promise<unknown> = Promise.resolve();

const MEMORY_UNAVAILABLE = "Memory is unavailable on this install — embeddings or vector store not bound. Install Ollama on the host (`curl https://ollama.com/install.sh | sh && ollama pull granite-embedding:30m`), then bind embeddings + vector-store in Settings → Capabilities. See docs/beta/getting-started.md.";

registerTool("save_memory", async (args, context) => {
  let content = str(args, "content");
  if (!content) {
    return "Error: no content provided";
  }

  if (!(await memoryService.isAvailable())) {
    return MEMORY_UNAVAILABLE;
  }

  // When scraping is degraded, tag saved content as unverified to prevent
  // polluting the memory system with fabricated research.
  if (getSessionState(context.convId).isScrapingDegraded()) {
    content = `[UNVERIFIED — saved during scraping outage, source pages were not read] ${content}`;
    log.info("Tagging save_memory content as unverified (scraping degraded)");
  }

  const tags = Array.isArray(args.tags)
    ? args.tags.map((t) => String(t))
    : undefined;
  // source arg is accepted for backward compat but type is always "fact" with source="user"
  void optStr(args, "source");

  // Queue behind any in-flight save to prevent dedup race
  const result = saveLock.then(async () => {
    let replacedId: string | null = null;
    let originalTimestamp: string | undefined;
    try {
      const existing = await memoryService.search(content, 3, { types: ["fact"] });
      const match = existing.find((m) => m.score >= REPLACE_THRESHOLD);
      if (match) {
        originalTimestamp = (match.metadata?.timestamp ?? match.metadata?.createdAt) as string | undefined;
        await memoryService.delete(match.id);
        replacedId = match.id;
        log.info(`Replacing memory ${match.id} (score ${match.score.toFixed(2)}): ${match.content.slice(0, 60)}`);
      }
    } catch {
      // If dedup check fails, save as new (better duplicate than lost)
    }

    const now = new Date().toISOString();
    const id = await memoryService.save({
      content,
      metadata: {
        type: "fact",
        source: "user",
        conversationId: context.convId,
        tags,
        extractedAt: Date.now(),
        timestamp: originalTimestamp ?? now,
        ...(replacedId ? { updatedAt: now } : {}),
      },
    });

    return replacedId
      ? `Memory updated (replaced ${replacedId}): ${id}`
      : `Memory saved: ${id}`;
  });

  // Chain lock but don't let errors break future saves
  saveLock = result.catch(() => {});
  return result;
});
