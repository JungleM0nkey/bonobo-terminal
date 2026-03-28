/**
 * System/info commands: /help
 */

import type { SlashCommand, CommandResult } from "./types";

export function handleHelpCommand(commands: SlashCommand[]): CommandResult {
  const rows = commands.map(
    (c) => `| \`${c.usage}\` | ${c.description} |`,
  );
  const table = [
    "| Command | Description |",
    "|---------|-------------|",
    ...rows,
  ].join("\n");
  return { systemMessage: `**Commands**\n\n${table}` };
}
