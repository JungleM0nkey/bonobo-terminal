/**
 * Command registry — defines all slash commands, parsing, and the main dispatcher.
 */

import type { SlashCommand, CommandResult } from "./types";
import { getModelOptions, handleModelCommand, handleModelsCommand } from "./modelCommands";
import { handleClearCommand } from "./chatCommands";
import { handleHelpCommand } from "./systemCommands";
import { handleDownloadCommand } from "./downloadCommands";
import { handleApiAddCommand, handleMcpAddCommand } from "./toolCommands";
import { handleSaveKnowledgeCommand } from "./knowledgeCommands";

// ---------------------------------------------------------------------------
// Command definitions
// ---------------------------------------------------------------------------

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
    name: "/capture",
    description: "Open capture overlay (screenshot or screen recording)",
    usage: "/capture",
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
// Execution dispatcher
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
      return handleHelpCommand(SLASH_COMMANDS);
    case "/download":
      return handleDownloadCommand(args);
    case "/capture":
      // Handled by useChatActions (opens overlay) — this is a fallback.
      return { systemMessage: "Capture overlay opened.", toast: true };
    case "/api-add":
      return handleApiAddCommand();
    case "/mcp-add":
      return handleMcpAddCommand();
    case "/save-knowledge":
      return handleSaveKnowledgeCommand(args, conversationId);
    default:
      return { systemMessage: `Unknown command: \`${command}\`\n\nType \`/help\` for available commands.` };
  }
}
