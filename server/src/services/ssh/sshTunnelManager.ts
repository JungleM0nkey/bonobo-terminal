import { createServer } from "node:net";
import { EventEmitter } from "node:events";
import type {
  ManagedConnection,
  ManagedTunnel,
  SSHTunnelInfo,
} from "./sshTypes.js";

/**
 * Manages SSH port-forwarding tunnels.
 *
 * Tunnels bind to 127.0.0.1 only for security.
 */
export class SSHTunnelManager {
  private tunnels = new Map<string, ManagedTunnel>();

  /**
   * Create a local-to-remote TCP tunnel (port forward).
   *
   * @param conn - The managed SSH connection to tunnel through
   * @param localPort - Local port to listen on (0 = auto-assign)
   * @param remoteHost - Remote host to forward to (usually "127.0.0.1")
   * @param remotePort - Remote port to forward to
   * @returns Tunnel ID and the actual local port bound
   */
  async createTunnel(
    conn: ManagedConnection,
    localPort: number,
    remoteHost: string,
    remotePort: number
  ): Promise<{ tunnelId: string; localPort: number }> {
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
        (err: Error | undefined, stream: import("ssh2").ClientChannel) => {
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
      connectionId: conn.id,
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
   * Close all tunnels for a given connection ID (sync, best-effort).
   */
  closeTunnelsForConnection(connId: string): void {
    for (const [tid, tunnel] of this.tunnels.entries()) {
      if (tunnel.connectionId === connId) {
        tunnel.server.close();
        this.tunnels.delete(tid);
      }
    }
  }

  /**
   * Close all tunnels for a given connection ID (async, graceful).
   */
  async closeTunnelsForConnectionAsync(connId: string): Promise<void> {
    for (const [tid, tunnel] of this.tunnels.entries()) {
      if (tunnel.connectionId === connId) {
        await this.closeTunnel(tid);
      }
    }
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
}
