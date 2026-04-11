/**
 * Generic JSON file persistence with atomic writes.
 *
 * Replaces the duplicated readFileSync/writeFileSync/renameSync pattern
 * found in synthetic.ts, agents.ts, and presetOverrides.ts.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Load and parse a JSON file. Returns `fallback` if the file doesn't exist
 * or contains invalid JSON.
 */
export function loadJson<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface SaveJsonOptions {
  /** File permission mode (e.g. 0o600 for secrets). Omit for default. */
  mode?: number;
}

/**
 * Atomically write data as JSON. Writes to a `.tmp` file first, then renames
 * to the target path to prevent partial-write corruption.
 * Creates parent directories if they don't exist.
 */
export function saveJson<T>(filePath: string, data: T, options?: SaveJsonOptions): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp`;
  const writeOpts: { encoding: BufferEncoding; mode?: number } = { encoding: "utf-8" };
  if (options?.mode !== undefined) writeOpts.mode = options.mode;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), writeOpts);
  renameSync(tmpPath, filePath);
}
