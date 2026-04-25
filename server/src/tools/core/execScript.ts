import { registerTool } from "../../services/tools/toolExecutor.js";
import { runShell } from "../../services/tools/runAsUser.js";
import { ptyManager } from "../../services/ptyManager.js";
import { truncateContent } from "../../services/chat/contextManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { bool } from "../../utils/toolArgs.js";
import { DIM, CYAN, RED, RESET } from "../../utils/ansi.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const MIN_TIMEOUT_MS = 5_000;
const MAX_COMMANDS = 10;
const PER_COMMAND_TIMEOUT_MS = 30_000;
const PER_COMMAND_MAX_CHARS = 4000;

registerTool("exec_script", async (args, context) => {
  const hasScript = typeof args.script === "string" && (args.script as string).trim().length > 0;
  const hasCommands = Array.isArray(args.commands);

  // Validation gate: exactly one mode must be specified.
  if (!hasScript && !hasCommands) {
    return "Error: provide either script (multi-line string) or commands (array).";
  }
  if (hasScript && hasCommands) {
    return "Error: provide exactly one of script or commands, not both.";
  }

  const stopOnError = bool(args, "stop_on_error", true);

  if (hasCommands) {
    return await runCommandsMode(args.commands as unknown[], stopOnError, context);
  }

  return await runScriptMode(args.script as string, stopOnError, args.timeout_ms, context);
});

async function runScriptMode(
  script: string,
  stopOnError: boolean,
  rawTimeout: unknown,
  context: { convId: string; cwd: string },
): Promise<string> {
  const timeout = typeof rawTimeout === "number" ? rawTimeout : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(timeout, MAX_TIMEOUT_MS));

  const fullScript = stopOnError ? `set -euo pipefail\n${script}` : script;

  // Mirror preview to terminal
  const previewLines = script.split("\n").slice(0, 3);
  const preview = previewLines.join("\n");
  const ellipsis = script.split("\n").length > 3 ? "\n..." : "";
  const termHeader = [
    `\r\n${DIM}──── AI: exec_script ────${RESET}`,
    `${CYAN}$ ${preview}${ellipsis}${RESET}`,
  ].join("\r\n");
  ptyManager.writeOutput(context.convId, termHeader);

  let result;
  try {
    result = await runShell(fullScript, { cwd: context.cwd, timeout: timeoutMs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ptyManager.writeOutput(context.convId, `\r\n${RED}[error: ${msg}]${RESET}\r\n${DIM}──────────────────────────${RESET}\r\n`);
    return `Error: ${msg}`;
  }

  const parts: string[] = [];
  if (result.stdout) parts.push(result.stdout);
  if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
  parts.push(`[exit code: ${result.exitCode}]`);

  // Mirror output
  const termOutput: string[] = [];
  if (result.stdout) {
    for (const line of result.stdout.split("\n").slice(0, 50)) termOutput.push(line);
    if (result.stdout.split("\n").length > 50) {
      termOutput.push(`${DIM}... (${result.stdout.split("\n").length - 50} more lines)${RESET}`);
    }
  }
  if (result.stderr) {
    for (const line of result.stderr.split("\n").slice(0, 10)) {
      termOutput.push(`${RED}${line}${RESET}`);
    }
  }
  if (result.exitCode !== 0) termOutput.push(`${RED}exit ${result.exitCode}${RESET}`);
  termOutput.push(`${DIM}──────────────────────────${RESET}\r\n`);
  ptyManager.writeOutput(context.convId, "\r\n" + termOutput.join("\r\n"));

  return parts.join("\n");
}

async function runCommandsMode(
  raw: unknown[],
  stopOnError: boolean,
  context: { convId: string; cwd: string },
): Promise<string> {
  if (raw.length === 0) {
    return "Error: commands must be a non-empty array.";
  }
  if (raw.length > MAX_COMMANDS) {
    return `Error: too many commands (${raw.length}). Maximum is ${MAX_COMMANDS}.`;
  }

  const commands = raw.map(String);
  const results: string[] = [];

  for (let i = 0; i < commands.length; i++) {
    const command = commands[i];
    if (!command.trim()) {
      results.push(`[command ${i + 1}/${commands.length}]: (empty)\nexit_code: -1\nstderr: empty command\n---`);
      if (stopOnError) break;
      continue;
    }

    try {
      // Per-command auto-pick: non-sudo commands sandbox; sudo commands
      // bypass to runAsUser. CLAUDE.md says commands-mode has "no sudo
      // support" but the auto-picker handles it gracefully if it appears.
      const result = await runShell(command, { cwd: context.cwd, timeout: PER_COMMAND_TIMEOUT_MS });

      // Mirror to terminal panel
      const lines: string[] = [];
      lines.push(`\r\n${DIM}──── AI: exec_script ${i + 1}/${commands.length} ────${RESET}`);
      lines.push(`${CYAN}$ ${command}${RESET}`);
      if (result.stdout) for (const line of result.stdout.split("\n")) lines.push(line);
      if (result.stderr) for (const line of result.stderr.split("\n")) lines.push(`${RED}${line}${RESET}`);
      if (result.exitCode !== 0) lines.push(`${RED}exit ${result.exitCode}${RESET}`);
      lines.push(`${DIM}──────────────────────────${RESET}\r\n`);
      ptyManager.writeOutput(context.convId, lines.join("\r\n"));

      const parts: string[] = [`[command ${i + 1}/${commands.length}]: ${command}`, `exit_code: ${result.exitCode}`];
      if (result.stdout) parts.push(`stdout:\n${truncateContent(result.stdout, PER_COMMAND_MAX_CHARS, 0.4)}`);
      if (result.stderr) parts.push(`stderr:\n${truncateContent(result.stderr, PER_COMMAND_MAX_CHARS, 0.4)}`);
      parts.push("---");
      results.push(parts.join("\n"));

      if (stopOnError && result.exitCode !== 0) break;
    } catch (err) {
      results.push(`[command ${i + 1}/${commands.length}]: ${command}\nexit_code: -1\nstderr: ${getErrorMessage(err)}\n---`);
      if (stopOnError) break;
    }
  }

  return results.join("\n\n");
}
