/**
 * Tool-related commands: /mcp-add, /api-add
 */

import { apiFetch } from "../api";
import type { CommandResult } from "./types";
import type { McpPickerWidget } from "../../types/chat";

interface McpServerInfo {
  name: string;
  connected: boolean;
  transport?: string;
  url?: string;
  tools: Array<{ name: string; description?: string }>;
}

/** Map native MCP transport to mcp2cli transport value. */
export function toMcp2cliTransport(transport: string): "auto" | "sse" | "streamable" {
  if (transport === "streamable-http") return "streamable";
  if (transport === "sse") return "sse";
  return "auto";
}

export function handleApiAddCommand(): CommandResult {
  return {
    systemMessage:
      `The user wants to add a new API profile via ocli. Guide them through:\n` +
      `1. Profile name (e.g. "gitea", "github")\n` +
      `2. API base URL\n` +
      `3. OpenAPI spec URL — try auto-discovery first:\n` +
      `   Call GET /api/system/cli-tools/discover-spec?baseUrl=<url> to auto-detect the spec.\n` +
      `   If auto-discovery fails, ask the user for the spec URL.\n` +
      `4. Auth: bearer token or basic auth + credentials\n` +
      `5. Access level: "read-only" or "read-write" (read-only profiles are auto-approved)\n` +
      `\n` +
      `Then run: exec_command(command="ocli profiles add <name> --api-base-url <url> --openapi-spec <spec> --api-bearer-token <token>")\n` +
      `After success:\n` +
      `- Call exec_command(command="ocli profiles list") to confirm.\n` +
      `- Set access level via PUT /api/system/cli-tools/access-levels/<name> with body { "accessLevel": "<level>" }\n` +
      `\n` +
      `Tip: Check GET /api/system/cli-tools/suggestions for auto-detected APIs on the network.`,
  };
}

export async function handleMcpAddCommand(): Promise<CommandResult> {
  // Fetch connected MCP servers and registered sources in parallel
  const [serversRes, sourcesRes] = await Promise.allSettled([
    apiFetch("/api/mcp/servers"),
    apiFetch("/api/system/cli-tools/sources"),
  ]);

  let servers: McpServerInfo[] = [];
  if (serversRes.status === "fulfilled" && serversRes.value.ok) {
    servers = await serversRes.value.json();
  }

  // Filter out stdio servers — they have no URL and can't be registered via mcp2cli
  const registrableServers = servers.filter(
    (s) => s.transport && s.transport !== "stdio",
  );

  let registeredNames = new Set<string>();
  if (sourcesRes.status === "fulfilled" && sourcesRes.value.ok) {
    const sources: Array<{ name: string }> = await sourcesRes.value.json();
    registeredNames = new Set(sources.map((s) => s.name));
  }

  if (registrableServers.length === 0) {
    return {
      systemMessage: "No MCP servers are currently connected. Start an MCP server and try again.",
    };
  }

  const widget: McpPickerWidget = {
    type: "mcp-picker",
    servers: registrableServers.map((s) => ({
      name: s.name,
      url: s.url ?? "",
      transport: (s.transport as "sse" | "streamable-http") ?? "sse",
      connected: s.connected,
      toolCount: s.tools.length,
      alreadyRegistered: registeredNames.has(s.name),
    })),
  };

  return {
    systemMessage: "**Add MCP Server** — Select a server to register as a CLI tool source:",
    widget,
  };
}
