import { resolve, relative } from "path";
import { realpathSync } from "fs";

/**
 * Validate that a resolved path stays within the allowed base directory.
 * Follows symlinks via realpathSync to prevent symlink-based path traversal.
 * Returns null if valid, or an error message string if invalid.
 */
export function validatePath(baseCwd: string, targetPath: string): string | null {
  const fullPath = resolve(baseCwd, targetPath);
  let realPath: string;
  try {
    realPath = realpathSync(fullPath);
  } catch {
    return `Error: file not found: ${fullPath}`;
  }
  const rel = relative(baseCwd, realPath);
  if (rel.startsWith("..") || rel.startsWith("/")) {
    return "Error: path must be within the working directory";
  }
  return null;
}
