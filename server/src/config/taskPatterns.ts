/**
 * Task pattern system — injects task-specific step-by-step guides into the
 * system prompt when tool triggers fire, giving the 9B model reliable guidance
 * for complex multi-tool workflows.
 *
 * Patterns are stored in `server/data/task-patterns.json` and loaded lazily
 * with in-memory caching. Follows the `presetOverrides.ts` storage pattern.
 *
 * Design spec: docs/superpowers/specs/2026-03-30-server-side-context-routing-design.md
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "./paths.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("task-patterns");

const PATTERNS_PATH = join(SERVER_DATA_DIR, "task-patterns.json");

/** Hard cap on total pattern tokens injected per request.
 *  Prevents accidental context overflow when multiple patterns fire.
 *  ~2,100 chars at 3.5 chars/token. */
const MAX_PATTERN_TOKENS = 600;
const CHARS_PER_TOKEN = 3.5;
const MAX_PATTERN_CHARS = Math.floor(MAX_PATTERN_TOKENS * CHARS_PER_TOKEN);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TaskPattern {
  /** Unique identifier. */
  id: string;
  /** Human-readable name shown in telemetry. */
  name: string;
  /** TOOL_TRIGGERS labels that activate this pattern.
   *  When a trigger fires, the pattern is included. */
  triggers: string[];
  /** Optional keyword regex (string form) for patterns that don't map to a
   *  TOOL_TRIGGERS label. Checked against the user message independently.
   *  Allows patterns for always-on tools (e.g. run_code) with no trigger entry. */
  keywords?: string;
  /** Markdown text injected into the system prompt when triggered. */
  prompt: string;
  /** Whether this pattern is active. Defaults to true if omitted. Set false to disable without deleting. */
  enabled?: boolean;
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

let cached: TaskPattern[] | null = null;
let compiledKeywords: Map<string, RegExp> = new Map();

function loadPatterns(): TaskPattern[] {
  if (cached) return cached;
  try {
    if (!existsSync(PATTERNS_PATH)) {
      log.info("No task-patterns.json found — patterns disabled");
      cached = [];
      return cached;
    }
    const raw = readFileSync(PATTERNS_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      log.warn("task-patterns.json is not an array — ignoring");
      cached = [];
      return cached;
    }
    cached = parsed.filter(
      (p: unknown): p is TaskPattern =>
        typeof p === "object" &&
        p !== null &&
        typeof (p as TaskPattern).id === "string" &&
        typeof (p as TaskPattern).name === "string" &&
        typeof (p as TaskPattern).prompt === "string" &&
        Array.isArray((p as TaskPattern).triggers) &&
        (p as TaskPattern).enabled !== false,
    );
    // Pre-compile keyword regexes
    compiledKeywords = new Map();
    for (const p of cached) {
      if (p.keywords) {
        try {
          compiledKeywords.set(p.id, new RegExp(p.keywords, "i"));
        } catch { /* expected: pattern parse failure, skip invalid entry */
          log.warn(`Invalid keyword regex for pattern "${p.id}": ${p.keywords}`);
        }
      }
    }
    log.info(`Loaded ${cached.length} task patterns`);
    return cached;
  } catch (err) {
    log.warn(`Failed to load task-patterns.json: ${err}`);
    cached = [];
    return cached;
  }
}

/** Force reload on next access (called if patterns are edited at runtime). */
export function invalidatePatternCache(): void {
  cached = null;
  compiledKeywords = new Map();
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/**
 * Find patterns that match the current request based on fired tool triggers
 * and/or keyword patterns in the user message.
 *
 * Returns an array of { id, prompt } for matched patterns, respecting the
 * MAX_PATTERN_TOKENS budget. HIGH priority patterns (video, ssh, browser)
 * are listed first in the JSON file and get priority when the cap is tight.
 */
export function getMatchedPatterns(
  message: string,
  firedTriggers: string[],
): { ids: string[]; prompts: string[] } {
  const patterns = loadPatterns();
  if (patterns.length === 0) return { ids: [], prompts: [] };

  const triggerSet = new Set(firedTriggers);
  const matchedIds: string[] = [];
  const matchedPrompts: string[] = [];
  let totalChars = 0;

  for (const pattern of patterns) {
    // Check trigger-based match
    const triggerMatch = pattern.triggers.some((t) => triggerSet.has(t));

    // Keywords are only checked when NO trigger matched — they serve as
    // fallback activation for patterns with empty triggers (e.g. sandbox-code)
    // or for remote presets that skip TOOL_TRIGGERS entirely.
    let keywordMatch = false;
    if (!triggerMatch && pattern.keywords) {
      const re = compiledKeywords.get(pattern.id);
      if (re) keywordMatch = re.test(message);
    }

    // Suppress keyword-only matches when a code-search trigger fired.
    // Questions like "how does this function work?" fire both the `search`
    // trigger (code search tools) and the web-research keyword regex.
    // The `search` trigger is a stronger signal — honor it and skip the
    // keyword match to avoid wasting ~100-200ms on irrelevant query expansion.
    if (keywordMatch && !triggerMatch && triggerSet.has("search")) {
      keywordMatch = false;
    }

    if (!triggerMatch && !keywordMatch) continue;

    // Enforce token cap — priority order (HIGH patterns first in JSON), so
    // we break rather than skip to try smaller patterns later.
    if (totalChars + pattern.prompt.length > MAX_PATTERN_CHARS) {
      if (totalChars === 0) {
        // First pattern exceeds cap — include it truncated rather than nothing
        matchedIds.push(pattern.id);
        const truncated = pattern.prompt.slice(0, MAX_PATTERN_CHARS);
        const lastNewline = truncated.lastIndexOf("\n");
        matchedPrompts.push(lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated);
        totalChars = MAX_PATTERN_CHARS;
      }
      break;
    }

    matchedIds.push(pattern.id);
    matchedPrompts.push(pattern.prompt);
    totalChars += pattern.prompt.length;
  }

  return { ids: matchedIds, prompts: matchedPrompts };
}
