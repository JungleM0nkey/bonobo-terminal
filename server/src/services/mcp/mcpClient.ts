/**
 * MCP Client Service — multi-server connection manager.
 *
 * Connects to MCP servers as a CLIENT, discovers their tools, and calls them.
 * Supports SSE (legacy + StreamableHTTP) and stdio transports.
 *
 * Connection lifecycle (transport creation, reconnection, teardown) is
 * delegated to McpConnectionManager. This module owns tool discovery,
 * tool execution, caching, and the public API surface.
 */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import type { ToolAnnotations } from "../../types/index.js";
import { McpConnectionManager } from "./mcpConnectionManager.js";
import { emitKnowledgeMapChanged } from "../knowledgeMapEvents.js";

const log = createLogger("mcp");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface McpServerConfig {
  name: string;
  transport: "sse" | "stdio" | "streamable-http";
  /** URL for SSE / StreamableHTTP transport */
  url?: string;
  /** Executable for stdio transport */
  command?: string;
  /** Arguments for stdio transport */
  args?: string[];
  /** Extra environment variables for stdio transport */
  env?: Record<string, string>;
  /** Working directory for stdio transport */
  cwd?: string;
  /** Set to false to skip this server during batch connect. Default true. */
  enabled?: boolean;
  /** Attempt to reconnect on disconnect. Default false. */
  autoReconnect?: boolean;
  /** Maximum number of reconnect attempts. Default 3. */
  maxReconnectAttempts?: number;
  /**
   * When true, the server's MCP ToolAnnotations may LOWER the runtime risk tier
   * (e.g. readOnlyHint:true → "read" instead of the platform default "execute").
   * When false or undefined (and no transport-derived default fires), annotations
   * can only ESCALATE the tier (destructiveHint:true is always honored).
   *
   * Default: derived from transport via defaultTrust() — `stdio` is trusted,
   * `sse` and `streamable-http` are not. Per-server explicit value overrides.
   */
  trustAnnotations?: boolean;
}

/**
 * Per-transport default for trustAnnotations when McpServerConfig.trustAnnotations
 * is undefined. stdio = locally-installed binary the operator chose to install →
 * trusted by default. sse/streamable-http = network-reachable, often third-party →
 * untrusted by default.
 */
export function defaultTrust(transport: "sse" | "stdio" | "streamable-http"): boolean {
  return transport === "stdio";
}

/**
 * Effective trust level for a server. Explicit config wins over transport default.
 */
export function effectiveTrust(config: McpServerConfig): boolean {
  return config.trustAnnotations ?? defaultTrust(config.transport);
}

export interface McpToolInfo {
  /** Qualified name: serverName.toolName */
  qualifiedName: string;
  /** Raw tool name on the server */
  name: string;
  /** Which server owns this tool */
  serverName: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  /** Human-friendly display name from MCP server (optional per MCP spec). */
  title?: string;
  /**
   * MCP-spec ToolAnnotations from the server. May contain readOnlyHint,
   * destructiveHint, idempotentHint, openWorldHint, plus any future
   * vocabulary additions (the index signature on ToolAnnotations is open
   * by design). Trust applied separately at the resolver layer — see
   * services/mcp/mcpAnnotationTier.ts.
   */
  annotations?: ToolAnnotations;
}

export interface McpToolCallResult {
  content: Array<{ type: string; text?: string; [key: string]: unknown }>;
  isError?: boolean;
}

// ---------------------------------------------------------------------------
// Connection entry kept per server
// ---------------------------------------------------------------------------

interface ServerEntry {
  client: Client;
  transport: Transport;
  config: McpServerConfig;
  /** Cached tool list (refreshed on connect and on-demand). */
  tools: McpToolInfo[];
  reconnectAttempts: number;
}

// ---------------------------------------------------------------------------
// McpClientService
// ---------------------------------------------------------------------------

export class McpClientService {
  private servers = new Map<string, ServerEntry>();
  private connMgr = new McpConnectionManager();

  constructor() {
    // When the connection manager reports a permanent disconnect, remove
    // the stale server entry (if still present).
    this.connMgr.onDisconnect = (serverName) => {
      this.servers.delete(serverName);
      emitKnowledgeMapChanged();
    };

    // When auto-reconnect succeeds, re-populate the server entry with the
    // fresh client/transport and re-discover tools.
    this.connMgr.onReconnectSuccess = async (serverName, result, config) => {
      const tools = await this.fetchTools(result.client, serverName);

      this.servers.set(serverName, {
        client: result.client,
        transport: result.transport,
        config,
        tools,
        reconnectAttempts: 0,
      });

      log.info(
        `reconnected to "${serverName}" — ${tools.length} tool(s) discovered`,
      );
      emitKnowledgeMapChanged();
    };
  }

