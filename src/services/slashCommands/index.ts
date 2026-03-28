/**
 * Barrel re-export — preserves the exact public API of the old monolithic slashCommands.ts.
 */

// Types
export type { SlashCommand, CommandOption, CommandResult, PresetInfo } from "./types";

// Preset cache
export { fetchPresets, getCachedPresets } from "./cache";

// Parsing and execution
export { SLASH_COMMANDS, isSlashCommand, parseSlashCommand, executeSlashCommand } from "./registry";

// Utilities used by other components
export { toMcp2cliTransport } from "./toolCommands";
