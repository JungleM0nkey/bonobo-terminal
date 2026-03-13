import type { Client as SSHClient } from "ssh2";
import type { Server as NetServer } from "node:net";

// --------------------------------------------------------------------------
// Public types
// --------------------------------------------------------------------------

/**
 * Authentication method for an SSH connection.
 * - "password": password-based auth
 * - "key": private key file auth (with optional passphrase)
 * - "agent": SSH agent auth (uses SSH_AUTH_SOCK)
 */
export type SSHAuthMethod = "password" | "key" | "agent";

/**
 * Configuration for establishing an SSH connection.
 * Credentials are kept here in the server process only -- the LLM
 * receives only the opaque connection ID.
 */
export interface SSHConnectionConfig {
  /** Host alias (resolved via ~/.ssh/config) or raw hostname / IP */
  host: string;
  /** Port number (default: 22, overridden by ssh config if present) */
  port?: number;
  /** Username (default: resolved from ssh config or $USER) */
  username?: string;
  /** Authentication method */
  authMethod: SSHAuthMethod;
  /** Password (for authMethod "password") */
  password?: string;
  /** Path to private key file (for authMethod "key") */
  privateKeyPath?: string;
  /** Passphrase for encrypted private key */
  passphrase?: string;
  /** Connection timeout in milliseconds (default: 10000) */
  timeout?: number;
  /** Keepalive interval in milliseconds (default: 10000) */
  keepaliveInterval?: number;
}

/**
 * Public-facing connection info (safe for LLM consumption).
 * Never contains credentials.
 */
export interface SSHConnectionInfo {
  /** Opaque UUID connection identifier */
  id: string;
  /** The host alias or hostname used to connect */
  host: string;
  /** Resolved hostname (may differ from host if alias was used) */
  hostname: string;
  /** Port number */
  port: number;
  /** Username */
  username: string;
  /** Connection state */
  state: "connecting" | "connected" | "disconnected" | "error";
  /** When the connection was established */
  connectedAt: Date | null;
  /** Whether this connection went through a jump host */
  hasJumpHost: boolean;
}

/**
 * Result of a remote command execution.
 */
export interface SSHExecResult {
  /** Combined stdout */
  stdout: string;
  /** Combined stderr */
  stderr: string;
  /** Remote process exit code */
  exitCode: number;
  /** Signal that terminated the process, if any */
  signal?: string;
}

/**
 * Active tunnel (port forward) metadata.
 */
export interface SSHTunnelInfo {
  id: string;
  connectionId: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  /** Number of active proxied connections */
  activeStreams: number;
}

// --------------------------------------------------------------------------
// Internal types (used across SSH modules)
// --------------------------------------------------------------------------

export interface ManagedConnection {
  id: string;
  client: SSHClient;
  /** Jump host client, if this connection uses ProxyJump */
  jumpClient: SSHClient | null;
  info: SSHConnectionInfo;
  config: SSHConnectionConfig;
}

export interface ManagedTunnel {
  id: string;
  connectionId: string;
  server: NetServer;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  activeStreams: number;
}

// --------------------------------------------------------------------------
// Constants
// --------------------------------------------------------------------------

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_KEEPALIVE_MS = 10_000;
export const DEFAULT_EXEC_TIMEOUT_MS = 30_000;
export const MAX_OUTPUT = 1024 * 1024; // 1MB limit per stream
export const MAX_FILE_SIZE = 1024 * 1024; // 1MB
