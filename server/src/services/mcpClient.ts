/**
 * MCP Client Service — multi-server connection manager.
 *
 * Connects to MCP servers as a CLIENT, discovers their tools, and calls them.
 * Supports SSE (legacy + StreamableHTTP) and stdio transports.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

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
  private reconnectAttempts = new Map<string, number>();
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // -----------------------------------------------------------------------
  // Connection lifecycle
  // -----------------------------------------------------------------------

  /**
   * Connect to an MCP server and discover its tools.
   * Throws on invalid config or if the server is unreachable.
   */
  async connect(config: McpServerConfig): Promise<void> {
    this.validateConfig(config);

    if (this.servers.has(config.name)) {
      await this.disconnect(config.name);
    }

    const transport = this.createTransport(config);
    const client = new Client(
      { name: "bonobo-terminal", version: "0.1.0" },
      { capabilities: {} },
    );

    // Wire up error / close handlers before connecting so we never miss events.
    // SSE transport fires onerror with SseError whose message may be "SSE error: undefined"
    // when the EventSource onerror event lacks .message (browser-spec Event, not ErrorEvent).
    // Log at debug level to avoid noisy startup spam during reconnect cycles.
    transport.onerror = (err) => {
      const msg = err?.message || String(err) || "unknown error";
      log.debug(`transport error on "${config.name}": ${msg}`);
    };

    transport.onclose = () => {
      log.warn(`transport closed for "${config.name}"`);
      this.handleDisconnect(config.name);
    };

    try {
      await client.connect(transport);

      // Discover tools eagerly so callers can list them synchronously.
      const tools = await this.fetchTools(client, config.name);

      this.servers.set(config.name, {
        client,
        transport,
        config,
        tools,
        reconnectAttempts: 0,
      });

      // Clear reconnect attempts on successful connection
      this.reconnectAttempts.delete(config.name);

      log.info(
        `connected to "${config.name}" — ${tools.length} tool(s) discovered`,
      );
    } catch (err) {
      // Clean up transport on failure — prevent resource leaks and phantom onclose.
      transport.onclose = undefined;
      try { await transport.close(); } catch { /* best-effort */ }
      throw new Error(
        `Failed to connect to MCP server "${config.name}": ${getErrorMessage(err)}`,
      );
    }
  }

  /**
   * Disconnect a single server. No-op if not connected.
   */
  async disconnect(serverName: string): Promise<void> {
    const entry = this.servers.get(serverName);
    if (!entry) return;

    this.servers.delete(serverName);

    // Cancel any pending reconnect timer from a prior disconnect event.
    const timer = this.reconnectTimers.get(serverName);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(serverName);
    }
    this.reconnectAttempts.delete(serverName);

    // Prevent onclose from triggering handleDisconnect during intentional close.
    // StreamableHTTP's close() fires onclose synchronously, which would schedule
    // a spurious reconnect for autoReconnect servers.
    entry.transport.onclose = undefined;

    try {
      await entry.transport.close();
    } catch {
      // Best-effort close — the transport may already be dead.
    }

    log.info(`disconnected from "${serverName}"`);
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

  // -----------------------------------------------------------------------
  // Private helpers
  // -----------------------------------------------------------------------

  /** Validate a server config before attempting connection. */
  private validateConfig(config: McpServerConfig): void {
    if (!config.name || typeof config.name !== "string") {
      throw new Error("MCP server config must include a non-empty name");
    }

    if (config.transport === "sse" || config.transport === "streamable-http") {
      if (!config.url || typeof config.url !== "string") {
        throw new Error(
          `MCP ${config.transport} server "${config.name}" requires a url property`,
        );
      }
      try {
        new URL(config.url);
      } catch {
        throw new Error(
          `MCP ${config.transport} server "${config.name}" has an invalid url: ${config.url}`,
        );
      }
    } else if (config.transport === "stdio") {
      if (!config.command || typeof config.command !== "string") {
        throw new Error(
          `MCP stdio server "${config.name}" requires a command property`,
        );
      }
    } else {
      throw new Error(
        `MCP server "${config.name}" has unsupported transport: ${String(
          (config as { transport: unknown }).transport,
        )}`,
      );
    }
  }

  /** Build the appropriate Transport instance from config. */
  private createTransport(config: McpServerConfig): Transport {
    if (config.transport === "sse") {
      return new SSEClientTransport(new URL(config.url!));
    }

    if (config.transport === "streamable-http") {
      return new StreamableHTTPClientTransport(new URL(config.url!));
    }

    // stdio
    return new StdioClientTransport({
      command: config.command!,
      args: config.args,
      env: config.env,
      cwd: config.cwd,
      stderr: "pipe",
    });
  }

  /** Query the server for its tool list and map to McpToolInfo[]. */
  private async fetchTools(
    client: Client,
    serverName: string,
  ): Promise<McpToolInfo[]> {
    const response = await client.listTools();
    return response.tools.map((t) => ({
      qualifiedName: `${serverName}.${t.name}`,
      name: t.name,
      serverName,
      description: t.description,
      inputSchema: t.inputSchema as Record<string, unknown>,
    }));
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

  /** Handle unexpected disconnects with optional auto-reconnect. */
  private handleDisconnect(serverName: string): void {
    const entry = this.servers.get(serverName);
    if (!entry) return;

    const { config } = entry;

    // Track attempts in a separate map so they survive entry deletion + re-creation
    const attempts = (this.reconnectAttempts.get(serverName) ?? 0) + 1;
    this.reconnectAttempts.set(serverName, attempts);

    const maxAttempts = config.maxReconnectAttempts ?? 3;

    if (!config.autoReconnect || attempts > maxAttempts) {
      this.servers.delete(serverName);
      this.reconnectAttempts.delete(serverName);
      log.warn(
        `"${serverName}" disconnected permanently (attempts: ${attempts})`,
      );
      return;
    }

    const delay = Math.min(1000 * 2 ** attempts, 30_000);

    log.info(
      `scheduling reconnect for "${serverName}" in ${delay}ms (attempt ${attempts}/${maxAttempts})`,
    );

    // Remove stale entry before reconnecting.
    this.servers.delete(serverName);

    const timerId = setTimeout(async () => {
      this.reconnectTimers.delete(serverName);
      try {
        await this.connect(config);
        // On success, reconnectAttempts is cleared inside connect()
      } catch (err) {
        log.error(
          `reconnect failed for "${serverName}": ${getErrorMessage(err)}`,
        );
        // Schedule next attempt if we haven't exhausted the limit
        const currentAttempts = this.reconnectAttempts.get(serverName) ?? attempts;
        if (currentAttempts < maxAttempts) {
          const nextDelay = Math.min(1000 * 2 ** (currentAttempts + 1), 30_000);
          this.reconnectAttempts.set(serverName, currentAttempts + 1);
          log.info(
            `scheduling retry for "${serverName}" in ${nextDelay}ms (attempt ${currentAttempts + 1}/${maxAttempts})`,
          );
          const retryId = setTimeout(async () => {
            this.reconnectTimers.delete(serverName);
            try {
              await this.connect(config);
            } catch (retryErr) {
              log.error(
                `reconnect failed for "${serverName}": ${getErrorMessage(retryErr)}`,
              );
              this.reconnectAttempts.delete(serverName);
              log.warn(`"${serverName}" reconnect exhausted`);
            }
          }, nextDelay);
          this.reconnectTimers.set(serverName, retryId);
        } else {
          this.reconnectAttempts.delete(serverName);
          log.warn(`"${serverName}" reconnect exhausted`);
        }
      }
    }, delay);
    this.reconnectTimers.set(serverName, timerId);
  }
}

// ---------------------------------------------------------------------------
// Default server configs
// ---------------------------------------------------------------------------

export const DEFAULT_MCP_SERVERS: McpServerConfig[] = [
  {
    name: "crawl4ai",
    transport: "sse",
    url:
      process.env.CRAWL4AI_MCP_URL ?? "http://192.168.30.50:11235/mcp/sse",
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 3,
  },
  {
    name: "airis",
    transport: "sse",
    url:
      process.env.AIRIS_MCP_URL ?? "http://192.168.30.50:9400/sse",
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 5,
  },
  {
    name: "searxng",
    transport: "streamable-http",
    url:
      process.env.SEARXNG_MCP_URL ?? "http://192.168.20.2:3000/mcp",
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 3,
  },
];

// ---------------------------------------------------------------------------
// Singleton export
// ---------------------------------------------------------------------------

export const mcpClient = new McpClientService();
