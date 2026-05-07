import { MELMBOX_SSH, SSH_CONNECT_TIMEOUT } from "./constants.js";
import type { SshResult } from "./types.js";

/**
 * Execute a command on melmbox via SSH using Bun.spawn.
 * Returns stdout, stderr and exit code.
 */
export async function sshExec(command: string): Promise<SshResult> {
  const proc = Bun.spawn(
    [
      "ssh",
      "-o", `ConnectTimeout=${SSH_CONNECT_TIMEOUT}`,
      "-o", "BatchMode=yes",
      MELMBOX_SSH,
      command,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
}
