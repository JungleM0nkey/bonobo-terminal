/**
 * Default MCP server configurations.
 *
 * Thin re-export layer on top of mcpServersStore.
 * Exports the raw merged list (DEFAULT_MCP_SERVERS) for tests, and the
 * filtered runtime list (MCP_SERVERS) for server startup.
 */

export {
  getMcpServers,
  getAllMcpServerEntries,
  upsertServerOverride,
  patchServerOverride,
  removeServerOverride,
  isBuiltIn,
  isOverridden,
  type McpServerEntry,
} from "./mcpServersStore.js";

import { getMcpServers, getAllMcpServerEntries } from "./mcpServersStore.js";
import type { McpServerConfig } from "../services/mcp/mcpClient.js";

/** Raw merged server list — exported for test compatibility. */
export const DEFAULT_MCP_SERVERS: McpServerConfig[] = getAllMcpServerEntries();

/** Servers enabled via MCP_ENABLED_SERVERS (runtime startup set). */
export const MCP_SERVERS: McpServerConfig[] = getMcpServers();