  // -----------------------------------------------------------------------
  // Connection lifecycle
  // -----------------------------------------------------------------------

  /**
   * Connect to an MCP server and discover its tools.
   * Throws on invalid config or if the server is unreachable.
   */
  async connect(config: McpServerConfig): Promise<void> {
    // Validation is done inside connMgr.establish(), but we need to
    // disconnect any existing connection first.
    this.connMgr.validateConfig(config);

    if (this.servers.has(config.name)) {
      await this.disconnect(config.name);
    }

    const { client, transport } = await this.connMgr.establish(config);

    // Discover tools eagerly so callers can list them synchronously.
    const tools = await this.fetchTools(client, config.name);

    this.servers.set(config.name, {
      client,
      transport,
      config,
      tools,
      reconnectAttempts: 0,
    });

    log.info(
      `connected to "${config.name}" — ${tools.length} tool(s) discovered`,
    );
    emitKnowledgeMapChanged();
  }

  /**
   * Disconnect a single server. No-op if not connected.
   */
  async disconnect(serverName: string): Promise<void> {
    const entry = this.servers.get(serverName);
    if (!entry) return;

    this.servers.delete(serverName);

    await this.connMgr.teardown(serverName, entry.transport);

    log.info(`disconnected from "${serverName}"`);
    emitKnowledgeMapChanged();
  }

  /**
   * Disconnect from all servers.
   */
  async disconnectAll(): Promise<void> {
    const names = [...this.servers.keys()];
    await Promise.allSettled(names.map((n) => this.disconnect(n)));
  }

  // -----------------------------------------------------------------------
  // Tool discovery
  // -----------------------------------------------------------------------

  /**
   * List tools from a specific server, or from all connected servers.
   * Returns a flat array of McpToolInfo with qualified names.
   */
  async listTools(serverName?: string): Promise<McpToolInfo[]> {
    if (serverName !== undefined) {
      const entry = this.getEntry(serverName);
      // Refresh from server on explicit request.
      entry.tools = await this.fetchTools(entry.client, serverName);
      return entry.tools;
    }

    // All servers.
    const results: McpToolInfo[] = [];
    for (const [name, entry] of this.servers) {
      try {
        entry.tools = await this.fetchTools(entry.client, name);
        results.push(...entry.tools);
      } catch (err) {
        log.error(
          `failed to list tools for "${name}": ${getErrorMessage(err)}`,
        );
      }
    }
    return results;
  }

  // -----------------------------------------------------------------------
  // Tool execution
  // -----------------------------------------------------------------------

  /** Default timeout for MCP tool calls (60s). Prevents indefinite hangs
   *  when an MCP server (e.g. Crawl4AI scraping a slow page) never responds. */
  private static TOOL_CALL_TIMEOUT_MS = 60_000;

  /** Timeout for tool discovery (30s). Prevents indefinite hangs when an
   *  MCP server is partially reachable and never completes listTools(). */
  private static FETCH_TOOLS_TIMEOUT_MS = 30_000;

  /**
   * Call a tool on a specific server.
   */
  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<McpToolCallResult> {
    const entry = this.getEntry(serverName);

    try {
      const result = await Promise.race([
        entry.client.callTool({
          name: toolName,
          arguments: args,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`MCP tool call timed out after ${McpClientService.TOOL_CALL_TIMEOUT_MS / 1000}s`)),
            McpClientService.TOOL_CALL_TIMEOUT_MS,
          ),
        ),
      ]);

      // Normalize the SDK's union return type into our simplified shape.
      if ("content" in result && Array.isArray(result.content)) {
        return {
          content: result.content as McpToolCallResult["content"],
          isError: (result as { isError?: boolean }).isError,
        };
      }

