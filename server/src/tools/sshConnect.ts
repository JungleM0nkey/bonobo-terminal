import { registerTool } from "../services/toolExecutor.js";
import { sshManager, type SSHConnectionConfig, type SSHAuthMethod } from "../services/sshManager.js";

registerTool("ssh_connect", async (args, _context) => {
  const host = String(args.host ?? "");
  if (!host) {
    return "Error: no host provided";
  }

  // Determine auth method from provided arguments
  let authMethod: SSHAuthMethod = "agent"; // default to agent
  if (args.password) {
    authMethod = "password";
  } else if (args.key_path) {
    authMethod = "key";
  } else if (args.use_agent !== undefined) {
    authMethod = Boolean(args.use_agent) ? "agent" : "key";
  }

  const config: SSHConnectionConfig = {
    host,
    authMethod,
  };

  if (args.user) config.username = String(args.user);
  if (args.port) {
    const p = Number(args.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      return "Error: port must be an integer between 1 and 65535";
    }
    config.port = p;
  }
  if (args.password) config.password = String(args.password);
  if (args.key_path) config.privateKeyPath = String(args.key_path);

  const connectionId = await sshManager.connect(config);

  return `Connected. Connection ID: ${connectionId}`;
});
