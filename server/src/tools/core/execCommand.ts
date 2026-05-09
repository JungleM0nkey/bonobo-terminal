import { registerTool } from "../../services/tools/toolExecutor.js";
import { runAsUser, runShell, looksLikeSudo } from "../../services/tools/runAsUser.js";
import { ptyManager } from "../../services/ptyManager.js";
import { sudoCache } from "../../services/sudoCache.js";
import { requestSudoPassword } from "../../ws/approvalHandler.js";
import { osc633Frames } from "../../utils/osc633.js";

/**
 * Rewrite a command to use `sudo -S` so the password can be piped via stdin.
 * -S tells sudo to read the password from stdin instead of /dev/tty.
 */
function rewriteSudoForStdin(command: string): string {
  return command.replace(/\bsudo\b/g, "sudo -S");
}

/**
 * Strip the sudo password prompt from stderr so it doesn't leak
 * into the chat or terminal output.
 */
function stripSudoPrompt(stderr: string): string {
  return stderr
    .split("\n")
    .filter((line) => !line.startsWith("[sudo] password for "))
    .join("\n");
}

registerTool(
  "exec_command",
  async (args, context) => {
    const command = String(args.command ?? "");
    if (!command) {
      return "Error: no command provided";
    }

    const timeoutMs = Math.min(Number(args.timeout_ms) || 30000, 300_000);
    const needsSudo = looksLikeSudo(command);

    let stdinData: string | undefined;

    if (needsSudo) {
      // Check the session cache first
      let password = sudoCache.get(context.convId);

      if (!password) {
        // Ask the user for the password via WebSocket
        password = await requestSudoPassword(context.convId, command);
        if (!password) {
          return "Error: sudo password not provided (cancelled by user)";
        }
        sudoCache.set(context.convId, password);
      }

      // sudo -S expects password followed by newline on stdin
      stdinData = password + "\n";
    }

    const actualCommand = needsSudo ? rewriteSudoForStdin(command) : command;

    // Open a tool block for the terminal renderer / block store. The block
    // accumulates the raw stdout/stderr printed below until `toolEnd` closes.
    // Reuse the LLM-assigned tool-call id so the prior approval block
    // (T;approval;<id>) and this tool block (T;tool;<id>) share an id —
    // the renderer correlates them via `BlockOverlay.findById`.
    const callId = context.toolCallId;
    ptyManager.writeOutput(
      context.convId,
      osc633Frames.toolStart(callId, "exec_command", command),
    );

    // Sudo path stays on runAsUser directly (cap-drop ALL is incompatible
    // with sudo). Non-sudo commands route through runShell, which auto-picks
    // the bwrap exec_profile sandbox when available.
    const runner = needsSudo ? runAsUser : runShell;
    const result = await runner(actualCommand, {
      cwd: context.cwd,
      timeout: timeoutMs,
      stdin: stdinData,
    });

    // If sudo returned auth failure, clear the cached password so user is re-prompted
    if (needsSudo && result.exitCode !== 0 && result.stderr.includes("incorrect password attempt")) {
      sudoCache.clear(context.convId);
    }

    const cleanStderr = needsSudo ? stripSudoPrompt(result.stderr) : result.stderr;

    // Mirror raw output (no decorators) to the terminal. The block is open
    // so this content lands inside it; OSC 633 D below closes it.
    if (result.stdout) {
      ptyManager.writeOutput(context.convId, result.stdout);
    }
    if (cleanStderr) {
      ptyManager.writeOutput(context.convId, cleanStderr);
    }
    ptyManager.writeOutput(
      context.convId,
      osc633Frames.toolEnd(result.exitCode, context.cwd),
    );

    // Return to chat (unchanged format)
    const parts: string[] = [];

    if (result.stdout) {
      parts.push(result.stdout);
    }
    if (cleanStderr) {
      parts.push(`[stderr] ${cleanStderr}`);
    }

    parts.push(`[exit code: ${result.exitCode}]`);

    return parts.join("\n");
  }
);
