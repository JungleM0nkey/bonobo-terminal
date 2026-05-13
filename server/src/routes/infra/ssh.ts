import { Hono } from "hono";
import { connect } from "node:net";
import { sshManager } from "../../services/ssh/sshManager.js";
import { sshConfigParser } from "../../services/ssh/sshConfigParser.js";
import { getErrorMessage } from "../../utils/errorMessage.js";

const sshRoutes = new Hono();

// GET /api/ssh/connections — list active SSH connections
sshRoutes.get("/ssh/connections", (c) => {
  try {
    const connections = sshManager.listConnections();
    return c.json(
      connections.map((conn) => ({
        id: conn.id,
        host: conn.host,
        hostname: conn.hostname,
        port: conn.port,
        username: conn.username,
        state: conn.state,
        connectedAt: conn.connectedAt,
        hasJumpHost: conn.hasJumpHost,
      }))
    );
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// DELETE /api/ssh/connections/:id — disconnect
sshRoutes.delete("/ssh/connections/:id", async (c) => {
  const id = c.req.param("id");
  try {
    const conn = sshManager.getConnection(id);
    if (!conn) {
      return c.json({ error: "Not found" }, 404);
    }
    await sshManager.disconnect(id);
    return c.body(null, 204);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /api/ssh/tunnels — list active SSH tunnels
sshRoutes.get("/ssh/tunnels", (c) => {
  try {
    const tunnels = sshManager.listTunnels();
    return c.json(tunnels);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// DELETE /api/ssh/tunnels/:id — close a tunnel
sshRoutes.delete("/ssh/tunnels/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await sshManager.closeTunnel(id);
    return c.body(null, 204);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /api/ssh/hosts — list SSH config hosts (legacy, simple string array)
sshRoutes.get("/ssh/hosts", async (c) => {
  try {
    const hosts = await sshConfigParser.listHosts();
    return c.json(hosts);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /api/ssh/environment — list SSH config hosts with resolved config,
// reachability, OS (from SSH banner), and the config file path.
// Pass `?refresh=true` to bust the 30s parser cache and re-read the file.
sshRoutes.get("/ssh/environment", async (c) => {
  try {
    if (c.req.query("refresh") === "true") {
      sshConfigParser.invalidateCache();
    }
    const configPath = sshConfigParser.getConfigPath();
    const hostNames = await sshConfigParser.listHosts();
    const hosts = await Promise.all(
      hostNames.map(async (name) => {
        const resolved = await sshConfigParser.resolve(name);
        if (!resolved) {
          return {
            host: name,
            hostname: name,
            port: 22,
            user: "unknown",
            reachable: false,
            os: "unknown" as const,
            banner: null,
          };
        }
        const probe = await probeSsh(resolved.hostname, resolved.port, 2000);
        return {
          host: resolved.host,
          hostname: resolved.hostname,
          port: resolved.port,
          user: resolved.user,
          proxyJump: resolved.proxyJump ?? null,
          reachable: probe.reachable,
          os: extractOs(probe.banner),
          banner: probe.banner,
        };
      }),
    );
    return c.json({ configPath, hosts });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// POST /api/ssh/environment/probe — check if a host:port is reachable + sniff OS
sshRoutes.post("/ssh/environment/probe", async (c) => {
  try {
    const { hostname, port = 22 } = await c.req.json<{ hostname: string; port?: number }>();
    if (!hostname) return c.json({ error: "hostname required" }, 400);
    const probe = await probeSsh(hostname, port, 2000);
    return c.json({ reachable: probe.reachable, os: extractOs(probe.banner), banner: probe.banner });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

/** TCP connect + SSH banner read. The SSH protocol mandates that the server
 *  send its identification string ("SSH-2.0-…\r\n") immediately on connect
 *  (RFC 4253 §4.2), so a single ~256-byte read after connect is enough to
 *  capture the banner without engaging in any handshake. */
function probeSsh(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<{ reachable: boolean; banner: string | null }> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: timeoutMs });
    let chunks = "";
    let settled = false;
    const finish = (reachable: boolean, banner: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ reachable, banner });
    };
    socket.once("connect", () => {
      // Give the server a brief window to send the banner. Most respond
      // within 50–200ms; cap at 800ms so we don't double the existing
      // 2s TCP timeout for hosts that connect but never speak SSH.
      setTimeout(() => finish(true, chunks ? chunks.split("\n")[0]?.trim() || null : null), 800);
    });
    socket.on("data", (buf) => {
      chunks += buf.toString("utf8");
      // The banner ends on the first \n. Don't wait the full 800ms once
      // we've seen it.
      if (chunks.includes("\n")) {
        finish(true, chunks.split("\n")[0]?.trim() || null);
      }
    });
    socket.once("error", () => finish(false, null));
    socket.once("timeout", () => finish(false, null));
  });
}

export type SshHostOs =
  | "ubuntu"
  | "debian"
  | "redhat"
  | "nixos"
  | "archlinux"
  | "macos"
  | "windows"
  | "freebsd"
  | "openbsd"
  | "netbsd"
  | "synology"
  | "routeros"
  | "cisco"
  | "linux"
  | "unknown";

/** Map an SSH banner string (e.g. "SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.1")
 *  to one of the recognized OS keys the UI renders avatars for. */
export function extractOs(banner: string | null): SshHostOs {
  if (!banner) return "unknown";
  const b = banner.toLowerCase();
  if (b.includes("ubuntu")) return "ubuntu";
  if (b.includes("debian")) return "debian";
  if (b.includes("raspbian")) return "debian";
  if (b.includes("rhel") || b.includes("redhat") || b.includes("centos") || b.includes("rocky") || b.includes("alma") || b.includes("fedora")) return "redhat";
  // NixOS and Arch banners are typically anonymous (`SSH-2.0-OpenSSH_X.Y` only),
  // but configs that opt into a verbose banner — or `Banner` directives that
  // leak the distro name — get classified here. Stays before the openssh
  // fallthrough so an Arch host that happens to ship a banner is matched.
  if (b.includes("nixos")) return "nixos";
  if (b.includes("archlinux") || /\barch\b/.test(b)) return "archlinux";
  if (b.includes("for_windows") || b.includes("windows")) return "windows";
  if (b.includes("freebsd")) return "freebsd";
  if (b.includes("openbsd")) return "openbsd";
  if (b.includes("netbsd")) return "netbsd";
  if (b.includes("synology") || b.includes("dsm")) return "synology";
  if (b.includes("rosssh") || b.includes("routeros") || b.includes("mikrotik")) return "routeros";
  if (b.includes("cisco")) return "cisco";
  // Plain OpenSSH (no distro tag) is usually macOS or a stripped Linux build.
  // Heuristic: if no distro hint at all, treat as generic linux.
  if (b.includes("openssh")) return "linux";
  return "unknown";
}

export { sshRoutes };
