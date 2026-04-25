/**
 * memoryExtractor.ts
 *
 * Post-hoc memory extraction pipeline. After each conversation turn completes,
 * analyzes the user message for facts worth persisting to Qdrant.
 *
 * Runs asynchronously (fire-and-forget) so it never blocks the response stream.
 *
 * Two-tier extraction:
 *   Tier 0: Local Granite 4.0 350M (~100ms) — structured JSON fact extraction
 *   Tier 1: Regex pattern matching (0ms) — fallback when LLM unavailable
 *
 * Deduplicates against existing memories using cosine similarity.
 */

import { memoryService } from "./memoryService.js";
import {
  summarizeLocal350M,
  isLocalSummarizerReady,
} from "../localSummarizerService.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("memory-extractor");

// Categories that extraction can produce
const VALID_CATEGORIES = new Set([
  "PREFERENCE",
  "PROJECT",
  "CORRECTION",
  "PERSON",
  "ENVIRONMENT",
  "DECISION",
]);

/** Minimum cosine distance from nearest existing memory to consider a fact novel. */
const NOVELTY_THRESHOLD = 0.35;

/** Max input length for LLM extraction. Beyond this, regex is more reliable. */
const LLM_EXTRACT_MAX_CHARS = 500;

const EXTRACTION_PROMPT =
  "Extract memorable facts from this user message. Output ONLY a JSON array of objects " +
  'with "category" and "fact" fields. Categories: PREFERENCE, PROJECT, CORRECTION, ' +
  "PERSON, ENVIRONMENT, DECISION. If no facts worth remembering, output []. " +
  "Focus on: user preferences, project details (ports, paths, services), corrections, " +
  "environment info (OS, hardware, tools), and decisions made. " +
  "Be concise — each fact should be one sentence.";

/**
 * Extract memorable facts from a user message and assistant response.
 *
 * Tries LLM-based extraction first (Granite 350M, ~100ms), falls back to
 * regex patterns when the local summarizer is unavailable.
 */
export async function extractAndSaveMemories(
  userMessage: string,
  _assistantMessage: string,
  conversationId: string,
): Promise<void> {
  try {
    // Skip very short messages or simple questions
    if (userMessage.length < 15) return;
    if (/^\s*\?|^(what|how|why|when|where|who|can|does|is|are|do)\s/i.test(userMessage.trim()) && userMessage.length < 100) {
      return;
    }

    // Tier 0: LLM extraction via Granite 350M
    let facts: string[] = [];
    if (isLocalSummarizerReady() && userMessage.length <= LLM_EXTRACT_MAX_CHARS) {
      facts = await extractFactsLLM(userMessage);
      if (facts.length > 0) {
        log.debug(`LLM extracted ${facts.length} fact(s)`);
      }
    }

    // Tier 1: Regex fallback (also supplements LLM on longer messages)
    if (facts.length === 0) {
      facts = extractFactsRegex(userMessage);
    }

    if (facts.length === 0) return;

    // Deduplicate against existing memories
    for (const fact of facts) {
      const isNovel = await isFactNovel(fact);
      if (isNovel) {
        await memoryService.save({
          content: fact,
          metadata: {
            type: "fact",
            source: "extracted",
            conversationId,
            tags: extractTags(fact),
            extractedAt: Date.now(),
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

// ---------------------------------------------------------------------------
// Tier 0: LLM-based extraction
// ---------------------------------------------------------------------------

/**
 * Use Granite 350M to extract structured facts from a user message.
 * Returns categorized fact strings, or empty array on failure.
 */
async function extractFactsLLM(message: string): Promise<string[]> {
  try {
    const raw = await Promise.race([
      summarizeLocal350M(message, EXTRACTION_PROMPT, 256),
      new Promise<null>((r) => setTimeout(() => r(null), 500)),
    ]);
    if (!raw) return [];

    // Parse JSON array from response
    const jsonMatch = raw.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return [];

    const parsed = JSON.parse(jsonMatch[0]) as Array<{ category?: string; fact?: string }>;
    if (!Array.isArray(parsed)) return [];

    const facts: string[] = [];
    for (const item of parsed) {
      if (!item.fact || typeof item.fact !== "string") continue;
      const cat = (item.category ?? "").toUpperCase();
      const validCat = VALID_CATEGORIES.has(cat) ? cat : "PROJECT";
      facts.push(`[${validCat}] ${item.fact.trim()}`);
    }

    return facts.slice(0, 5); // Cap at 5 facts per message
  } catch {
    // JSON parse failed or LLM returned garbage — fall through to regex
    return [];
  }
}

// ---------------------------------------------------------------------------
// Tier 1: Regex-based extraction (fallback)
// ---------------------------------------------------------------------------

/**
 * Pattern-based fact extraction from user messages.
 * Looks for explicit preferences, corrections, project facts, and personal info.
 */
function extractFactsRegex(message: string): string[] {
  const facts: string[] = [];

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
      break;
    }
  }

  // Corrections: "no, actually X", "that's wrong", "it should be X"
  const corrPatterns = [
    /(?:no,?\s+)?actually[,\s]+(.{10,100})/i,
    /(?:that's|that is) (?:wrong|incorrect|not right)[.,\s]+(.{10,100})/i,
    /it should (?:be|use) (.{5,80})/i,
  ];
  for (const pat of corrPatterns) {
    const m = message.match(pat);
    if (m) {
      facts.push(`[CORRECTION] ${m[0].trim()}`);
      break;
    }
  }

  // Project facts: port numbers, paths, build commands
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

// ---------------------------------------------------------------------------
// Deduplication & tagging
// ---------------------------------------------------------------------------

/**
 * Check if a fact is sufficiently novel compared to existing memories.
 * Uses embedding cosine similarity — if the nearest existing memory is
 * too close (similarity > 1 - NOVELTY_THRESHOLD), skip it.
 */
async function isFactNovel(fact: string): Promise<boolean> {
  try {
    const existing = await memoryService.search(fact, 3);
    if (existing.length === 0) return true;

    const topScore = existing[0].score;
    return topScore < (1 - NOVELTY_THRESHOLD);
  } catch (err) {
    log.debug(`Novelty check failed, saving anyway: ${getErrorMessage(err)}`);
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
