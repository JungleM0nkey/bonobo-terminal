import { Client as SSHClient } from "ssh2";
import type { ConnectConfig, ClientChannel, SFTPWrapper } from "ssh2";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "node:net";
import type { Server as NetServer } from "node:net";
import { EventEmitter } from "node:events";
import { sshConfigParser, type ResolvedSSHHost } from "./sshConfigParser.js";

// --------------------------------------------------------------------------
// Types
// --------------------------------------------------------------------------

/**
 * Authentication method for an SSH connection.
 * - "password": password-based auth
 * - "key": private key file auth (with optional passphrase)
 * - "agent": SSH agent auth (uses SSH_AUTH_SOCK)
 */
export type SSHAuthMethod = "password" | "key" | "agent";

/**
 * Configuration for establishing an SSH connection.
 * Credentials are kept here in the server process only -- the LLM
 * receives only the opaque connection ID.
 */
export interface SSHConnectionConfig {
  /** Host alias (resolved via ~/.ssh/config) or raw hostname / IP */
  host: string;
  /** Port number (default: 22, overridden by ssh config if present) */
  port?: number;
  /** Username (default: resolved from ssh config or $USER) */
  username?: string;
  /** Authentication method */
  authMethod: SSHAuthMethod;
  /** Password (for authMethod "password") */
  password?: string;
  /** Path to private key file (for authMethod "key") */
  privateKeyPath?: string;
  /** Passphrase for encrypted private key */
  passphrase?: string;
  /** Connection timeout in milliseconds (default: 10000) */
  timeout?: number;
  /** Keepalive interval in milliseconds (default: 10000) */
  keepaliveInterval?: number;
}

/**
 * Public-facing connection info (safe for LLM consumption).
 * Never contains credentials.
 */
export interface SSHConnectionInfo {
  /** Opaque UUID connection identifier */
  id: string;
  /** The host alias or hostname used to connect */
  host: string;
  /** Resolved hostname (may differ from host if alias was used) */
  hostname: string;
  /** Port number */
  port: number;
  /** Username */
  username: string;
  /** Connection state */
  state: "connecting" | "connected" | "disconnected" | "error";
  /** When the connection was established */
  connectedAt: Date | null;
  /** Whether this connection went through a jump host */
  hasJumpHost: boolean;
}

/**
 * Result of a remote command execution.
 */
export interface SSHExecResult {
  /** Combined stdout */
  stdout: string;
  /** Combined stderr */
  stderr: string;
  /** Remote process exit code */
  exitCode: number;
  /** Signal that terminated the process, if any */
  signal?: string;
}

/**
 * Active tunnel (port forward) metadata.
 */
export interface SSHTunnelInfo {
  id: string;
  connectionId: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  /** Number of active proxied connections */
  activeStreams: number;
}

// --------------------------------------------------------------------------
// Internal types
// --------------------------------------------------------------------------

interface ManagedConnection {
  id: string;
  client: SSHClient;
  /** Jump host client, if this connection uses ProxyJump */
  jumpClient: SSHClient | null;
  info: SSHConnectionInfo;
  config: SSHConnectionConfig;
}

interface ManagedTunnel {
  id: string;
  connectionId: string;
  server: NetServer;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  activeStreams: number;
}

