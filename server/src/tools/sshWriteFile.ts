import { registerTool } from "../services/toolExecutor.js";
import { sshManager } from "../services/sshManager.js";
import { validateRemotePath } from "./pathGuard.js";

registerTool("ssh_write_file", async (args, _context) => {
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

  const content = String(args.content ?? "");

  await sshManager.writeFile(connectionId, remotePath, content);

  return `File written: ${remotePath} (${content.length} bytes)`;
});
