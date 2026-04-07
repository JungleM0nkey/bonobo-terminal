/**
 * Argument recovery for garbled tool calls from small LLMs.
 *
 * When models (especially Qwen3.5 with XML tool calling) emit malformed
 * arguments, the stream interceptor falls back to { _raw: "..." }.
 * Sometimes the JSON parses but with corrupted keys ("url\n" instead of "url").
 *
 * This module extracts usable parameters from the wreckage using tool-specific
 * regex patterns. It runs after JSON parse/repair in flushToolCalls().
 */

import { createLogger } from "./logger.js";

const log = createLogger("arg-recovery");

// ── URL patterns ───────────────────────────────────────────────────────────

const YOUTUBE_URL_RE =
  /https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?[^\s"'<>\\]*|shorts\/[^\s"'<>\\]+|playlist\?[^\s"'<>\\]*)|youtu\.be\/[^\s"'<>\\]+)/;

const GENERIC_URL_RE = /https?:\/\/[^\s"'<>\\]+/;

// ── Key cleaning ───────────────────────────────────────────────────────────

/** Pattern matching complete XML tags in values. */
const XML_TAG_RE = /<\/?(parameter|function|tool_call)[^>]*>/g;

/**
 * Fix corrupted JSON keys and values:
 * - Strip whitespace: "url\n" → "url"
 * - Strip XML fragments from keys: "format:mp4</parameter" → "format" (with value "mp4")
 * - Strip XML tags from string values (but NOT _raw — recoverers need it intact)
 * Returns a new object with cleaned keys/values.
 */
function cleanKeys(args: Record<string, unknown>): Record<string, unknown> {
  // Quick scan — skip the full clean pass if nothing needs cleaning
  const entries = Object.entries(args);
  const needsCleaning = entries.some(([k, v]) =>
    /[\n\r\t]/.test(k) || k.includes("<") ||
    (k !== "_raw" && typeof v === "string" && /<\/?(parameter|function|tool_call)/.test(v)),
  );
  if (!needsCleaning) return args;

  const cleaned: Record<string, unknown> = {};
  let modified = false;

  for (const [key, value] of entries) {
    let clean = key.replace(/[\n\r\t]/g, "").trim();

    // Strip XML fragments from keys: everything from first `<` onwards
    // Catches both complete tags (</parameter>) and incomplete ones (</parameter without >)
    if (clean.includes("<")) {
      const xmlClean = clean.replace(/<.*$/g, "").trim();
      if (xmlClean !== clean) {
        clean = xmlClean;
        modified = true;
        // If key had "name:value" embedded (e.g., "format:mp4"), extract the value
        const colonIdx = clean.indexOf(":");
        if (colonIdx > 0) {
          const embeddedKey = clean.slice(0, colonIdx);
          const embeddedVal = clean.slice(colonIdx + 1);
          if (embeddedVal && embeddedVal.length < 100) {
            cleaned[embeddedKey] = embeddedVal;
            continue;
          }
        }
      }
    }
    if (clean !== key) modified = true;

    // Strip XML tags from string values — but NOT the _raw field
    // (recoverers need raw XML intact for pattern matching)
    let cleanedValue = value;
    if (key !== "_raw" && typeof value === "string" && /<\/?(parameter|function|tool_call)/.test(value)) {
      cleanedValue = value.replace(XML_TAG_RE, "").trim();
      modified = true;
    }

    if (clean) cleaned[clean] = cleanedValue;
  }

  return modified ? cleaned : args;
}

// ── Tool-specific extractors ───────────────────────────────────────────────

function recoverDownloadYoutube(raw: string): Record<string, unknown> | null {
  const urlMatch = raw.match(YOUTUBE_URL_RE);
  if (!urlMatch) return null;

  // Try to detect audio-only format requests
  const isAudio = /audio|mp3|music only/i.test(raw);

  return { url: urlMatch[0], format: isAudio ? "audio" : "video" };
}

function recoverExecCommand(raw: string): Record<string, unknown> | null {
  // Try extracting command from various garbled formats:
  // {"command":"ls -la"} — truncated JSON
  // <parameter=command>\nls -la\n</parameter> — leaked XML
  // "command": "ls -la" — partial JSON

  // Pattern 1: JSON-like "command":"value" or command":"value"
  const jsonMatch = raw.match(/command["']?\s*:\s*["']([^"']+)/);
  if (jsonMatch) return { command: jsonMatch[1] };

  // Pattern 2: XML parameter value
  const xmlMatch = raw.match(/<parameter=command>\n?([\s\S]*?)\n?<\/parameter>/);
  if (xmlMatch) return { command: xmlMatch[1].trim() };

  return null;
}

function recoverWebScrape(raw: string): Record<string, unknown> | null {
  const urlMatch = raw.match(GENERIC_URL_RE);
  if (!urlMatch) return null;
  return { url: urlMatch[0] };
}

function recoverSshRun(raw: string): Record<string, unknown> | null {
  // Extract connection_id and command from garbled args
  const connMatch = raw.match(/connection_id["']?\s*:\s*["']([^"'\n<]+)/);
  const cmdMatch = raw.match(/command["']?\s*:\s*["']([^"'\n<]+)/);

  if (connMatch || cmdMatch) {
    const result: Record<string, unknown> = {};
    if (connMatch) result.connection_id = connMatch[1].trim();
    if (cmdMatch) result.command = cmdMatch[1].trim();
    return result;
  }
  return null;
}

