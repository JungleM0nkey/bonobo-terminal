/**
 * Re-export shim — all logic has moved to ./slashCommands/ modules.
 * This file exists so existing imports from "services/slashCommands" keep working.
 */
export {
  // Types
  type SlashCommand,
  type CommandOption,
  type CommandResult,
  type PresetInfo,
  // Preset cache
  fetchPresets,
  getCachedPresets,
  // Parsing & execution
  SLASH_COMMANDS,
  isSlashCommand,
  parseSlashCommand,
  executeSlashCommand,
  // Utilities
  toMcp2cliTransport,
} from "./slashCommands/index";
