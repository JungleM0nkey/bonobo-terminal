import { registerTool } from "../../services/tools/toolExecutor.js";
import { sshManager } from "../../services/ssh/sshManager.js";
import { ptyManager } from "../../services/ptyManager.js";
import { mirrorRunOutput } from "../../services/tools/runOutputMirror.js";
import { str, num, bool } from "../../utils/toolArgs.js";
import { osc633Frames, newToolCallId, previewScript } from "../../utils/osc633.js";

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

  const fullScript = stopOnError
    ? `set -euo pipefail\n${script}`
    : script;

  const callId = newToolCallId();
  ptyManager.writeOutput(
    context.convId,
    osc633Frames.toolStart(callId, "ssh_script", previewScript(script)),
  );

  let result;
  try {
    result = await sshManager.runCommand(connectionId, fullScript, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ptyManager.writeOutput(context.convId, `[error: ${msg}]\n`);
    // Cwd is remote — omit P here.
    ptyManager.writeOutput(context.convId, osc633Frames.toolEnd(1));
    return `Error: ${msg}`;
  }

  // Cwd is remote — pass undefined so toolEnd omits the P frame.
  mirrorRunOutput(context.convId, result, undefined);

  const parts: string[] = [];
  if (result.stdout) parts.push(result.stdout);
  if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
  parts.push(`[exit code: ${result.exitCode}]`);
  return parts.join("\n");
});
