/**
 * Default MCP server configurations.
 *
 * Extracted from mcpClient.ts so that server configs live alongside
 * other static configuration (model presets, network registry, etc.).
 */

import type { McpServerConfig } from "../services/mcp/mcpClient.js";
import { MELMBOX_HOST, RAIDBOX_HOST } from "./networkRegistry.js";

export const DEFAULT_MCP_SERVERS: McpServerConfig[] = [
  {
    name: "crawl4ai",
    transport: "sse",
    url:
      process.env.CRAWL4AI_MCP_URL ?? `http://${MELMBOX_HOST}:11235/mcp/sse`,
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 3,
  },
  {
    name: "airis",
    transport: "sse",
    url:
      process.env.AIRIS_MCP_URL ?? `http://${MELMBOX_HOST}:9400/sse`,
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 5,
  },
  {
    name: "searxng",
    transport: "streamable-http",
    url:
      process.env.SEARXNG_MCP_URL ?? `http://${RAIDBOX_HOST}:3000/mcp`,
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 3,
  },
  {
    name: "metube",
    transport: "stdio",
    command: "uvx",
    args: ["--from", "/home/ishevchenko/metube-mcp", "metube-mcp"],
    env: { METUBE_URL: process.env.METUBE_URL ?? `http://${MELMBOX_HOST}:8081` },
    enabled: true,
    autoReconnect: true,
    maxReconnectAttempts: 3,
  },
];
