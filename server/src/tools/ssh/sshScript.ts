import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";
import { ptyManager } from "../../services/ptyManager.js";
import { str, num, bool } from "../../utils/toolArgs.js";
import { DIM, CYAN, RED, RESET } from "../../utils/ansi.js";

/** Default timeout for scripts: 2 minutes (vs 30s for ssh_run). */
const DEFAULT_TIMEOUT_MS = 120_000;
/** Absolute max timeout: 10 minutes. */
const MAX_TIMEOUT_MS = 600_000;
/** Minimum timeout: 5 seconds. */
const MIN_TIMEOUT_MS = 5_000;

registerTool("ssh_script", async (args, context) => {
  const connectionId = str(args, "connection_id");
  if (!connectionId) {
    return "Error: no connection_id provided";
  }

  const script = str(args, "script");
  if (!script.trim()) {
    return "Error: no script provided";
  }

  const stopOnError = bool(args, "stop_on_error", true);
  const rawTimeout = args.timeout_ms ? num(args, "timeout_ms", DEFAULT_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(rawTimeout, MAX_TIMEOUT_MS));

  // Prepend strict mode if requested
  const fullScript = stopOnError
    ? `set -euo pipefail\n${script}`
    : script;

  // Mirror script preview to terminal panel
  const previewLines = script.split("\n").slice(0, 3);
  const preview = previewLines.join("\n");
  const ellipsis = script.split("\n").length > 3 ? "\n..." : "";
  const termHeader = [
    `\r\n${DIM}──── AI: ssh_script ────${RESET}`,
    `${CYAN}$ ${preview}${ellipsis}${RESET}`,
  ].join("\r\n");
  ptyManager.writeOutput(context.convId, termHeader);

  let result;
  try {
    result = await sshManager.runCommand(connectionId, fullScript, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ptyManager.writeOutput(context.convId, `\r\n${RED}[error: ${msg}]${RESET}\r\n${DIM}──────────────────────────${RESET}\r\n`);
    return `Error: ${msg}`;
  }

  // Build output for LLM (same format as ssh_run)
  const parts: string[] = [];
  if (result.stdout) {
    parts.push(result.stdout);
  }
  if (result.stderr) {
    parts.push(`[stderr]\n${result.stderr}`);
  }
  parts.push(`[exit code: ${result.exitCode}]`);

  // Mirror result to terminal
  const termOutput: string[] = [];
  if (result.stdout) {
    for (const line of result.stdout.split("\n").slice(0, 50)) {
      termOutput.push(line);
    }
    if (result.stdout.split("\n").length > 50) {
      termOutput.push(`${DIM}... (${result.stdout.split("\n").length - 50} more lines)${RESET}`);
    }
  }
  if (result.stderr) {
    for (const line of result.stderr.split("\n").slice(0, 10)) {
      termOutput.push(`${RED}${line}${RESET}`);
    }
  }
  if (result.exitCode !== 0) {
    termOutput.push(`${RED}exit ${result.exitCode}${RESET}`);
  }
  termOutput.push(`${DIM}──────────────────────────${RESET}\r\n`);
  ptyManager.writeOutput(context.convId, "\r\n" + termOutput.join("\r\n"));

  return parts.join("\n");
});
