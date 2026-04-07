import { Client as SSHClient } from "ssh2";
import { sshConfigParser } from "./sshConfigParser.js";
import {
  buildConnectConfig,
  connectJumpHost,
  forwardThroughJump,
} from "./sshConnectionHelpers.js";
import { sftpReadFile, sftpWriteFile } from "./sshSftp.js";
import { SSHTunnelManager } from "./sshTunnelManager.js";
import {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_EXEC_TIMEOUT_MS,
  MAX_OUTPUT,
  type SSHConnectionConfig,
  type SSHConnectionInfo,
  type SSHExecResult,
  type SSHTunnelInfo,
  type ManagedConnection,
} from "./sshTypes.js";

// Re-export public types so existing consumers keep working
export type { SSHAuthMethod, SSHConnectionConfig, SSHConnectionInfo, SSHExecResult, SSHTunnelInfo } from "./sshTypes.js";

// --------------------------------------------------------------------------
// SSH Manager implementation
// --------------------------------------------------------------------------

/**
 * SSH Manager -- manages programmatic SSH connections with connection pooling.
 *
 * Security invariants:
 * - Connection IDs are opaque UUIDs; credentials never leave this service
 * - Agent forwarding is always disabled
 * - Tunnels bind to 127.0.0.1 only
 * - Each connection is isolated
 */
class SSHManagerImpl {
  private connections = new Map<string, ManagedConnection>();
  private tunnelManager = new SSHTunnelManager();

  // ------------------------------------------------------------------------
  // Connection lifecycle
  // ------------------------------------------------------------------------

  /**
   * Open an SSH connection.
   *
   * Resolves the host against ~/.ssh/config, sets up ProxyJump if configured,
   * and returns an opaque connection ID.
   */
  async connect(config: SSHConnectionConfig): Promise<string> {
    const connId = crypto.randomUUID();

    // Resolve host alias from SSH config
    const resolved = await sshConfigParser.resolve(config.host);
    const hostname = resolved?.hostname ?? config.host;
    const port = config.port ?? resolved?.port ?? 22;
    const username =
      config.username ?? resolved?.user ?? process.env.USER ?? "root";

    const info: SSHConnectionInfo = {
      id: connId,
      host: config.host,
      hostname,
      port,
      username,
      state: "connecting",
      connectedAt: null,
      hasJumpHost: false,
    };

    // Build ssh2 connect config
    const connectConfig = await buildConnectConfig(
      config,
      resolved,
      hostname,
      port,
      username
    );

    // Check for ProxyJump
    const proxyJump = resolved?.proxyJump;

    let jumpClient: SSHClient | null = null;

    if (proxyJump) {
      // Connect through the jump host
      jumpClient = await connectJumpHost(proxyJump, config);
      info.hasJumpHost = true;

      // Get a forwarded stream through the jump host to the final destination
      const stream = await forwardThroughJump(jumpClient, hostname, port);

      // Use the forwarded stream as the transport
      connectConfig.sock = stream;
      // Remove host/port since we're using a socket
      delete connectConfig.host;
      delete connectConfig.port;
    }

    // Connect with fallback: if agent auth fails and SSH config has an
    // IdentityFile, retry with key auth before giving up.
    const client = new SSHClient();

    try {
      await this.attemptConnect(client, connectConfig, config, hostname, port);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthFailure = msg.includes("All configured authentication methods failed")
        || msg.includes("authentication")
        || msg.includes("publickey");

      // Fallback: agent → key (if config has IdentityFile)
      if (
        isAuthFailure &&
        config.authMethod === "agent" &&
        resolved?.identityFile &&
        resolved.identityFile.length > 0
      ) {
        const fallbackConfig: SSHConnectionConfig = {
          ...config,
          authMethod: "key",
        };
        const fallbackConnectConfig = await buildConnectConfig(
          fallbackConfig,
          resolved,
          hostname,
          port,
          username
        );
        // Re-apply ProxyJump socket if present
        if (connectConfig.sock) {
          // Need a fresh jump connection — the old stream is dead after auth failure
          if (jumpClient) {
            try { jumpClient.end(); } catch { /* ignore */ }
          }
          if (proxyJump) {
            jumpClient = await connectJumpHost(proxyJump, config);
            const stream = await forwardThroughJump(jumpClient, hostname, port);
            fallbackConnectConfig.sock = stream;
            delete fallbackConnectConfig.host;
            delete fallbackConnectConfig.port;
          }
        }

        const fallbackClient = new SSHClient();
        try {
          await this.attemptConnect(fallbackClient, fallbackConnectConfig, fallbackConfig, hostname, port);
          // Fallback succeeded — use fallbackClient instead
          return this.finalizeConnection(connId, fallbackClient, jumpClient, info, config);
        } catch (fallbackErr) {
          if (jumpClient) {
            try { jumpClient.end(); } catch { /* ignore */ }
          }
          info.state = "error";
          throw fallbackErr;
        }
      }

      // Fallback: key → agent (if SSH_AUTH_SOCK available)
      if (
        isAuthFailure &&
        config.authMethod === "key" &&
        process.env.SSH_AUTH_SOCK
      ) {
        const fallbackConfig: SSHConnectionConfig = {
          ...config,
          authMethod: "agent",
        };
        const fallbackConnectConfig = await buildConnectConfig(
          fallbackConfig,
          resolved,
          hostname,
          port,
          username
        );
        if (connectConfig.sock) {
          if (jumpClient) {
            try { jumpClient.end(); } catch { /* ignore */ }
          }
          if (proxyJump) {
            jumpClient = await connectJumpHost(proxyJump, config);
            const stream = await forwardThroughJump(jumpClient, hostname, port);
            fallbackConnectConfig.sock = stream;
            delete fallbackConnectConfig.host;
            delete fallbackConnectConfig.port;
          }
        }

        const fallbackClient = new SSHClient();
        try {
          await this.attemptConnect(fallbackClient, fallbackConnectConfig, fallbackConfig, hostname, port);
          return this.finalizeConnection(connId, fallbackClient, jumpClient, info, config);
        } catch (fallbackErr) {
          if (jumpClient) {
            try { jumpClient.end(); } catch { /* ignore */ }
          }
          info.state = "error";
          throw fallbackErr;
        }
      }

      // No fallback applicable
      if (jumpClient) {
        jumpClient.end();
      }
      info.state = "error";
      throw err;
    }

    return this.finalizeConnection(connId, client, jumpClient, info, config);
  }

