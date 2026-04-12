import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";

registerTool("ssh_disconnect", async (args, _context) => {
  const connectionId = String(args.connection_id ?? "");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  await sshManager.disconnect(connectionId);

  return `Disconnected: ${connectionId}`;
});
