import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";
import { validateRemotePath } from "../pathGuard.js";
import { str } from "../../utils/toolArgs.js";

registerTool("ssh_write_file", async (args, _context) => {
  const connectionId = str(args, "connection_id");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const remotePath = str(args, "remote_path");
  if (!remotePath) {
    return "Error: no remote_path provided";
  }

  const pathError = validateRemotePath(remotePath);
  if (pathError) return pathError;

  const content = str(args, "content");

  await sshManager.writeFile(connectionId, remotePath, content);

  return `File written: ${remotePath} (${content.length} bytes)`;
});
