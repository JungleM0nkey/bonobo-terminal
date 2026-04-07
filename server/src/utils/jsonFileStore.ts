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

/**
 * Atomically write data as JSON. Writes to a `.tmp` file first, then renames
 * to the target path to prevent partial-write corruption.
 * Creates parent directories if they don't exist.
 */
export function saveJson<T>(filePath: string, data: T): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  renameSync(tmpPath, filePath);
}
