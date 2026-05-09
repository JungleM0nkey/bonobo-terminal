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
import type { TerminalBlock } from "./ptyManager.js";
import { stripAnsi } from "../utils/osc633.js";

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
 * Extract recent terminal activity for LLM context, formatted as structured
 * blocks rather than raw scrollback.
 *
 * Each non-approval block becomes a section with command, exit code, output
 * (ANSI-stripped, truncated head+tail). Total output is capped at ~500 tokens
 * (1750 chars). Returns undefined when there's nothing useful to include.
 */
export function buildTerminalContextSection(
  blocks: TerminalBlock[] | undefined,
): string | undefined {
  if (!blocks || blocks.length === 0) return undefined;

  const useful = blocks.filter((b) => b.kind !== "approval");
  if (useful.length === 0) return undefined;

  const sections: string[] = [];
  let totalChars = 0;
  const HARD_CAP = 1750;
  const PER_BLOCK_OUTPUT = 400;

  for (const b of useful) {
    if (totalChars >= HARD_CAP) break;

    const header =
      b.kind === "tool"
        ? `[${b.toolName ?? "tool"}] $ ${b.command ?? ""}`
        : `$ ${b.command ?? ""}`;
    const exit = b.exitCode === undefined ? "" : ` (exit ${b.exitCode})`;
    const cwd = b.cwd ? ` cwd=${b.cwd}` : "";
    const output = stripAnsi(b.output).trim();
    const trimmedOutput =
      output.length > PER_BLOCK_OUTPUT
        ? output.slice(0, Math.floor(PER_BLOCK_OUTPUT * 0.6)) +
          "\n... [truncated] ...\n" +
          output.slice(-Math.floor(PER_BLOCK_OUTPUT * 0.4))
        : output;

    const section = `${header}${exit}${cwd}\n${trimmedOutput}`.trim();
    sections.push(section);
    totalChars += section.length + 2; // +2 for the joiner
  }

  if (sections.length === 0) return undefined;
  return sections.join("\n\n").slice(0, HARD_CAP);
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
    const memories = await memoryService.search(message, 5, { types: ["fact"] });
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
