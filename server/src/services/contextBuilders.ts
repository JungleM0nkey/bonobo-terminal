/**
 * contextBuilders.ts
 *
 * Standalone helper functions that build specific context sections for
 * injection into the system prompt. Extracted from orchestrationPrep.ts
 * to keep the main orchestration setup focused on preset resolution,
 * tool selection, and message assembly.
 *
 * Exports:
 *   - buildSSHContextSection()      — detect + format SSH session context from terminal scrollback
 *   - buildTerminalContextSection()  — extract recent terminal output for the LLM
 *   - buildMemoryContextSection()    — search Qdrant for relevant past memories
 */

import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { detectSSHSessions, buildSSHContext } from "./ssh/sshDetector.js";
import { memoryService } from "./knowledge/memoryService.js";

const log = createLogger("context-builders");

// ---------------------------------------------------------------------------
// Regex patterns for context gating
// ---------------------------------------------------------------------------

/** Keywords that indicate the user is asking about SSH / remote hosts.
 *  Includes known host aliases so "audit melmbox" triggers SSH context. */
import { getSshHostAliases } from "./tools/toolRouter.js";

function buildSshContextPattern(): RegExp {
  const base = "\\b(ssh|remote|server|deploy|tunnel|scp|sftp)\\b";
  const aliases = getSshHostAliases();
  if (aliases.length === 0) return new RegExp(base, "i");
  const escaped = aliases.map(h => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`${base}|\\b(${escaped.join("|")})\\b`, "i");
}

export const SSH_CONTEXT_PATTERN = {
  test(s: string): boolean { return buildSshContextPattern().test(s); },
};

/** Keywords that indicate the user is referencing terminal output. */
export const TERMINAL_CONTEXT_PATTERN = /\b(terminal|stderr|stdout|scrollback|that error|the error|the output|exit code|what it printed|what it said|the result|command output|it failed|what happened|what went wrong|segfault|core dump)\b|^!|\$ /i;

// ---------------------------------------------------------------------------
// SSH context
// ---------------------------------------------------------------------------

/**
 * Build SSH session context from terminal scrollback.
 *
 * Reads PTY scrollback for the conversation, runs SSH session detection,
 * and returns formatted context string (or undefined if no SSH session found
 * or scrollback unavailable).
 */
export function buildSSHContextSection(
  _conversationId: string,
  scrollback: string | undefined,
): string | undefined {
  if (!scrollback) return undefined;

  const sshSession = detectSSHSessions(scrollback);
  if (!sshSession) return undefined;

  return buildSSHContext(sshSession);
}

// ---------------------------------------------------------------------------
// Terminal context
// ---------------------------------------------------------------------------

/**
 * Extract recent terminal output for LLM context.
 *
 * Takes the last 10 lines of scrollback, filters out mirrored AI output,
 * and returns a trimmed string capped at ~500 tokens (1750 chars).
 * Returns undefined when scrollback is empty or too short to be useful.
 */
export function buildTerminalContextSection(
  scrollback: string | undefined,
): string | undefined {
  if (!scrollback) return undefined;

  const recentLines = scrollback.split("\n").slice(-10).join("\n");
  if (!recentLines) return undefined;

  const filtered = recentLines
    .split("\n")
    .filter((l) => !l.includes("AI: exec_command") && !l.includes("──────────────"))
    .join("\n")
    .trim();

  if (!filtered || filtered.length <= 20) return undefined;
  return filtered.slice(0, 1750); // ~500 tokens
}

// ---------------------------------------------------------------------------
// Memory context
// ---------------------------------------------------------------------------

/**
 * Search Qdrant for memories relevant to the user message.
 *
 * Returns a formatted string of relevant memory entries (score > 0.3),
 * or undefined when the memory service is unavailable or nothing matches.
 */
export async function buildMemoryContextSection(
  message: string,
): Promise<string | undefined> {
  try {
    // Exclude KB document chunks and session archives from auto-injection —
    // those are only retrieved intentionally via search_knowledge / search_memory tools.
    const memories = await memoryService.search(message, 5, {
      must_not: [
        { key: "tags", match: { value: "knowledge-base" } },
        { key: "tags", match: { value: "session-archive" } },
      ],
    });
    if (memories.length === 0) return undefined;

    const relevant = memories.filter((m) => m.score > 0.3);
    if (relevant.length === 0) return undefined;

    log.info(`Injected ${relevant.length} relevant memories`);
    return relevant.map((m) => `- ${m.content}`).join("\n");
  } catch (err) {
    // Memory service unavailable — degrade gracefully
    log.debug(`Memory service unreachable, skipping injection: ${getErrorMessage(err)}`);
    return undefined;
  }
}
