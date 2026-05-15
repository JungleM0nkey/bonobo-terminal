// In-memory cache for the disabled MCP-tools set. Read on the hot tool-injection
// path (`getMcpTools` in mcpToolAdapter). Invalidated on every PUT
// /api/mcp/tools-state.
//
// Semantic: mcp-tools-disabled.json's `disabled` array is the EXPLICIT DISABLED
// LIST. Each entry is "<serverName>::<toolName>" (the same composite key the
// adapter emits for the LLM tool list). Empty = all MCP tools enabled.
//
// Mirrors builtinToolState.ts; see that file for the analogous built-in flow.

import { join } from "node:path";
import { loadJson } from "../utils/jsonFileStore.js";
import { SERVER_DATA_DIR } from "./paths.js";

/** Single source of truth for the on-disk path. Re-exported so the route
 *  handler doesn't have to derive the same `join(...)` twice — keeps the
 *  filename change a one-line edit. */
export const MCP_TOOLS_PATH = join(SERVER_DATA_DIR, "mcp-tools-disabled.json");

let disabledCache: Set<string> | null = null;

export function disabledKey(serverName: string, toolName: string): string {
  return `${serverName}::${toolName}`;
}

export function getDisabledMcpTools(): Set<string> {
  if (!disabledCache) reloadDisabledMcpTools();
  return disabledCache!;
}

export function isMcpToolDisabled(serverName: string, toolName: string): boolean {
  return getDisabledMcpTools().has(disabledKey(serverName, toolName));
}

export function reloadDisabledMcpTools(): void {
  const data = loadJson<{ disabled: string[] }>(MCP_TOOLS_PATH, { disabled: [] });
  disabledCache = new Set(data.disabled);
}

/** TEST-ONLY. Reset the module-global cache between test cases. */
export function __resetMcpToolDisabledCacheForTests(): void {
  disabledCache = null;
}
