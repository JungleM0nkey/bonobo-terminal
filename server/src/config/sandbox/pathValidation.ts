/**
 * Path validation for sandbox mounts. Resolves symlinks via realpath and
 * rejects paths that escape the allowed roots.
 */

import { existsSync, realpathSync } from "fs";
import { relative } from "path";
import type { ValidatedPaths } from "./types.js";

/**
 * Validate input paths for mounting into the sandbox.
 * Each path is resolved via realpath() and checked against allowed roots.
 * Rejects symlinks that escape allowed directories.
 */
export function validateInputPaths(
  inputs: string[],
  allowedRoots: string[],
): ValidatedPaths {
  const valid: string[] = [];
  const invalid: ValidatedPaths["invalid"] = [];

  for (const inputPath of inputs) {
    if (!inputPath || typeof inputPath !== "string") {
      invalid.push({ path: String(inputPath), reason: "empty or invalid path" });
      continue;
    }

    if (!existsSync(inputPath)) {
      invalid.push({ path: inputPath, reason: "file does not exist" });
      continue;
    }

    let resolved: string;
    try {
      resolved = realpathSync(inputPath);
    } catch { /* expected: broken symlink or permission denied */
      invalid.push({ path: inputPath, reason: "cannot resolve path (broken symlink?)" });
      continue;
    }

    const isAllowed = allowedRoots.some((root) => {
      const rel = relative(root, resolved);
      return !rel.startsWith("..") && !rel.startsWith("/");
    });

    if (!isAllowed) {
      invalid.push({
        path: inputPath,
        reason: `resolves to ${resolved} which is outside allowed directories`,
      });
      continue;
    }

    valid.push(resolved);
  }

  return { valid, invalid };
}
