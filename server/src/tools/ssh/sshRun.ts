import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";
import { str, num } from "../../utils/toolArgs.js";

registerTool("ssh_run", async (args, _context) => {
  const connectionId = str(args, "connection_id");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const command = str(args, "command");
  if (!command) {
    return "Error: no command provided";
  }

  const timeoutMs = args.timeout_ms ? num(args, "timeout_ms", 0) : undefined;

  const result = await sshManager.runCommand(connectionId, command, timeoutMs);

  const parts: string[] = [];

  if (result.stdout) {
    parts.push(result.stdout);
  }
  if (result.stderr) {
    parts.push(`[stderr] ${result.stderr}`);
  }

  parts.push(`[exit code: ${result.exitCode}]`);

  return parts.join("\n");
});
