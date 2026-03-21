/**
 * Slash command system — intercepts "/command" messages in the chat input
 * and handles them client-side instead of sending to the LLM.
 */

import { useAppStore } from "../stores/appStore";
import { apiFetch } from "./api";
import { startDownload } from "./downloadService";
import { exportChat } from "./knowledgeService";
import type { WidgetData, McpPickerWidget } from "../types/chat";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SlashCommand {
  name: string;
  description: string;
  usage: string;
  /** Subcommands or argument options for autocomplete */
  getOptions?: () => Promise<CommandOption[]>;
}

export interface CommandOption {
  value: string;
  label: string;
  description?: string;
}

export interface CommandResult {
  /** Message to show in the chat as a system notification */
  systemMessage: string;
  /** If true, show as a floating toast instead of a chat message */
  toast?: boolean;
  /** Interactive widget to render below the system message */
  widget?: WidgetData;
}

export interface PresetInfo {
  id: string;
  label: string;
  description: string;
  remote?: boolean;
}

// ---------------------------------------------------------------------------
// Preset cache
// ---------------------------------------------------------------------------

let cachedPresets: PresetInfo[] = [];

export async function fetchPresets(): Promise<PresetInfo[]> {
  try {
    const res = await apiFetch("/api/llama/presets");
    cachedPresets = await res.json();
    return cachedPresets;
  } catch {
    return cachedPresets;
  }
}

export function getCachedPresets(): PresetInfo[] {
  return cachedPresets;
}

// ---------------------------------------------------------------------------
// Command definitions
// ---------------------------------------------------------------------------

async function getModelOptions(): Promise<CommandOption[]> {
  const presets = cachedPresets.length > 0 ? cachedPresets : await fetchPresets();
  const current = useAppStore.getState().model;
  return presets.map((p) => ({
    value: p.id,
    label: p.label,
    description: p.id === current ? "(active)" : p.description,
  }));
}

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    name: "/model",
    description: "Switch model preset",
    usage: "/model <preset-id>",
    getOptions: getModelOptions,
  },
  {
    name: "/models",
    description: "List available models",
    usage: "/models",
  },
  {
    name: "/clear",
    description: "Clear conversation",
    usage: "/clear",
  },
  {
    name: "/help",
    description: "Show commands",
    usage: "/help",
  },
  {
    name: "/download",
    description: "Download a file",
    usage: "/download <url>",
  },
  {
    name: "/screenshot",
    description: "Copy chat as image to clipboard",
    usage: "/screenshot [save]",
  },
  {
    name: "/resources",
    description: "Toggle system resource monitor",
    usage: "/resources",
  },
  {
    name: "/dump",
    description: "Export debug dump for current conversation",
    usage: "/dump",
  },
  {
    name: "/api-add",
    description: "Add an API profile for ocli",
    usage: "/api-add",
  },
  {
    name: "/mcp-add",
    description: "Add an MCP server as a CLI tool source",
    usage: "/mcp-add",
  },
  {
    name: "/save-knowledge",
    description: "Save conversation to knowledge base",
    usage: "/save-knowledge [last N]",
  },
];

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export function isSlashCommand(input: string): boolean {
  return /^\s*\/[a-z]/i.test(input);
}

export function parseSlashCommand(input: string): { command: string; args: string } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;

  const spaceIdx = trimmed.indexOf(" ");
  if (spaceIdx === -1) {
    return { command: trimmed.toLowerCase(), args: "" };
  }
  return {
    command: trimmed.slice(0, spaceIdx).toLowerCase(),
    args: trimmed.slice(spaceIdx + 1).trim(),
  };
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export async function executeSlashCommand(
  command: string,
  args: string,
  conversationId: string | null,
): Promise<CommandResult> {
  switch (command) {
    case "/model":
      return handleModelCommand(args);
    case "/models":
      return handleModelsCommand();
    case "/clear":
      return handleClearCommand(conversationId);
    case "/help":
      return handleHelpCommand();
    case "/download":
      return handleDownloadCommand(args);
    case "/screenshot":
      // Handled by ChatPanel (needs DOM access) — this is a fallback
      return { systemMessage: "Screenshot captured.", toast: true };
    case "/api-add":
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
    case "/mcp-add":
      return handleMcpAddCommand();
    case "/save-knowledge":
      return handleSaveKnowledgeCommand(args, conversationId);
    default:
      return { systemMessage: `Unknown command: \`${command}\`\n\nType \`/help\` for available commands.` };
  }
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------

async function handleModelCommand(args: string): Promise<CommandResult> {
  if (!args) {
    const current = useAppStore.getState().model;
    const presets = cachedPresets.length > 0 ? cachedPresets : await fetchPresets();
    const preset = presets.find((p) => p.id === current);
    return {
      systemMessage: preset
        ? `Current model: **${preset.label}** (\`${preset.id}\`)\nUse \`/model <id>\` to switch. Type \`/models\` to list all.`
        : `No model selected. Use \`/model <id>\` to set one.`,
    };
  }

  const presets = cachedPresets.length > 0 ? cachedPresets : await fetchPresets();
  const target = presets.find(
    (p) => p.id === args || p.id === args.toLowerCase() || p.label.toLowerCase() === args.toLowerCase(),
  );

  if (!target) {
    const suggestions = presets
      .filter((p) => p.id.includes(args.toLowerCase()) || p.label.toLowerCase().includes(args.toLowerCase()))
      .slice(0, 5);
    const hint = suggestions.length > 0
      ? `\n\nDid you mean:\n\n| ID | Label |\n|----|-------|\n${suggestions.map((p) => `| \`${p.id}\` | ${p.label} |`).join("\n")}`
      : `\n\nType \`/models\` to see all available presets.`;
    return { systemMessage: `Unknown model: \`${args}\`${hint}` };
  }

  // Update frontend state
  const store = useAppStore.getState();
  store.setModel(target.id, target.label);
  store.setPresetIsRemote(target.remote === true);

  // Trigger backend swap (works for both local and remote)
  try {
    await apiFetch("/api/llama/swap", {
      method: "POST",
      body: JSON.stringify({ presetId: target.id }),
    });
  } catch {
    // Best-effort — per-request model param will still route correctly
  }

  const badge = target.remote ? "remote" : "local";
  return { systemMessage: `Switched to **${target.label}** [${badge}]`, toast: true };
}

