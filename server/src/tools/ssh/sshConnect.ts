import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager, type SSHConnectionConfig, type SSHAuthMethod } from "../../services/ssh/sshManager.js";
import { sshConfigParser } from "../../services/ssh/sshConfigParser.js";
import { str, num, bool } from "../../utils/toolArgs.js";

registerTool("ssh_connect", async (args, _context) => {
  const host = str(args, "host");
  if (!host) {
    return "Error: no host provided";
  }

  // Determine auth method from provided arguments
  let authMethod: SSHAuthMethod;
  if (args.password) {
    authMethod = "password";
  } else if (args.key_path) {
    authMethod = "key";
  } else if (args.use_agent !== undefined) {
    authMethod = bool(args, "use_agent") ? "agent" : "key";
  } else {
    // Smart default: check ~/.ssh/config for IdentityFile, prefer key auth
    // when a specific key is configured for this host
    const resolved = await sshConfigParser.resolve(host);
    if (resolved?.identityFile && resolved.identityFile.length > 0) {
      authMethod = "key";
    } else if (process.env.SSH_AUTH_SOCK) {
      authMethod = "agent";
    } else {
      authMethod = "key"; // fallback to default key (~/.ssh/id_rsa)
    }
  }

  const config: SSHConnectionConfig = {
    host,
    authMethod,
  };

  if (args.user) config.username = str(args, "user");
  if (args.port) {
    const p = num(args, "port", 0);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      return "Error: port must be an integer between 1 and 65535";
    }
    config.port = p;
  }
  if (args.password) config.password = str(args, "password");
  if (args.key_path) config.privateKeyPath = str(args, "key_path");

  const connectionId = await sshManager.connect(config);

  return `Connected. Connection ID: ${connectionId}`;
});