// --------------------------------------------------------------------------
// SSH Manager implementation
// --------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_KEEPALIVE_MS = 10_000;
const DEFAULT_EXEC_TIMEOUT_MS = 30_000;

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
  private tunnels = new Map<string, ManagedTunnel>();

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
    const connectConfig = await this.buildConnectConfig(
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
      jumpClient = await this.connectJumpHost(proxyJump, config);
      info.hasJumpHost = true;

      // Get a forwarded stream through the jump host to the final destination
      const stream = await this.forwardThroughJump(
        jumpClient,
        hostname,
        port
      );

      // Use the forwarded stream as the transport
      connectConfig.sock = stream;
      // Remove host/port since we're using a socket
      delete connectConfig.host;
      delete connectConfig.port;
    }

    // Connect
    const client = new SSHClient();

    try {
      await new Promise<void>((ok, fail) => {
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
    } catch (err) {
      // Clean up jump host if connection failed
      if (jumpClient) {
        jumpClient.end();
      }
      info.state = "error";
      throw err;
    }

    info.state = "connected";
    info.connectedAt = new Date();

    // Track disconnection (close is always emitted last, end is redundant)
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

  /**
   * Execute a command on a remote host via the SSH protocol.
   *
   * Uses the ssh2 library's channel-based command execution (not a local
   * shell). The command string is sent over the encrypted SSH channel
   * and executed by the remote host's shell.
   *
   * @param connId - Opaque connection ID
   * @param command - Shell command to execute on the remote host
   * @param timeout - Execution timeout in ms (default: 30s)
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

      // Note: conn.client.exec is ssh2's remote command execution, not child_process
      conn.client.exec(command, (err, s) => {
        if (err) {
          clearTimeout(timer);
          fail(err);
          return;
        }

        stream = s;
        const MAX_OUTPUT = 1024 * 1024; // 1MB limit per stream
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

  /**
   * Read a file from the remote host via SFTP.
   *
   * @param connId - Opaque connection ID
   * @param remotePath - Absolute path on the remote host
   * @returns File contents as a UTF-8 string
   */
  async readFile(connId: string, remotePath: string): Promise<string> {
    const conn = this.requireConnection(connId);
    const sftp = await this.getSftp(conn.client);
    const MAX_FILE_SIZE = 1024 * 1024; // 1MB

    try {
      return await new Promise<string>((ok, fail) => {
        const chunks: Buffer[] = [];
        let totalSize = 0;
        const readStream = sftp.createReadStream(remotePath);

        readStream.on("data", (chunk: Buffer) => {
          totalSize += chunk.length;
          if (totalSize > MAX_FILE_SIZE) {
            readStream.destroy();
            chunks.push(chunk.subarray(0, chunk.length - (totalSize - MAX_FILE_SIZE)));
            ok(
              Buffer.concat(chunks).toString("utf-8") +
              `\n\n... (truncated at 1MB, file is larger)`
            );
            return;
          }
          chunks.push(chunk);
        });
        readStream.once("end", () => {
          ok(Buffer.concat(chunks).toString("utf-8"));
        });
        readStream.once("error", (err: Error) => {
          fail(new Error(`SFTP read failed for ${remotePath}: ${err.message}`));
        });
      });
    } finally {
      sftp.end();
    }
  }

  /**
   * Write content to a file on the remote host via SFTP.
   *
   * @param connId - Opaque connection ID
   * @param remotePath - Absolute path on the remote host
   * @param content - File content to write
   */
  async writeFile(
    connId: string,
    remotePath: string,
    content: string
  ): Promise<void> {
    const conn = this.requireConnection(connId);
    const sftp = await this.getSftp(conn.client);

    try {
      await new Promise<void>((ok, fail) => {
        const writeStream = sftp.createWriteStream(remotePath);

        writeStream.once("close", () => {
          ok();
        });
        writeStream.once("error", (err: Error) => {
          fail(new Error(`SFTP write failed for ${remotePath}: ${err.message}`));
        });

        writeStream.end(content, "utf-8");
      });
    } finally {
      sftp.end();
    }
  }

  /**
   * Create a local-to-remote TCP tunnel (port forward).
   *
   * Binds to 127.0.0.1 only for security. Returns a tunnel ID
   * that can be used to close the tunnel later.
   *
   * @param connId - Opaque connection ID
   * @param localPort - Local port to listen on (0 = auto-assign)
   * @param remoteHost - Remote host to forward to (usually "127.0.0.1")
   * @param remotePort - Remote port to forward to
   * @returns Tunnel ID and the actual local port bound
   */
  async createTunnel(
    connId: string,
    localPort: number,
    remoteHost: string,
    remotePort: number
  ): Promise<{ tunnelId: string; localPort: number }> {
    const conn = this.requireConnection(connId);
    const tunnelId = crypto.randomUUID();

    const server = createServer((socket) => {
      const tunnel = this.tunnels.get(tunnelId);
      if (!tunnel) {
        socket.destroy();
        return;
      }

      tunnel.activeStreams++;

      conn.client.forwardOut(
        "127.0.0.1",
        socket.remotePort ?? 0,
        remoteHost,
        remotePort,
        (err, stream) => {
          if (err) {
            socket.destroy();
            if (tunnel) tunnel.activeStreams--;
            return;
          }

          socket.pipe(stream).pipe(socket);

          const cleanup = () => {
            const t = this.tunnels.get(tunnelId);
            if (t) t.activeStreams--;
          };

          socket.once("close", cleanup);
          stream.once("close", () => {
            socket.destroy();
          });
        }
      );
    });

    // Bind to loopback only -- security requirement
    const boundPort = await new Promise<number>((ok, fail) => {
      // Bun's net.Server type omits EventEmitter methods, but they exist
      // at runtime. Cast through unknown to access .once for error handling.
      const emitter = server as unknown as EventEmitter;
      emitter.once("error", fail);
      server.listen(localPort, "127.0.0.1", () => {
        emitter.removeListener("error", fail);
        const addr = server.address();
        if (addr && typeof addr === "object") {
          ok(addr.port);
        } else {
          fail(new Error("Failed to determine bound port"));
        }
      });
    });

    const managedTunnel: ManagedTunnel = {
      id: tunnelId,
      connectionId: connId,
      server,
      localPort: boundPort,
      remoteHost,
      remotePort,
      activeStreams: 0,
    };

    this.tunnels.set(tunnelId, managedTunnel);

    return { tunnelId, localPort: boundPort };
  }

  /**
   * Close a specific tunnel.
   */
  async closeTunnel(tunnelId: string): Promise<void> {
    const tunnel = this.tunnels.get(tunnelId);
    if (!tunnel) return;

    await new Promise<void>((ok) => {
      tunnel.server.close(() => ok());
    });

    this.tunnels.delete(tunnelId);
  }

  /**
   * List all active tunnels, optionally filtered by connection ID.
   */
  listTunnels(connId?: string): SSHTunnelInfo[] {
    const result: SSHTunnelInfo[] = [];
    for (const tunnel of this.tunnels.values()) {
      if (connId && tunnel.connectionId !== connId) continue;
      result.push({
        id: tunnel.id,
        connectionId: tunnel.connectionId,
        localPort: tunnel.localPort,
        remoteHost: tunnel.remoteHost,
        remotePort: tunnel.remotePort,
        activeStreams: tunnel.activeStreams,
      });
    }
    return result;
  }

  // ------------------------------------------------------------------------
  // Connection management
  // ------------------------------------------------------------------------

  /**
   * List all active connections (credentials stripped).
   */
  listConnections(): SSHConnectionInfo[] {
    return [...this.connections.values()].map((c) => ({ ...c.info }));
  }

  /**
   * Get connection info by ID (credentials stripped).
   */
  getConnection(connId: string): SSHConnectionInfo | null {
    const conn = this.connections.get(connId);
    return conn ? { ...conn.info } : null;
  }

  /**
   * Disconnect a specific connection and clean up its tunnels.
   */
  async disconnect(connId: string): Promise<void> {
    const conn = this.connections.get(connId);
    if (!conn) return;

    // Close all tunnels associated with this connection
    for (const [tid, tunnel] of this.tunnels.entries()) {
      if (tunnel.connectionId === connId) {
        await this.closeTunnel(tid);
      }
    }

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

  /**
   * Disconnect all connections and clean up everything.
   * Called on session end / server shutdown.
   */
  async disconnectAll(): Promise<void> {
    const ids = [...this.connections.keys()];
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }

  // ------------------------------------------------------------------------
  // Private helpers
  // ------------------------------------------------------------------------

  /**
   * Get a connection or throw if not found / not connected.
   */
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

  /**
   * Build the ssh2 ConnectConfig from our SSHConnectionConfig + resolved SSH config.
   */
  private async buildConnectConfig(
    config: SSHConnectionConfig,
    resolved: ResolvedSSHHost | null,
    hostname: string,
    port: number,
    username: string
  ): Promise<ConnectConfig> {
    const connectConfig: ConnectConfig = {
      host: hostname,
      port,
      username,
      readyTimeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
      keepaliveInterval: config.keepaliveInterval ?? DEFAULT_KEEPALIVE_MS,
      keepaliveCountMax: 3,
      // SECURITY: never forward the agent
      agentForward: false,
    };

    switch (config.authMethod) {
      case "password":
        if (!config.password) {
          throw new Error("Password required for password authentication");
        }
        connectConfig.password = config.password;
        break;

      case "key": {
        const keyPath = config.privateKeyPath ?? this.resolveDefaultKeyPath(resolved);
        if (!keyPath) {
          throw new Error(
            "Private key path required for key authentication. " +
              "Specify privateKeyPath or configure IdentityFile in ~/.ssh/config."
          );
        }
        const expandedPath = keyPath.replace(/^~/, process.env.HOME ?? "/root");
        try {
          connectConfig.privateKey = await readFile(
            resolve(expandedPath),
            "utf-8"
          );
        } catch (err) {
          throw new Error(
            `Failed to read private key at ${expandedPath}: ${(err as Error).message}`
          );
        }
        if (config.passphrase) {
          connectConfig.passphrase = config.passphrase;
        }
        break;
      }

      case "agent": {
        const agentSocket = process.env.SSH_AUTH_SOCK;
        if (!agentSocket) {
          throw new Error(
            "SSH_AUTH_SOCK not set -- cannot use agent authentication. " +
              "Make sure ssh-agent is running."
          );
        }
        connectConfig.agent = agentSocket;
        break;
      }

      default:
        throw new Error(`Unknown auth method: ${config.authMethod}`);
    }

    return connectConfig;
  }

  /**
   * Resolve the default private key path from SSH config or common locations.
   */
  private resolveDefaultKeyPath(
    resolved: ResolvedSSHHost | null
  ): string | null {
    // Use IdentityFile from SSH config if available
    if (resolved?.identityFile && resolved.identityFile.length > 0) {
      return resolved.identityFile[0];
    }
    // Fall back to common default
    return "~/.ssh/id_rsa";
  }

  /**
   * Connect to a jump host for ProxyJump support.
   */
  private async connectJumpHost(
    jumpHostAlias: string,
    originalConfig: SSHConnectionConfig
  ): Promise<SSHClient> {
    // Resolve jump host from SSH config
    const jumpResolved = await sshConfigParser.resolve(jumpHostAlias);
    const jumpHostname = jumpResolved?.hostname ?? jumpHostAlias;
    const jumpPort = jumpResolved?.port ?? 22;
    const jumpUser =
      jumpResolved?.user ?? process.env.USER ?? "root";

    const jumpClient = new SSHClient();

    // Build jump host connect config
    // For jump hosts, we try agent auth first, then fall back to key auth
    const jumpConfig: ConnectConfig = {
      host: jumpHostname,
      port: jumpPort,
      username: jumpUser,
      readyTimeout: originalConfig.timeout ?? DEFAULT_TIMEOUT_MS,
      keepaliveInterval: originalConfig.keepaliveInterval ?? DEFAULT_KEEPALIVE_MS,
      keepaliveCountMax: 3,
      agentForward: false,
    };

    // Try agent auth for jump host if available
    if (process.env.SSH_AUTH_SOCK) {
      jumpConfig.agent = process.env.SSH_AUTH_SOCK;
    } else if (jumpResolved?.identityFile && jumpResolved.identityFile.length > 0) {
      // Fall back to key from SSH config
      const keyPath = jumpResolved.identityFile[0].replace(
        /^~/,
        process.env.HOME ?? "/root"
      );
      try {
        jumpConfig.privateKey = await readFile(resolve(keyPath), "utf-8");
      } catch {
        // Key file not readable, connection will likely fail
      }
    }

    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => {
        jumpClient.end();
        fail(
          new Error(
            `Jump host connection to ${jumpHostname}:${jumpPort} timed out`
          )
        );
      }, originalConfig.timeout ?? DEFAULT_TIMEOUT_MS);

      jumpClient.once("ready", () => {
        clearTimeout(timer);
        ok();
      });
      jumpClient.once("error", (err) => {
        clearTimeout(timer);
        fail(
          new Error(`Jump host connection failed: ${err.message}`)
        );
      });

      jumpClient.connect(jumpConfig);
    });

    return jumpClient;
  }

  /**
   * Open a forwarded TCP stream through a jump host to the final destination.
   */
  private forwardThroughJump(
    jumpClient: SSHClient,
    destHost: string,
    destPort: number
  ): Promise<ClientChannel> {
    return new Promise<ClientChannel>((ok, fail) => {
      jumpClient.forwardOut(
        "127.0.0.1",
        0,
        destHost,
        destPort,
        (err, stream) => {
          if (err) {
            fail(
              new Error(
                `Failed to forward through jump host to ${destHost}:${destPort}: ${err.message}`
              )
            );
            return;
          }
          ok(stream);
        }
      );
    });
  }

  /**
   * Get an SFTP session from an SSH client.
   */
  private getSftp(client: SSHClient): Promise<SFTPWrapper> {
    return new Promise<SFTPWrapper>((ok, fail) => {
      client.sftp((err, sftp) => {
        if (err) {
          fail(new Error(`SFTP session failed: ${err.message}`));
          return;
        }
        ok(sftp);
      });
    });
  }

  /**
   * Handle unexpected disconnection.
   */
  private handleDisconnect(connId: string): void {
    const conn = this.connections.get(connId);
    if (!conn) return;

    // Close tunnels for this connection
    for (const [tid, tunnel] of this.tunnels.entries()) {
      if (tunnel.connectionId === connId) {
        tunnel.server.close();
        this.tunnels.delete(tid);
      }
    }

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
