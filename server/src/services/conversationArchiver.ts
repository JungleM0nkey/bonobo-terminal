import { memoryService } from "./memoryService.js";
import { getSessionState } from "./sessionState.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("archiver");

/**
 * Archive conversation context to Qdrant when a session ends.
 *
 * Called from two lifecycle points:
 *   1. DELETE /api/conversations/:id  (explicit user deletion)
 *   2. ptyManager.destroySession()     (PTY teardown)
 *
 * Best-effort: if memory service is unreachable, we log a warning and move on.
 * The caller should never fail because archival failed.
 */
export async function archiveConversation(
  conversationId: string,
  title?: string,
): Promise<void> {
  try {
    const state = getSessionState(conversationId);
    const serialized = state.serialize();

    // Only archive if there's meaningful content (at least ~20 chars)
    if (!serialized || serialized.trim().length < 20) return;

    const content = [
      title ? `## Conversation: ${title}` : "## Conversation Session",
      "",
      serialized,
    ].join("\n");

    await memoryService.save({
      content,
      metadata: {
        source: "conversation",
        conversationId,
        tags: ["session-archive", "auto-archived"],
        timestamp: new Date().toISOString(),
      },
    });

    log.info(`Archived conversation ${conversationId}`);
  } catch (err) {
    // Best-effort -- don't crash if memory service is down
    log.warn(`Failed to archive conversation ${conversationId}: ${getErrorMessage(err)}`);
  }
}
