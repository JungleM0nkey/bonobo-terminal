import { registerTool } from "../services/toolExecutor.js";
import { runAsUser } from "../services/sandbox.js";
import { ptyManager } from "../services/ptyManager.js";
import { truncateContent } from "../services/contextManager.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const MAX_COMMANDS = 10;
const PER_COMMAND_MAX_CHARS = 4000;

/** ANSI escape helpers for terminal mirroring */
const DIM = "\x1b[2m";
const CYAN = "\x1b[36m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";

registerTool("batch_commands", async (args, context) => {
  const commands = args.commands;

  if (!Array.isArray(commands) || commands.length === 0) {
    return "Error: commands must be a non-empty array of shell command strings";
  }

  if (commands.length > MAX_COMMANDS) {
    return `Error: too many commands (${commands.length}). Maximum is ${MAX_COMMANDS}.`;
  }

  const stopOnError = Boolean(args.stop_on_error);
  const results: string[] = [];

  for (let i = 0; i < commands.length; i++) {
    const command = String(commands[i]);
    if (!command.trim()) {
      results.push(`[command ${i + 1}/${commands.length}]: (empty)\nexit_code: -1\nstderr: empty command\n---`);
      if (stopOnError) break;
      continue;
    }

    try {
      const result = await runAsUser(command, {
        cwd: context.cwd,
        timeout: 30000,
      });

      // Mirror to terminal panel
      const lines: string[] = [];
      lines.push(`\r\n${DIM}──── AI: batch ${i + 1}/${commands.length} ────${RESET}`);
      lines.push(`${CYAN}$ ${command}${RESET}`);
      if (result.stdout) {
        for (const line of result.stdout.split("\n")) lines.push(line);
      }
      if (result.stderr) {
        for (const line of result.stderr.split("\n")) lines.push(`${RED}${line}${RESET}`);
      }
      if (result.exitCode !== 0) {
        lines.push(`${RED}exit ${result.exitCode}${RESET}`);
      }
      lines.push(`${DIM}──────────────────────────${RESET}\r\n`);
      ptyManager.writeOutput(context.convId, lines.join("\r\n"));

      // Build structured output for LLM
      const parts: string[] = [`[command ${i + 1}/${commands.length}]: ${command}`];
      parts.push(`exit_code: ${result.exitCode}`);
      if (result.stdout) {
        parts.push(`stdout:\n${truncateContent(result.stdout, PER_COMMAND_MAX_CHARS, 0.4)}`);
      }
      if (result.stderr) {
        parts.push(`stderr:\n${truncateContent(result.stderr, PER_COMMAND_MAX_CHARS, 0.4)}`);
      }
      parts.push("---");
      results.push(parts.join("\n"));

      if (stopOnError && result.exitCode !== 0) break;
    } catch (err) {
      results.push(
        `[command ${i + 1}/${commands.length}]: ${command}\nexit_code: -1\nstderr: ${getErrorMessage(err)}\n---`
      );
      if (stopOnError) break;
    }
  }

  return results.join("\n\n");
});
