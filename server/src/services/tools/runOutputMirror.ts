import { ptyManager } from "../ptyManager.js";
import { osc633Frames } from "../../utils/osc633.js";

/**
 * Mirror a completed shell-style command result into the terminal display
 * inside an open OSC 633 tool block. Trims very long stdout/stderr to avoid
 * dumping thousands of lines.
 *
 * The caller has already emitted `osc633Frames.toolStart(...)`. This writes
 * the raw output bytes plus the closing `osc633Frames.toolEnd(...)`.
 */
export function mirrorRunOutput(
  convId: string,
  result: { stdout: string; stderr: string; exitCode: number },
  cwd: string | undefined,
): void {
  if (result.stdout) {
    const lines = result.stdout.split("\n");
    const head = lines.slice(0, 50).join("\n");
    ptyManager.writeOutput(convId, head);
    if (lines.length > 50) {
      ptyManager.writeOutput(convId, `\n... (${lines.length - 50} more lines)\n`);
    }
  }
  if (result.stderr) {
    const tail = result.stderr.split("\n").slice(0, 10).join("\n");
    ptyManager.writeOutput(convId, "\n" + tail);
  }
  ptyManager.writeOutput(convId, osc633Frames.toolEnd(result.exitCode, cwd));
}
