/**
 * MCP Connection Manager — transport lifecycle and reconnection logic.
 *
 * Extracted from mcpClient.ts. Manages low-level connection establishment,
 * transport creation, validation, disconnect, and auto-reconnect scheduling.
 * McpClientService delegates all connection lifecycle to this module.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import type { McpServerConfig } from "./mcpClient.js";

const log = createLogger("mcp-connection");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Result returned after a successful connection. */
export interface ConnectResult {
  client: Client;
  transport: Transport;
}

/**
 * Callback fired by the connection manager when a transport unexpectedly
 * closes and either reconnection is not configured or all attempts are
 * exhausted. The owner (McpClientService) uses this to clean up state.
 */
export type DisconnectHandler = (serverName: string) => void;

/**
 * Callback fired after a successful automatic reconnection. The owner
 * receives the fresh Client+Transport and the original config to
 * re-populate its server entry.
 */
export type ReconnectSuccessHandler = (
  serverName: string,
  result: ConnectResult,
  config: McpServerConfig,
) => Promise<void>;

// ---------------------------------------------------------------------------
// McpConnectionManager
// ---------------------------------------------------------------------------

export class McpConnectionManager {
  private reconnectAttempts = new Map<string, number>();
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Called when a server is permanently disconnected (no more retries). */
  onDisconnect: DisconnectHandler = () => {};

  /** Called when auto-reconnect succeeds with fresh client+transport. */
  onReconnectSuccess: ReconnectSuccessHandler = async () => {};

  // -----------------------------------------------------------------------
  // Validation
  // -----------------------------------------------------------------------

  /** Validate a server config before attempting connection. */
  validateConfig(config: McpServerConfig): void {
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

  // -----------------------------------------------------------------------
  // Transport creation
  // -----------------------------------------------------------------------

  /** Build the appropriate Transport instance from config. */
  createTransport(config: McpServerConfig): Transport {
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

  // -----------------------------------------------------------------------
  // Connection establishment
  // -----------------------------------------------------------------------

  /**
   * Create a Client, wire up transport error/close handlers, and connect.
   * Returns the connected Client+Transport pair on success.
   * Throws on failure (transport is cleaned up internally).
   */
  async establish(config: McpServerConfig): Promise<ConnectResult> {
    this.validateConfig(config);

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
      this.handleDisconnect(config.name, config);
    };

    try {
      await client.connect(transport);

      // Clear reconnect attempts on successful connection
      this.reconnectAttempts.delete(config.name);

      return { client, transport };
    } catch (err) {
      // Clean up transport on failure — prevent resource leaks and phantom onclose.
      transport.onclose = undefined;
      try {
        await transport.close();
      } catch {
        /* best-effort */
      }
      throw new Error(
        `Failed to connect to MCP server "${config.name}": ${getErrorMessage(err)}`,
      );
    }
  }

  // -----------------------------------------------------------------------
  // Disconnect
  // -----------------------------------------------------------------------

  /**
   * Cleanly shut down a server's transport and cancel any pending reconnect.
   * The caller is responsible for removing its own state (ServerEntry map).
   */
  async teardown(
    serverName: string,
    transport: Transport,
  ): Promise<void> {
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
    transport.onclose = undefined;

    try {
      await transport.close();
    } catch {
      // Best-effort close — the transport may already be dead.
    }
  }

  /**
   * Cancel all pending reconnect timers. Used during full shutdown.
   */
  cancelAllReconnects(): void {
    for (const timer of this.reconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    this.reconnectAttempts.clear();
  }

  // -----------------------------------------------------------------------
  // Auto-reconnect
  // -----------------------------------------------------------------------

  /** Handle unexpected disconnects with optional auto-reconnect. */
  private handleDisconnect(
    serverName: string,
    config: McpServerConfig,
  ): void {
    // Track attempts in a separate map so they survive entry deletion + re-creation
    const attempts = (this.reconnectAttempts.get(serverName) ?? 0) + 1;
    this.reconnectAttempts.set(serverName, attempts);

    const maxAttempts = config.maxReconnectAttempts ?? 3;

    if (!config.autoReconnect || attempts > maxAttempts) {
      this.reconnectAttempts.delete(serverName);
      log.warn(
        `"${serverName}" disconnected permanently (attempts: ${attempts})`,
      );
      this.onDisconnect(serverName);
      return;
    }

    const delay = Math.min(1000 * 2 ** attempts, 30_000);

    log.info(
      `scheduling reconnect for "${serverName}" in ${delay}ms (attempt ${attempts}/${maxAttempts})`,
    );

    // Notify owner to remove stale entry before reconnecting.
    this.onDisconnect(serverName);

    const timerId = setTimeout(async () => {
      this.reconnectTimers.delete(serverName);
      try {
        const result = await this.establish(config);
        // On success, reconnectAttempts is cleared inside establish()
        await this.onReconnectSuccess(serverName, result, config);
      } catch (err) {
        log.error(
          `reconnect failed for "${serverName}": ${getErrorMessage(err)}`,
        );
        // Schedule next attempt if we haven't exhausted the limit
        const currentAttempts =
          this.reconnectAttempts.get(serverName) ?? attempts;
        if (currentAttempts < maxAttempts) {
          const nextDelay = Math.min(
            1000 * 2 ** (currentAttempts + 1),
            30_000,
          );
          this.reconnectAttempts.set(serverName, currentAttempts + 1);
          log.info(
            `scheduling retry for "${serverName}" in ${nextDelay}ms (attempt ${currentAttempts + 1}/${maxAttempts})`,
          );
          const retryId = setTimeout(async () => {
            this.reconnectTimers.delete(serverName);
            try {
              const result = await this.establish(config);
              await this.onReconnectSuccess(serverName, result, config);
            } catch (retryErr) {
              log.error(
                `reconnect failed for "${serverName}": ${getErrorMessage(retryErr)}`,
              );
              this.reconnectAttempts.delete(serverName);
              log.warn(`"${serverName}" reconnect exhausted`);
              this.onDisconnect(serverName);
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
