/**
 * memoryExtractor.ts
 *
 * Post-hoc memory extraction pipeline. After each conversation turn completes,
 * analyzes the user message for facts worth persisting to MindBase.
 *
 * Runs asynchronously (fire-and-forget) so it never blocks the response stream.
 * Uses the same local LLM or remote API to extract structured facts, then
 * deduplicates against existing memories using cosine similarity.
 */

import { memoryService } from "./memoryService.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("memory-extractor");

// Categories that the extraction prompt can produce
const VALID_CATEGORIES = new Set([
  "PREFERENCE",
  "PROJECT",
  "CORRECTION",
  "PERSON",
]);

/** Minimum cosine distance from nearest existing memory to consider a fact novel. */
const NOVELTY_THRESHOLD = 0.35;

/**
 * Extract memorable facts from a user message and assistant response.
 *
 * This is a lightweight heuristic extractor that runs without an LLM call.
 * It uses pattern matching to identify save-worthy content, keeping the
 * pipeline fast and independent of LLM availability.
 */
export async function extractAndSaveMemories(
  userMessage: string,
  _assistantMessage: string,
  conversationId: string,
): Promise<void> {
  try {
    const facts = extractFacts(userMessage);
    if (facts.length === 0) return;

    // Deduplicate against existing memories
    for (const fact of facts) {
      const isNovel = await isFactNovel(fact);
      if (isNovel) {
        await memoryService.save({
          content: fact,
          metadata: {
            source: "auto-extract",
            conversationId,
            tags: extractTags(fact),
            timestamp: new Date().toISOString(),
          },
        });
        log.info(`Saved: ${fact.slice(0, 80)}...`);
      }
    }
  } catch (err) {
    // Never crash the server — extraction is best-effort
    log.debug(`Failed: ${getErrorMessage(err)}`);
  }
}

/**
 * Pattern-based fact extraction from user messages.
 * Looks for explicit preferences, corrections, project facts, and personal info.
 */
function extractFacts(message: string): string[] {
  const facts: string[] = [];

  // Skip very short messages or questions-only
  if (message.length < 15) return facts;
  if (/^\s*\?|^(what|how|why|when|where|who|can|does|is|are|do)\s/i.test(message.trim()) && message.length < 100) {
    return facts;
  }

  // Preferences: "I prefer X", "I always use X", "I like X", "use X instead"
  const prefPatterns = [
    /i (?:always |usually |prefer to |like to )(.{10,80})/i,
    /(?:always |never )use (.{5,60})/i,
    /(?:don't|do not) use (.{5,60})/i,
    /i prefer (.{5,60})/i,
  ];
  for (const pat of prefPatterns) {
    const m = message.match(pat);
    if (m) {
      facts.push(`[PREFERENCE] ${m[0].trim()}`);
      break; // One preference per message
    }
  }

  // Corrections: "no, actually X", "that's wrong", "it should be X"
  const corrPatterns = [
    /(?:no,?\s+)?actually[,\s]+(.{10,100})/i,
    /(?:that's|that is) (?:wrong|incorrect|not right)[.,\s]+(.{10,100})/i,
    /it should (?:be|use) (.{5,80})/i,
    /(?:don't|do not|stop) (.{5,80})/i,
  ];
  for (const pat of corrPatterns) {
    const m = message.match(pat);
    if (m) {
      facts.push(`[CORRECTION] ${m[0].trim()}`);
      break;
    }
  }

  // Project facts: port numbers, API keys, paths, build commands
  const projPatterns = [
    /(?:runs? on|uses?) port (\d{2,5})/i,
    /(?:the |our )?(?:api|server|app|service|database|db) (?:is |runs? |uses? |lives? )(?:at |on |in )?(.{5,80})/i,
    /(?:build|deploy|test|start|run) (?:command|with|using)[:\s]+(.{5,80})/i,
  ];
  for (const pat of projPatterns) {
    const m = message.match(pat);
    if (m) {
      facts.push(`[PROJECT] ${m[0].trim()}`);
      break;
    }
  }

  // Personal info: "my name is", "I'm a", "I work"
  const personPatterns = [
    /my name is (.{2,40})/i,
    /i(?:'m| am) (?:a |an )?(.{3,50}(?:developer|engineer|designer|manager|admin|devops|student|researcher))/i,
    /i work (?:at|for|on|with) (.{3,50})/i,
  ];
  for (const pat of personPatterns) {
    const m = message.match(pat);
    if (m) {
      facts.push(`[PERSON] ${m[0].trim()}`);
      break;
    }
  }

  return facts;
}

/**
 * Check if a fact is sufficiently novel compared to existing memories.
 * Uses embedding cosine similarity — if the nearest existing memory is
 * too close (similarity > 1 - NOVELTY_THRESHOLD), skip it.
 */
async function isFactNovel(fact: string): Promise<boolean> {
  try {
    // Search for semantically similar existing memories
    const existing = await memoryService.search(fact, 3);
    if (existing.length === 0) return true;

    // MindBase returns similarity scores (higher = more similar)
    // If the closest match is very similar, the fact is not novel
    const topScore = existing[0].score;
    return topScore < (1 - NOVELTY_THRESHOLD);
  } catch (err) {
    // If we can't check novelty, save anyway (better duplicate than lost)
    log.debug(`Novelty check failed, saving anyway: ${(err as Error).message}`);
    return true;
  }
}

/** Extract category tags from a categorized fact string. */
function extractTags(fact: string): string[] {
  const tags: string[] = [];
  const categoryMatch = fact.match(/^\[(\w+)\]/);
  if (categoryMatch && VALID_CATEGORIES.has(categoryMatch[1])) {
    tags.push(categoryMatch[1].toLowerCase());
  }
  tags.push("auto-extracted");
  return tags;
}
