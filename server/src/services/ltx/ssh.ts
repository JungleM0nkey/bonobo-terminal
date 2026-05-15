import { getLtxSshAlias, SSH_CONNECT_TIMEOUT } from "./constants.js";
import type { SshResult } from "./types.js";

/**
 * Execute a command on the video-gen-bound host via SSH using Bun.spawn.
 * Resolves the SSH alias from the host store on every call so a binding
 * change takes effect without a restart. Returns a synthetic exit-1 result
 * when video-gen is unbound rather than spawning ssh with no target.
 */
export async function sshExec(command: string): Promise<SshResult> {
  const sshTarget = getLtxSshAlias();
  if (!sshTarget) {
    return {
      stdout: "",
      stderr: "[ltx] video-gen capability is not bound; cannot spawn ssh",
      exitCode: 1,
    };
  }
  const proc = Bun.spawn(
    [
      "ssh",
      "-o", `ConnectTimeout=${SSH_CONNECT_TIMEOUT}`,
      "-o", "BatchMode=yes",
      sshTarget,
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
