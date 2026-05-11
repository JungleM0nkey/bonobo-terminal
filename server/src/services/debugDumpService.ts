/**
 * debugDumpService.ts
 *
 * Assembles and persists debug dumps for a conversation. Gathers telemetry,
 * session state, llama config, MCP server info, and frontend messages into
 * a single JSON file under server/dumps/. The file is registered with the
 * download coordinator so it appears in the Downloads tab.
 */

import { mkdir, writeFile } from "fs/promises";
import { resolve } from "path";
import { getTelemetry, snapshotForExport } from "./telemetryCollector.js";
import { getSessionState } from "./sessionState.js";
import { llamaManager } from "./llama/index.js";
import { findPreset, isNativeToolCalling } from "../config/modelPresets.js";
import { mcpClient } from "./mcp/mcpClient.js";
import { DUMPS_DIR } from "../config/paths.js";
import { downloadCoordinator } from "./downloadCoordinator/index.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("debug-dump");

// ---------------------------------------------------------------------------
// Message sanitization — strip bloat, keep debugging signal
// ---------------------------------------------------------------------------

const DUMP_TOOL_RESULT_LIMIT = 500;
const DUMP_THINKING_LIMIT = 1000;

/** Replace data:image base64 URLs with a size placeholder. */
function stripBase64Images(content: unknown): unknown {
  if (typeof content === "string") {
    return content.replace(
      /data:image\/([\w+]+);base64,[A-Za-z0-9+/=]+/g,
      (match, format) => {
        const sizeKB = Math.round((match.length * 3) / 4 / 1024);
        return `[base64 image: ~${sizeKB}KB, image/${format}]`;
      },
    );
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (part && typeof part === "object" && part.type === "image_url" && part.image_url?.url) {
        const url = part.image_url.url as string;
        if (url.startsWith("data:image/")) {
          const match = url.match(/^data:image\/([\w+]+);base64,/);
          const format = match?.[1] ?? "unknown";
          const sizeKB = Math.round((url.length * 3) / 4 / 1024);
          return { ...part, image_url: { url: `[base64 image: ~${sizeKB}KB, image/${format}]` } };
        }
      }
      return part;
    });
  }
  return content;
}

/** Truncate a string with a suffix showing how much was cut. */
function truncateWithSuffix(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.length - limit;
  return text.slice(0, limit) + `\n[... truncated ${cut.toLocaleString()} chars]`;
}

/** Sanitize messages for dump export — reduce bloat while preserving debugging signal. */
export function sanitizeMessagesForDump(messages: unknown[]): unknown[] {
  return messages.map((msg) => {
    const m = msg as Record<string, unknown>;
    const out = { ...m };

    // Strip base64 images from content
    if (out.content) out.content = stripBase64Images(out.content);

    // Truncate thinking text
    if (typeof out.thinking === "string" && out.thinking.length > DUMP_THINKING_LIMIT) {
      out.thinking = truncateWithSuffix(out.thinking, DUMP_THINKING_LIMIT);
    }

    // Truncate inline tool call results
    if (Array.isArray(out.inlineToolCalls)) {
      out.inlineToolCalls = (out.inlineToolCalls as Record<string, unknown>[]).map((tc) => {
        if (typeof tc.result === "string" && tc.result.length > DUMP_TOOL_RESULT_LIMIT) {
          return { ...tc, result: truncateWithSuffix(tc.result, DUMP_TOOL_RESULT_LIMIT) };
        }
        return tc;
      });
    }

    return out;
  });
}

// ---------------------------------------------------------------------------
// Debug dump creation
// ---------------------------------------------------------------------------

export interface DebugDumpResult {
  downloadId: string;
  filename: string;
  path: string;
  totalBytes: number;
}

/**
 * Assemble a debug dump for the given conversation, write it to disk,
 * and register it with the download manager.
 *
 * @param convId       Conversation ID (already validated by caller)
 * @param messages     Optional frontend messages array
 */
export async function createDebugDump(
  convId: string,
  messages: unknown[],
): Promise<DebugDumpResult> {
  const messageCount = messages.length;
  let firstMessageAt: string | null = null;
  let lastMessageAt: string | null = null;
  if (messageCount > 0) {
    const first = (messages[0] as Record<string, unknown>)?.timestamp;
    const last = (messages[messages.length - 1] as Record<string, unknown>)?.timestamp;
    if (first) firstMessageAt = new Date(first as number).toISOString();
    if (last) lastMessageAt = new Date(last as number).toISOString();
  }

  const requests = getTelemetry(convId).map(snapshotForExport);
  const session = getSessionState(convId);
  const config = llamaManager.getConfig();
  const preset = config.activePresetId ? findPreset(config.activePresetId) : null;

  const mcpServers = mcpClient.getCachedTools()
    .map((t) => t.serverName)
    .filter((v, i, a) => a.indexOf(v) === i);

  const dump = {
    version: 1,
    exportedAt: new Date().toISOString(),
    conversation: {
      id: convId,
      messageCount,
      firstMessageAt,
      lastMessageAt,
    },
    sessionState: session.serialize() ?? null,
    requests,
    config: {
      presetId: preset?.id ?? config.activePresetId ?? "none",
      presetLabel: preset?.label ?? "unknown",
      remote: !!preset?.remote,
      nativeToolCalling: preset ? isNativeToolCalling(preset) : false,
      contextSize: preset?.contextSize ?? 8192,
      llamaStatus: llamaManager.status,
      llamaPid: llamaManager.pid,
      mcpServersConnected: mcpServers,
    },
    messages: sanitizeMessagesForDump(messages),
  };

  // Write to server/dumps/
  await mkdir(DUMPS_DIR, { recursive: true });
  const filename = `dump-${convId.slice(0, 8)}-${Date.now()}.json`;
  const destPath = resolve(DUMPS_DIR, filename);
  const content = JSON.stringify(dump, null, 2);
  await writeFile(destPath, content, "utf-8");

  // Register in Downloads tab
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const dlEntry = downloadCoordinator.registerCompleted({
    url: `debug-dump://${convId}`,
    filename,
    destPath,
    totalBytes,
  });

  log.info(`Debug dump saved: ${filename} (${requests.length} requests, ${messageCount} messages)`, convId);

  return { downloadId: dlEntry.id, filename, path: destPath, totalBytes };
}
