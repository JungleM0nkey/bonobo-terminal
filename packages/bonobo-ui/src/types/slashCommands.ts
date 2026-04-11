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
