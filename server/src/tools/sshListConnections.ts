import { registerTool } from "../services/toolExecutor.js";
import { sshManager } from "../services/sshManager.js";

registerTool("ssh_list_connections", async (_args, _context) => {
  const connections = sshManager.listConnections();

  if (connections.length === 0) {
    return "No active SSH connections.";
  }

  return JSON.stringify(connections, null, 2);
});
