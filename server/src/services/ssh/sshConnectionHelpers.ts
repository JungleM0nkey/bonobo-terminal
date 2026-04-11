import { Client as SSHClient } from "ssh2";
import type { ConnectConfig, ClientChannel } from "ssh2";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sshConfigParser, type ResolvedSSHHost } from "./sshConfigParser.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_KEEPALIVE_MS,
  type SSHConnectionConfig,
} from "./sshTypes.js";

/**
 * Build the ssh2 ConnectConfig from our SSHConnectionConfig + resolved SSH config.
 */
export async function buildConnectConfig(
  config: SSHConnectionConfig,
  resolved: ResolvedSSHHost | null,
  hostname: string,
  port: number,
  username: string
): Promise<ConnectConfig> {
  const connectConfig: ConnectConfig = {
    host: hostname,
    port,
    username,
    readyTimeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
    keepaliveInterval: config.keepaliveInterval ?? DEFAULT_KEEPALIVE_MS,
    keepaliveCountMax: 3,
    // SECURITY: never forward the agent
    agentForward: false,
  };

  switch (config.authMethod) {
    case "password":
      if (!config.password) {
        throw new Error("Password required for password authentication");
      }
      connectConfig.password = config.password;
      break;

    case "key": {
      const keyPath =
        config.privateKeyPath ?? resolveDefaultKeyPath(resolved);
      if (!keyPath) {
        throw new Error(
          "Private key path required for key authentication. " +
            "Specify privateKeyPath or configure IdentityFile in ~/.ssh/config."
        );
      }
      const expandedPath = keyPath.replace(
        /^~/,
        process.env.HOME ?? "/root"
      );
      try {
        connectConfig.privateKey = await readFile(
          resolve(expandedPath),
          "utf-8"
        );
      } catch (err) {
        throw new Error(
          `Failed to read private key at ${expandedPath}: ${getErrorMessage(err)}`
        );
      }
      if (config.passphrase) {
        connectConfig.passphrase = config.passphrase;
      }
      break;
    }

    case "agent": {
      const agentSocket = process.env.SSH_AUTH_SOCK;
      if (!agentSocket) {
        throw new Error(
          "SSH_AUTH_SOCK not set -- cannot use agent authentication. " +
            "Make sure ssh-agent is running."
        );
      }
      connectConfig.agent = agentSocket;
      break;
    }

    default:
      throw new Error(`Unknown auth method: ${config.authMethod}`);
  }

  return connectConfig;
}

/**
 * Resolve the default private key path from SSH config or common locations.
 */
export function resolveDefaultKeyPath(
  resolved: ResolvedSSHHost | null
): string | null {
  if (resolved?.identityFile && resolved.identityFile.length > 0) {
    return resolved.identityFile[0];
  }
  return "~/.ssh/id_rsa";
}

/**
 * Connect to a jump host for ProxyJump support.
 */
export async function connectJumpHost(
  jumpHostAlias: string,
  originalConfig: SSHConnectionConfig
): Promise<SSHClient> {
  const jumpResolved = await sshConfigParser.resolve(jumpHostAlias);
  const jumpHostname = jumpResolved?.hostname ?? jumpHostAlias;
  const jumpPort = jumpResolved?.port ?? 22;
  const jumpUser = jumpResolved?.user ?? process.env.USER ?? "root";

  const jumpClient = new SSHClient();

  const jumpConfig: ConnectConfig = {
    host: jumpHostname,
    port: jumpPort,
    username: jumpUser,
    readyTimeout: originalConfig.timeout ?? DEFAULT_TIMEOUT_MS,
    keepaliveInterval:
      originalConfig.keepaliveInterval ?? DEFAULT_KEEPALIVE_MS,
    keepaliveCountMax: 3,
    agentForward: false,
  };

  // Try agent auth for jump host if available
  if (process.env.SSH_AUTH_SOCK) {
    jumpConfig.agent = process.env.SSH_AUTH_SOCK;
  } else if (
    jumpResolved?.identityFile &&
    jumpResolved.identityFile.length > 0
  ) {
    const keyPath = jumpResolved.identityFile[0].replace(
      /^~/,
      process.env.HOME ?? "/root"
    );
    try {
      jumpConfig.privateKey = await readFile(resolve(keyPath), "utf-8");
    } catch {
      // Key file not readable, connection will likely fail
    }
  }

  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => {
      jumpClient.end();
      fail(
        new Error(
          `Jump host connection to ${jumpHostname}:${jumpPort} timed out`
        )
      );
    }, originalConfig.timeout ?? DEFAULT_TIMEOUT_MS);

    jumpClient.once("ready", () => {
      clearTimeout(timer);
      ok();
    });
    jumpClient.once("error", (err) => {
      clearTimeout(timer);
      fail(new Error(`Jump host connection failed: ${err.message}`));
    });

    jumpClient.connect(jumpConfig);
  });

  return jumpClient;
}

/**
 * Open a forwarded TCP stream through a jump host to the final destination.
 */
export function forwardThroughJump(
  jumpClient: SSHClient,
  destHost: string,
  destPort: number
): Promise<ClientChannel> {
  return new Promise<ClientChannel>((ok, fail) => {
    jumpClient.forwardOut(
      "127.0.0.1",
      0,
      destHost,
      destPort,
      (err, stream) => {
        if (err) {
          fail(
            new Error(
              `Failed to forward through jump host to ${destHost}:${destPort}: ${err.message}`
            )
          );
          return;
        }
        ok(stream);
      }
    );
  });
}

/**
 * Get an SFTP session from an SSH client.
 */
export function getSftp(
  client: SSHClient
): Promise<import("ssh2").SFTPWrapper> {
  return new Promise<import("ssh2").SFTPWrapper>((ok, fail) => {
    client.sftp((err, sftp) => {
      if (err) {
        fail(new Error(`SFTP session failed: ${err.message}`));
        return;
      }
      ok(sftp);
    });
  });
}
