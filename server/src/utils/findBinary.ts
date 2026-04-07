import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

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

/**
 * Search a directory tree for a named binary, up to maxDepth levels deep.
 * Returns the absolute path to the first match, or null if not found.
 *
 * Used by the ik_llama.cpp updater and llamaManager — ZIP archives from
 * ik_llama.cpp nest the binary (e.g. build/bin/llama-server).
 */
export function findBinaryInDir(dir: string, name: string, maxDepth: number): string | null {
  const topLevel = join(dir, name);
  if (existsSync(topLevel)) return topLevel;

  function search(d: string, depth: number): string | null {
    if (depth <= 0) return null;
    try {
      const entries = readdirSync(d, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name === name) return join(d, entry.name);
      }
      for (const entry of entries) {
        if (entry.isDirectory() || entry.isSymbolicLink()) {
          const found = search(join(d, entry.name), depth - 1);
          if (found) return found;
        }
      }
    } catch { /* permission error, etc. */ }
    return null;
  }

  return search(dir, maxDepth);
}
