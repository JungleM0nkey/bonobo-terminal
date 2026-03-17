/**
 * Search PATH for the first available binary from a list of candidate names.
 * Returns the full path to the first found binary, or null if none are available.
 */
export async function findBinaryInPath(names: string[]): Promise<string | null> {
  for (const name of names) {
    try {
      const proc = Bun.spawn(["which", name], { stdout: "pipe", stderr: "ignore" });
      const out = await new Response(proc.stdout).text();
      await proc.exited;
      if (proc.exitCode === 0 && out.trim()) return out.trim();
    } catch { /* not found, try next */ }
  }
  return null;
}
