import { forwardRef } from "react";
import { SlashCommandMenu as BaseSlashCommandMenu } from "@bonobo/ui";
import type { SlashCommandMenuHandle } from "@bonobo/ui";
import { SLASH_COMMANDS } from "../../../services/slashCommands";

export type { SlashCommandMenuHandle };

interface AppSlashCommandMenuProps {
  input: string;
  onSelect: (value: string) => void;
  visible: boolean;
}

export const SlashCommandMenu = forwardRef<SlashCommandMenuHandle, AppSlashCommandMenuProps>(
  function SlashCommandMenu(props, ref) {
    return <BaseSlashCommandMenu {...props} commands={SLASH_COMMANDS} ref={ref} />;
  }
);
