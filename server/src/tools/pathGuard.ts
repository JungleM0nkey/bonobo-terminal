import { resolve, relative, dirname, posix } from "path";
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
    // Before returning "not found", check if the path would escape cwd
    const rel = relative(baseCwd, fullPath);
    if (rel.startsWith("..") || rel.startsWith("/")) {
      return "Error: path is outside the conversation cwd; use exec_command with cat/head to read paths elsewhere on the host";
    }
    return `Error: file not found: ${fullPath}`;
  }
  const rel = relative(baseCwd, realPath);
  if (rel.startsWith("..") || rel.startsWith("/")) {
    return "Error: path is outside the conversation cwd; use exec_command with cat/head to read paths elsewhere on the host";
  }
  return null;
}

/**
 * Validate a path for write operations. Unlike validatePath, this handles
 * nonexistent files by resolving the parent directory instead.
 * Returns null if valid, or an error message string if invalid.
 */
export function validatePathForWrite(baseCwd: string, targetPath: string): string | null {
  const fullPath = resolve(baseCwd, targetPath);
  let realPath: string;
  try {
    realPath = realpathSync(fullPath);
  } catch {
    try {
      const realParent = realpathSync(dirname(fullPath));
      realPath = resolve(realParent, fullPath.split("/").pop()!);
    } catch {
      // Neither the file nor its parent directory exist yet. Fall through
      // with the unresolved path — the relative() check below will still
      // catch any ".." escape attempts against baseCwd.
      realPath = fullPath;
    }
  }
  const rel = relative(baseCwd, realPath);
  if (rel.startsWith("..") || rel.startsWith("/")) {
    return "Error: path is outside the conversation cwd; use exec_command with cat/head to read paths elsewhere on the host";
  }
  return null;
}

const BLOCKED_REMOTE_PREFIXES = ["/proc", "/sys", "/dev"];

/**
 * Validate a remote (SSH) path. Must be absolute and not target
 * blocked system directories. Returns null if valid, or an error message.
 */
export function validateRemotePath(remotePath: string): string | null {
  if (remotePath.includes("\0")) return "Error: invalid path (null byte)";
  if (!remotePath.startsWith("/")) return "Error: remote path must be absolute";
  const normalized = posix.normalize(remotePath);
  if (BLOCKED_REMOTE_PREFIXES.some((p) => normalized.startsWith(p + "/") || normalized === p)) {
    return "Error: access to system directories is not permitted";
  }
  return null;
}
