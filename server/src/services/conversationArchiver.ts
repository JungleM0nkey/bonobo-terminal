import { memoryService } from "./knowledge/memoryService.js";
import { getSessionState } from "./sessionState.js";
import { summarizeText } from "./summarizerService.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("archiver");

export const ARCHIVE_SUMMARY_TIMEOUT_MS = 5000;

const ARCHIVE_SUMMARY_PROMPT =
  "Summarize this conversation session in 2-3 sentences. " +
  "Focus on: what was accomplished, key decisions made, files/services touched, " +
  "and any unfinished work. Output only the summary.";

/**
 * Archive conversation context to Qdrant when a session ends.
 *
 * Generates an LLM summary (via Granite 350M or Qwen3 8B) for better
 * semantic searchability, falling back to raw session state if summarization
 * fails.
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
  { summaryTimeoutMs = ARCHIVE_SUMMARY_TIMEOUT_MS }: { summaryTimeoutMs?: number } = {},
): Promise<void> {
  try {
    const state = getSessionState(conversationId);
    const serialized = state.serialize();

    // Only archive if there's meaningful content (at least ~20 chars)
    if (!serialized || serialized.trim().length < 20) return;

    // Try to summarize the session for better semantic search.
    // Uses the summarizeText tiered fallback: Granite 350M → Qwen3 8B.
    let summary: string | null = null;
    try {
      summary = await Promise.race([
        summarizeText(serialized, ARCHIVE_SUMMARY_PROMPT, 256),
        new Promise<null>((r) => setTimeout(() => r(null), summaryTimeoutMs)),
      ]);
    } catch {
      // Summarization failed — use raw content
    }

    const header = title ? `## Conversation: ${title}` : "## Conversation Session";
    const content = summary
      ? [header, "", `**Summary:** ${summary}`, "", "---", "", serialized].join("\n")
      : [header, "", serialized].join("\n");

    await memoryService.save({
      content,
      metadata: {
        type: "conversationArchive",
        source: "conversation",
        conversationId,
        messageRange: [0, 0] as [number, number],
        archivedAt: Date.now(),
        tags: ["session-archive", "auto-archived", ...(summary ? ["summarized"] : [])],
        timestamp: new Date().toISOString(),
      },
    });

    log.info(`Archived conversation ${conversationId}${summary ? " (with summary)" : ""}`);
  } catch (err) {
    // Best-effort -- don't crash if memory service is down
    log.warn(`Failed to archive conversation ${conversationId}: ${getErrorMessage(err)}`);
  }
}