function recoverSearchMemory(raw: string): Record<string, unknown> | null {
  // Extract query from JSON or plain text
  const queryMatch = raw.match(/["']?query["']?\s*:\s*["']([^"']+)/);
  if (queryMatch) return { query: queryMatch[1].trim() };

  // Plain text as query
  const text = raw.replace(/<\/?(parameter|function|tool_call)[^>]*>/g, "").trim();
  if (text.length > 2) return { query: text };
  return null;
}

/** Recover tools that have a primary "query" or "pattern" parameter. */
function recoverQueryTool(raw: string): Record<string, unknown> | null {
  // Try JSON "query" or "pattern" keys
  const queryMatch = raw.match(/["']?(?:query|pattern)["']?\s*:\s*["']([^"']+)/);
  if (queryMatch) return { query: queryMatch[1].trim() };

  // Try JSON "path" key (for find_files)
  const pathMatch = raw.match(/["']?path["']?\s*:\s*["']([^"']+)/);
  if (pathMatch) return { path: pathMatch[1].trim() };

  // Plain text as query
  const text = raw.replace(/<\/?(parameter|function|tool_call)[^>]*>/g, "").trim();
  if (text.length > 2 && text.length < 200) return { query: text };
  return null;
}

function recoverSaveMemory(raw: string): Record<string, unknown> | null {
  // Pattern 1: JSON with "content" key
  const contentMatch = raw.match(/["']?content["']?\s*:\s*["']([^"']+)/);
  if (contentMatch) {
    const result: Record<string, unknown> = { content: contentMatch[1].trim() };
    // Try to extract tags array
    const tagsMatch = raw.match(/["']?tags["']?\s*:\s*\[([^\]]+)\]/);
    if (tagsMatch) {
      result.tags = tagsMatch[1]
        .split(",")
        .map((t) => t.replace(/["'\s]/g, "").trim())
        .filter(Boolean);
    }
    return result;
  }

  // Pattern 2: Plain text content (model just put the text directly)
  const text = raw.replace(/<\/?(parameter|function|tool_call)[^>]*>/g, "").trim();
  if (text.length > 5) {
    return { content: text };
  }

  return null;
}

// ── Registry ───────────────────────────────────────────────────────────────

const TOOL_RECOVERERS: Record<
  string,
  (raw: string) => Record<string, unknown> | null
> = {
  download_youtube: recoverDownloadYoutube,
  exec_command: recoverExecCommand,
  bash: recoverExecCommand,
  execute_command: recoverExecCommand,
  run_command: recoverExecCommand,
  web_scrape: recoverWebScrape,
  web_crawl: recoverWebScrape,
  internet_search: recoverWebScrape,
  ssh_run: recoverSshRun,
  save_memory: recoverSaveMemory,
  search_memory: recoverSearchMemory,
  find_files: recoverQueryTool,
  search_code: recoverQueryTool,
  search_code_structural: recoverQueryTool,
  search_knowledge: recoverQueryTool,
};

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Attempt to recover usable arguments from garbled tool call data.
 *
 * Handles two cases:
 * 1. Corrupted keys ("url\n" → "url") — cleans and returns
 * 2. Unparseable JSON (_raw present) — extracts values using tool-specific patterns
 *
 * Returns the original args if no recovery was possible.
 */
export function recoverArgs(
  toolName: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  // Step 1: Clean corrupted keys and XML-contaminated values
  const cleaned = cleanKeys(args);

  // Step 1b: If key cleaning extracted embedded values (e.g., "format:mp4" → format=mp4),
  // check if the tool's expected params are now present. Also scan all string values
  // for embedded URLs or data that should be in other fields.
  if (!cleaned._raw) {
    // Check for JSON-like keys: when the model puts the entire JSON object as the
    // parameter name in XML (e.g., <parameter={"content":"...","tags":[...]}>),
    // it ends up as a key like `{ "content": "..." }` with empty value.
    const keys = Object.keys(cleaned);
    // Look for keys that contain embedded data: JSON objects, long text that
    // should be a value, etc. The model sometimes puts parameter values as
    // the XML parameter name (e.g., <parameter={"content":"..."}>).
    const recoverer = TOOL_RECOVERERS[toolName];
    if (recoverer) {
      for (const k of keys) {
        // Skip normal-looking parameter names (short, no spaces/braces)
        if (k.length < 20 && !/[{[\s]/.test(k)) continue;
        const recovered = recoverer(k);
        if (recovered && Object.keys(recovered).length > 0) {
          log.warn(
            `Recovered args for "${toolName}" from garbled key: ${JSON.stringify(recovered)}`,
          );
          return recovered;
        }
      }
    }

    // For URL-based tools, scan all values for a URL if "url" key is missing
    if (!cleaned.url && (toolName === "download_youtube" || toolName === "web_scrape" || toolName === "web_crawl")) {
      const allValues = Object.values(cleaned).filter((v): v is string => typeof v === "string").join(" ");
      const urlRe = toolName === "download_youtube" ? YOUTUBE_URL_RE : GENERIC_URL_RE;
      const urlMatch = allValues.match(urlRe);
      if (urlMatch) {
        cleaned.url = urlMatch[0];
        log.warn(`Recovered url from garbled args for "${toolName}": ${urlMatch[0]}`);
      }
    }
    return cleaned;
  }

  // Step 2: Tool-specific extraction from _raw
  const raw = String(cleaned._raw);
  const recoverer = TOOL_RECOVERERS[toolName];

  if (recoverer) {
    const recovered = recoverer(raw);
    if (recovered && Object.keys(recovered).length > 0) {
      log.warn(
        `Recovered args for "${toolName}": _raw → ${JSON.stringify(recovered)}`,
      );
      return recovered;
    }
  }

  // Step 3: Generic URL extraction for any tool
  const urlMatch = raw.match(GENERIC_URL_RE);
  if (urlMatch) {
    log.warn(
      `Generic URL recovery for "${toolName}": ${urlMatch[0]}`,
    );
    return { ...cleaned, url: urlMatch[0] };
  }

  return cleaned;
}
