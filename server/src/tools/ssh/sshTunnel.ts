import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";
import { str, num } from "../../utils/toolArgs.js";

registerTool("ssh_tunnel", async (args, _context) => {
  const connectionId = str(args, "connection_id");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const localPort = num(args, "local_port", 0);
  if (!localPort || localPort < 1 || localPort > 65535) {
    return "Error: invalid local_port (must be 1-65535)";
  }

  const remoteHost = str(args, "remote_host", "127.0.0.1");

  const BLOCKED_HOSTS = new Set([
    "169.254.169.254",
    "metadata.google.internal",
    "metadata.internal",
  ]);
  if (BLOCKED_HOSTS.has(remoteHost)) {
    return "Error: tunnel to metadata endpoints is not permitted";
  }

  const remotePort = num(args, "remote_port", 0);
  if (!remotePort || remotePort < 1 || remotePort > 65535) {
    return "Error: invalid remote_port (must be 1-65535)";
  }

  const tunnel = await sshManager.createTunnel(
    connectionId,
    localPort,
    remoteHost,
    remotePort
  );

  return (
    `Tunnel established: 127.0.0.1:${tunnel.localPort} -> ` +
    `${remoteHost}:${remotePort} (via connection ${connectionId})`
  );
});
