import { registerTool } from "../../services/tools/toolExecutor.js";
import { browserService } from "../../services/browserService.js";

registerTool("browse_web", async (args, _context) => {
  const commands = args.commands;

  if (!Array.isArray(commands) || commands.length === 0) {
    return "Error: commands must be a non-empty array of agent-browser commands";
  }

  // Validate that every entry is a string
  for (let i = 0; i < commands.length; i++) {
    if (typeof commands[i] !== "string" || (commands[i] as string).trim() === "") {
      return `Error: commands[${i}] must be a non-empty string`;
    }
  }

  const result = await browserService.executeCommands(commands as string[]);

  if (!result.success) {
    const parts = [`Error: ${result.error}`];
    if (result.output) parts.push(result.output);
    return parts.join("\n");
  }

  // Truncate to avoid token explosion
  const maxLen = 10_000;
  return result.output.length > maxLen
    ? result.output.slice(0, maxLen) + "\n\n[Truncated]"
    : result.output;
});