async function handleModelsCommand(): Promise<CommandResult> {
  const presets = cachedPresets.length > 0 ? cachedPresets : await fetchPresets();
  const current = useAppStore.getState().model;

  const rows = presets.map((p) => {
    const status = p.id === current ? "**active**" : "";
    const badge = p.remote ? "remote" : "local";
    return `| \`${p.id}\` | ${p.label} | ${badge} | ${status} |`;
  });

  const table = [
    "| ID | Label | Type | Status |",
    "|----|-------|------|--------|",
    ...rows,
  ].join("\n");

  return { systemMessage: `**Available Models**\n\n${table}` };
}

function handleClearCommand(conversationId: string | null): CommandResult {
  if (conversationId) {
    useAppStore.getState().removeConversation(conversationId);
  }
  return { systemMessage: "Conversation cleared." };
}

function handleHelpCommand(): CommandResult {
  const rows = SLASH_COMMANDS.map(
    (c) => `| \`${c.usage}\` | ${c.description} |`,
  );
  const table = [
    "| Command | Description |",
    "|---------|-------------|",
    ...rows,
  ].join("\n");
  return { systemMessage: `**Commands**\n\n${table}` };
}

async function handleDownloadCommand(args: string): Promise<CommandResult> {
  const url = args.trim();
  if (!url) {
    return { systemMessage: "Usage: `/download <url>`\n\nExample: `/download https://example.com/model.gguf`" };
  }

  try {
    new URL(url);
  } catch {
    return { systemMessage: `Invalid URL: \`${url}\`` };
  }

  try {
    const item = await startDownload(url);
    useAppStore.getState().addDownload(item);

    return {
      systemMessage: `Download started: **${item.filename}**\n\nCheck the Downloads tab for progress.`,
      toast: true,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start download";
    return { systemMessage: `Download failed: ${message}` };
  }
}

// ---------------------------------------------------------------------------
// /mcp-add — interactive MCP server picker
// ---------------------------------------------------------------------------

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

async function handleMcpAddCommand(): Promise<CommandResult> {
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

// ---------------------------------------------------------------------------
// /save-knowledge — export conversation to knowledge base
// ---------------------------------------------------------------------------

async function handleSaveKnowledgeCommand(args: string, conversationId: string | null): Promise<CommandResult> {
  if (!conversationId) {
    return { systemMessage: "No active conversation to export." };
  }

  const conv = useAppStore.getState().conversations.get(conversationId);
  if (!conv || !conv.messages || conv.messages.length === 0) {
    return { systemMessage: "Conversation has no messages to export." };
  }

  // Parse optional "last N" argument
  let lastN: number | undefined;
  const match = args.match(/^last\s+(\d+)$/i);
  if (match) {
    lastN = parseInt(match[1], 10);
  }

  // Serialize messages to plain text (strip tool calls, images)
  const messages = conv.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role,
      content: typeof m.content === "string"
        ? m.content
        : (Array.isArray(m.content)
            ? (m.content as Array<{ type: string; text?: string }>)
                .filter((p) => p.type === "text" && p.text)
                .map((p) => p.text!)
                .join("\n") || "[non-text content]"
            : "[non-text content]"),
    }));

  if (messages.length === 0) {
    return { systemMessage: "No text messages to export." };
  }

  try {
    const result = await exportChat(conversationId, messages, lastN);
    if (result.duplicate) {
      return { systemMessage: "This conversation is already in the knowledge base.", toast: true };
    }
    return {
      systemMessage: `Saved to knowledge base: **${result.filename}** (${result.chunkCount} chunks)`,
      toast: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Export failed";
    return { systemMessage: `Failed to save: ${msg}` };
  }
}
