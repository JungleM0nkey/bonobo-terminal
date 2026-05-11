/**
 * Canonicalize a filesystem-style path for use as a Map key.
 *
 * Rules (kept small — we don't run on Windows today, but this keeps the helper
 * tidy and avoids a footgun later):
 *   - When the path is relative AND a project cwd is supplied, join them.
 *   - Lowercase a Windows-style drive prefix (`C:\...` → `c:\...`).
 *   - Collapse `\\` to `/` and squeeze runs of `/`.
 *   - Strip a trailing `/` (unless the result is just `/`).
 *
 * The output is suitable as a key in `pathIndex(projectId)` and as the right-
 * hand side of the script-name comparison the server uses in `findScriptByPath`.
 */
export function canonicalPath(input: string, projectCwd?: string): string {
  if (!input) return "";
  let p = input.trim();

  // Lowercase a Windows-style drive prefix.
  if (/^[A-Z]:[\\/]/.test(p)) p = p[0].toLowerCase() + p.slice(1);

  // Normalize separators.
  p = p.replace(/\\/g, "/").replace(/\/+/g, "/");

  // Resolve relative paths against projectCwd (POSIX-style join).
  const isAbsolute = p.startsWith("/") || /^[a-z]:\//.test(p);
  if (!isAbsolute && projectCwd) {
    const cwd = projectCwd.replace(/\\/g, "/").replace(/\/+$/, "");
    p = `${cwd}/${p}`;
    p = p.replace(/\/+/g, "/");
  }

  // Strip trailing slash unless we're left with just root.
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);

  return p;
}