  /**
   * Attempt an SSH connect with timeout.
   */
  private attemptConnect(
    client: SSHClient,
    connectConfig: import("ssh2").ConnectConfig,
    config: SSHConnectionConfig,
    hostname: string,
    port: number
  ): Promise<void> {
    return new Promise<void>((ok, fail) => {
      const timeoutMs = config.timeout ?? DEFAULT_TIMEOUT_MS;
      const timer = setTimeout(() => {
        client.end();
        fail(new Error(`SSH connection to ${hostname}:${port} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      client.once("ready", () => {
        clearTimeout(timer);
        ok();
      });
      client.once("error", (err) => {
        clearTimeout(timer);
        fail(err);
      });

      client.connect(connectConfig);
    });
  }

  /**
   * Finalize a successful SSH connection — register it and start tracking.
   */
  private finalizeConnection(
    connId: string,
    client: SSHClient,
    jumpClient: SSHClient | null,
    info: SSHConnectionInfo,
    config: SSHConnectionConfig
  ): string {
    info.state = "connected";
    info.connectedAt = new Date();

    // Track disconnection
    client.once("close", () => {
      this.handleDisconnect(connId);
    });

    const managed: ManagedConnection = {
      id: connId,
      client,
      jumpClient,
      info,
      config,
    };

    this.connections.set(connId, managed);
    return connId;
  }

  // ------------------------------------------------------------------------
  // Command execution
  // ------------------------------------------------------------------------

  /**
   * Execute a command on a remote host via the SSH protocol.
   */
  async runCommand(
    connId: string,
    command: string,
    timeout: number = DEFAULT_EXEC_TIMEOUT_MS
  ): Promise<SSHExecResult> {
    const conn = this.requireConnection(connId);

    return new Promise<SSHExecResult>((ok, fail) => {
      let stream: import("ssh2").ClientChannel | null = null;
      const timer = setTimeout(() => {
        if (stream) {
          try { stream.close(); } catch { /* ignore */ }
        }
        fail(
          new Error(
            `Command timed out after ${timeout}ms on ${conn.info.hostname}`
          )
        );
      }, timeout);

      conn.client.exec(command, (err: Error | undefined, s: import("ssh2").ClientChannel) => {
        if (err) {
          clearTimeout(timer);
          fail(err);
          return;
        }

        stream = s;
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        let stdoutSize = 0;
        let stderrSize = 0;

        s.on("data", (data: Buffer) => {
          stdoutSize += data.length;
          if (stdoutSize <= MAX_OUTPUT) {
            stdoutChunks.push(data);
          }
        });

        s.stderr.on("data", (data: Buffer) => {
          stderrSize += data.length;
          if (stderrSize <= MAX_OUTPUT) {
            stderrChunks.push(data);
          }
        });

        s.once("close", (code: number, signal?: string) => {
          clearTimeout(timer);
          let stdout = Buffer.concat(stdoutChunks).toString("utf-8");
          let stderr = Buffer.concat(stderrChunks).toString("utf-8");
          if (stdoutSize > MAX_OUTPUT) {
            stdout += `\n\n... (truncated at 1MB, total output: ${stdoutSize} bytes)`;
          }
          if (stderrSize > MAX_OUTPUT) {
            stderr += `\n\n... (truncated at 1MB, total output: ${stderrSize} bytes)`;
          }
          ok({
            stdout,
            stderr,
            exitCode: code ?? 0,
            signal: signal ?? undefined,
          });
        });

        s.once("error", (streamErr: Error) => {
          clearTimeout(timer);
          fail(streamErr);
        });
      });
    });
  }

  // ------------------------------------------------------------------------
  // SFTP operations (delegated)
  // ------------------------------------------------------------------------

  async readFile(connId: string, remotePath: string): Promise<string> {
    const conn = this.requireConnection(connId);
    return sftpReadFile(conn.client, remotePath);
  }

  async writeFile(
    connId: string,
    remotePath: string,
    content: string
  ): Promise<void> {
    const conn = this.requireConnection(connId);
    return sftpWriteFile(conn.client, remotePath, content);
  }

  // ------------------------------------------------------------------------
  // Tunnel operations (delegated)
  // ------------------------------------------------------------------------

  async createTunnel(
    connId: string,
    localPort: number,
    remoteHost: string,
    remotePort: number
  ): Promise<{ tunnelId: string; localPort: number }> {
    const conn = this.requireConnection(connId);
    return this.tunnelManager.createTunnel(conn, localPort, remoteHost, remotePort);
  }

  async closeTunnel(tunnelId: string): Promise<void> {
    return this.tunnelManager.closeTunnel(tunnelId);
  }

  listTunnels(connId?: string): SSHTunnelInfo[] {
    return this.tunnelManager.listTunnels(connId);
  }

  // ------------------------------------------------------------------------
  // Connection management
  // ------------------------------------------------------------------------

  listConnections(): SSHConnectionInfo[] {
    return [...this.connections.values()].map((c) => ({ ...c.info }));
  }

  getConnection(connId: string): SSHConnectionInfo | null {
    const conn = this.connections.get(connId);
    return conn ? { ...conn.info } : null;
  }

  async disconnect(connId: string): Promise<void> {
    const conn = this.connections.get(connId);
    if (!conn) return;

    // Close all tunnels associated with this connection
    await this.tunnelManager.closeTunnelsForConnectionAsync(connId);

    try {
      conn.client.end();
    } catch {
      // Already closed
    }

    if (conn.jumpClient) {
      try {
        conn.jumpClient.end();
      } catch {
        // Already closed
      }
    }

    conn.info.state = "disconnected";
    this.connections.delete(connId);
  }

  async disconnectAll(): Promise<void> {
    const ids = [...this.connections.keys()];
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }

  // ------------------------------------------------------------------------
  // Private helpers
  // ------------------------------------------------------------------------

  private requireConnection(connId: string): ManagedConnection {
    const conn = this.connections.get(connId);
    if (!conn) {
      throw new Error(`SSH connection not found: ${connId}`);
    }
    if (conn.info.state !== "connected") {
      throw new Error(
        `SSH connection ${connId} is not connected (state: ${conn.info.state})`
      );
    }
    return conn;
  }

  private handleDisconnect(connId: string): void {
    const conn = this.connections.get(connId);
    if (!conn) return;

    this.tunnelManager.closeTunnelsForConnection(connId);

    conn.info.state = "disconnected";
    this.connections.delete(connId);

    if (conn.jumpClient) {
      try {
        conn.jumpClient.end();
      } catch {
        // Already closed
      }
    }
  }
}

export const sshManager = new SSHManagerImpl();
