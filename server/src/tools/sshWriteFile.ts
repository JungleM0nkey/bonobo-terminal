import { registerTool } from "../services/toolExecutor.js";
import { sshManager } from "../services/sshManager.js";

registerTool("ssh_write_file", async (args, _context) => {
  const connectionId = String(args.connection_id ?? "");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const remotePath = String(args.remote_path ?? "");
  if (!remotePath) {
    return "Error: no remote_path provided";
  }

  // Validate remote path
  if (remotePath.includes("\0")) return "Error: invalid path (null byte)";
  if (!remotePath.startsWith("/")) return "Error: remote path must be absolute";
  const BLOCKED_PREFIXES = ["/proc", "/sys", "/dev"];
  if (BLOCKED_PREFIXES.some(p => remotePath.startsWith(p + "/") || remotePath === p)) {
    return "Error: access to system directories is not permitted";
  }

  const content = String(args.content ?? "");

  await sshManager.writeFile(connectionId, remotePath, content);

  return `File written: ${remotePath} (${content.length} bytes)`;
});
