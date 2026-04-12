import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";
import { validateRemotePath } from "../pathGuard.js";

registerTool("ssh_read_file", async (args, _context) => {
  const connectionId = String(args.connection_id ?? "");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const remotePath = String(args.remote_path ?? "");
  if (!remotePath) {
    return "Error: no remote_path provided";
  }

  const pathError = validateRemotePath(remotePath);
  if (pathError) return pathError;

  const content = await sshManager.readFile(connectionId, remotePath);

  return content;
});
