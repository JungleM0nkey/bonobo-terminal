/**
 * Slash command system — intercepts "/command" messages in the chat input
 * and handles them client-side instead of sending to the LLM.
 */

import { useAppStore } from "../stores/appStore";
import { apiFetch } from "./api";
import { startDownload } from "./downloadService";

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
];

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export function isSlashCommand(input: string): boolean {
  return input.trimStart().startsWith("/");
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
      ? `\n\nDid you mean:\n${suggestions.map((p) => `- \`${p.id}\``).join("\n")}`
      : `\n\nType \`/models\` to see all available presets.`;
    return { systemMessage: `Unknown model: \`${args}\`${hint}` };
  }

  // Update frontend state
  useAppStore.getState().setModel(target.id);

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

  const lines = presets.map((p) => {
    const active = p.id === current ? " **(active)**" : "";
    const badge = p.remote ? "remote" : "local";
    return `\`${p.id}\` [${badge}] — ${p.label}${active}`;
  });

  return { systemMessage: `**Available Models**\n\n${lines.join("\n")}` };
}

function handleClearCommand(conversationId: string | null): CommandResult {
  if (conversationId) {
    useAppStore.getState().removeConversation(conversationId);
  }
  return { systemMessage: "Conversation cleared." };
}

function handleHelpCommand(): CommandResult {
  const lines = SLASH_COMMANDS.map((c) => `\`${c.usage}\` — ${c.description}`);
  return { systemMessage: `**Commands**\n\n${lines.join("\n")}` };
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
