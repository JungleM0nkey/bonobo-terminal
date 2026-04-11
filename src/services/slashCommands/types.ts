/**
 * Shared types for the slash command system.
 */

import type { WidgetData } from "../../types/chat";

// SlashCommand and CommandOption are now in @bonobo/ui
export type { SlashCommand, CommandOption } from "@bonobo/ui";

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
  vision?: boolean;
}