      // CompatibilityCallToolResult path — wrap raw toolResult.
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              (result as { toolResult?: unknown }).toolResult,
            ),
          },
        ],
        isError: false,
      };
    } catch (err) {
      throw new Error(
        `MCP tool call "${serverName}.${toolName}" failed: ${getErrorMessage(err)}`,
      );
    }
  }

  // -----------------------------------------------------------------------
  // Introspection
  // -----------------------------------------------------------------------

  /**
   * Return names of all connected servers.
   */
  getConnectedServers(): string[] {
    return [...this.servers.keys()];
  }

  /**
   * Check whether a server is currently connected.
   */
  isConnected(serverName: string): boolean {
    return this.servers.has(serverName);
  }

  /**
   * Return the config for a connected server, or all connected servers.
   * Safe to expose: strips internal fields, returns only name/transport/url.
   */
  getServerConfigs(serverName?: string): Array<Pick<McpServerConfig, "name" | "transport" | "url">> {
    if (serverName !== undefined) {
      const entry = this.servers.get(serverName);
      if (!entry) return [];
      const { name, transport, url } = entry.config;
      return [{ name, transport, url }];
    }
    return [...this.servers.values()].map(({ config }) => ({
      name: config.name,
      transport: config.transport,
      url: config.url,
    }));
  }

  /**
   * Return the cached tool list without making a network call.
   * Useful for building system prompts quickly.
   */
  getCachedTools(serverName?: string): McpToolInfo[] {
    if (serverName !== undefined) {
      const entry = this.servers.get(serverName);
      return entry ? [...entry.tools] : [];
    }

    const all: McpToolInfo[] = [];
    for (const entry of this.servers.values()) {
      all.push(...entry.tools);
    }
    return all;
  }

  /**
   * Returns the effective trustAnnotations value for the named server, computing
   * the transport-derived default when no explicit config value is set. Returns
   * false for servers not currently connected (defensive — ambiguity → no trust).
   */
  isServerTrusted(serverName: string): boolean {
    const entry = this.servers.get(serverName);
    if (!entry) return false;
    return effectiveTrust(entry.config);
  }

  // -----------------------------------------------------------------------
  // Private helpers
  // -----------------------------------------------------------------------

  /** Query the server for its tool list and map to McpToolInfo[].
   *  Races against a 30s timeout to prevent indefinite hangs on
   *  partially reachable servers. Returns [] on timeout (graceful degradation). */
  private async fetchTools(
    client: Client,
    serverName: string,
  ): Promise<McpToolInfo[]> {
    let response: Awaited<ReturnType<Client["listTools"]>>;
    try {
      response = await Promise.race([
        client.listTools(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`fetchTools timed out after ${McpClientService.FETCH_TOOLS_TIMEOUT_MS / 1000}s`)),
            McpClientService.FETCH_TOOLS_TIMEOUT_MS,
          ),
        ),
      ]);
    } catch (err) {
      log.warn(`fetchTools for "${serverName}" failed: ${getErrorMessage(err)} -- returning empty tool list`);
      return [];
    }
    return mapToolsResponse(serverName, response as never);
  }

  /** Look up a connected server or throw. */
  private getEntry(serverName: string): ServerEntry {
    const entry = this.servers.get(serverName);
    if (!entry) {
      throw new Error(
        `MCP server "${serverName}" is not connected. Connected servers: [${this.getConnectedServers().join(", ")}]`,
      );
    }
    return entry;
  }
}

// ---------------------------------------------------------------------------
// Pure mapping helper (exported for testability)
// ---------------------------------------------------------------------------

/**
 * Pure mapping from MCP SDK ListToolsResult to our McpToolInfo[].
 * Extracted from fetchTools() so the mapping is testable without a live
 * MCP connection.
 *
 * @param serverName - The server label these tools belong to (used for qualifiedName prefix).
 *                     Expected to be a validated non-empty identifier without dots
 *                     (config validation ensures this); a dotted serverName would
 *                     produce an ambiguous `qualifiedName` like `"foo.bar.tool"`.
 * @param response - The raw SDK response. Only `response.tools[]` is consumed.
 */
export function mapToolsResponse(
  serverName: string,
  response: { tools: Array<{ name: string; description?: string; inputSchema: unknown; title?: string; annotations?: ToolAnnotations }> },
): McpToolInfo[] {
  return response.tools.map((t) => ({
    qualifiedName: `${serverName}.${t.name}`,
    name: t.name,
    serverName,
    description: t.description,
    inputSchema: t.inputSchema as Record<string, unknown>,
    title: t.title,
    annotations: t.annotations,
  }));
}

// ---------------------------------------------------------------------------
// Singleton export
// ---------------------------------------------------------------------------

export const mcpClient = new McpClientService();
