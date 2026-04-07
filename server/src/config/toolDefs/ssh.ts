import type { ToolDefinition } from "../../types/index.js";

// SSH tools -- loaded when message mentions ssh/remote/server/tunnel
export const SSH_TOOLS: ToolDefinition[] = [
  {
    name: "ssh_connect",
    description: "Connect to remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        host: { type: "string" },
        user: { type: "string" },
        port: { type: "integer" },
        password: { type: "string" },
        key_path: { type: "string" },
        use_agent: { type: "boolean" },
      },
      required: ["host"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_run",
    description: "Run command on remote SSH host. Do not run interactive or long-running commands (tail -f, watch, top, etc.) -- they will timeout after 30s.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string" },
        command: { type: "string" },
        timeout_ms: { type: "integer" },
      },
      required: ["connection_id", "command"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_script",
    description:
      "Execute a multi-line bash script on a remote SSH host in a single call. " +
      "Use this instead of chaining multiple ssh_run calls -- it requires only one approval " +
      "for the entire script. By default, scripts run with `set -euo pipefail` (stop on " +
      "first error). Set stop_on_error=false for audit-style scripts where some commands " +
      "may fail. Do not use for interactive commands.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string", description: "Active SSH connection UUID from ssh_connect." },
        script: { type: "string", description: "Multi-line bash script to execute on the remote host." },
        stop_on_error: {
          type: "boolean",
          description: "Prepend `set -euo pipefail` to stop on first error. Default: true. Set to false for audit scripts where failures are expected.",
        },
        timeout_ms: {
          type: "integer",
          description: "Execution timeout in milliseconds. Default: 120000 (2 min). Max: 600000 (10 min).",
        },
      },
      required: ["connection_id", "script"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_read_file",
    description: "Read file on remote host.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string" },
        remote_path: { type: "string" },
      },
      required: ["connection_id", "remote_path"],
    },
    riskTier: "read",
  },
  {
    name: "ssh_write_file",
    description: "Write file on remote host.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string" },
        remote_path: { type: "string" },
        content: { type: "string" },
      },
      required: ["connection_id", "remote_path", "content"],
    },
    riskTier: "write",
  },
  {
    name: "ssh_tunnel",
    description: "Create SSH port-forwarding tunnel.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string" },
        local_port: { type: "integer" },
        remote_host: { type: "string", description: "Target host on the remote side to forward to. Defaults to localhost on the remote side if omitted." },
        remote_port: { type: "integer" },
      },
      required: ["connection_id", "local_port", "remote_port"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_list_connections",
    description: "List active SSH connections.",
    parameters: { type: "object", properties: {} },
    riskTier: "read",
  },
  {
    name: "ssh_disconnect",
    description: "Close SSH connection and its tunnels.",
    parameters: {
      type: "object",
      properties: {
        connection_id: { type: "string" },
      },
      required: ["connection_id"],
    },
    riskTier: "write",
  },
];
