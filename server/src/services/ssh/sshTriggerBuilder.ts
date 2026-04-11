import type { ToolDefinition } from "../../types/index.js";
import { sshConfigParser } from "./sshConfigParser.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("ssh-trigger-builder");

// ---------------------------------------------------------------------------
// SSH trigger pattern construction
// ---------------------------------------------------------------------------

/** Base SSH trigger pattern -- always present. */
const SSH_BASE_PATTERN =
  /\bssh\b|\bscp\b|\bsftp\b|remote\s+(host|server|machine|box)|ssh\s+(into|to|connect)|tunnel\s+port|\bdeploy\s+(to|on|via)\b|\binfrastructure\b/i;

/** Cached host aliases from ~/.ssh/config, used to dynamically extend SSH triggers. */
let sshHostAliases: string[] = [];

/**
 * Build the SSH trigger regex, combining the base pattern with known host aliases.
 * Host aliases are word-boundary matched to avoid false positives.
 */
export function buildSshPattern(): RegExp {
  if (sshHostAliases.length === 0) return SSH_BASE_PATTERN;
  // Escape aliases for regex safety, add word boundaries
  const escaped = sshHostAliases.map(h => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const hostAlt = escaped.map(h => `\\b${h}\\b`).join("|");
  return new RegExp(`${SSH_BASE_PATTERN.source}|${hostAlt}`, "i");
}

/**
 * Initialize dynamic SSH host aliases from ~/.ssh/config.
 * Called at server startup. Filters out overly generic aliases (single char,
 * common words) that would cause false trigger matches.
 *
 * @param toolTriggers - Reference to the TOOL_TRIGGERS array so the SSH
 *   trigger pattern can be updated in place after loading aliases.
 */
export async function initSshHostTriggers(
  toolTriggers: Array<{ label: string; pattern: RegExp; tools: ToolDefinition[] }>,
): Promise<void> {
  try {
    const hosts = await sshConfigParser.listHosts();
    // Filter out aliases that are too generic for keyword matching
    const GENERIC = new Set(["localhost", "server", "host", "default", "dev", "prod", "staging", "test", "switch", "gateway", "proxy", "backup", "master", "slave", "node"]);
    sshHostAliases = hosts.filter(h =>
      h.length >= 3 &&
      !GENERIC.has(h.toLowerCase()) &&
      !/[*?]/.test(h) &&
      !/^\d+\.\d+\.\d+\.\d+$/.test(h), // skip bare IPs -- not useful as trigger keywords
    );
    if (sshHostAliases.length > 0) {
      // Update the SSH trigger pattern in place
      const sshTrigger = toolTriggers.find(t => t.label === "ssh");
      if (sshTrigger) sshTrigger.pattern = buildSshPattern();
      log.info(`SSH host aliases loaded: ${sshHostAliases.join(", ")}`);
    }
  } catch {
    // Non-fatal -- SSH triggers still work with base keywords
    log.info("Could not load SSH host aliases from ~/.ssh/config");
  }
}

/** Get the currently loaded SSH host aliases (for task pattern injection). */
export function getSshHostAliases(): string[] {
  return sshHostAliases;
}
