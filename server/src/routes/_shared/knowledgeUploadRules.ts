/**
 * File-validation rules for the knowledge-ingest upload route.
 *
 * Lives under routes/_shared/ because it is a route-layer concern (deciding
 * whether a multipart upload is acceptable) and not part of the knowledge
 * service's domain. Only routes/knowledge.ts imports from this file.
 */

export const MAX_FILE_SIZE = 512 * 1024; // 512KB

export const ALLOWED_EXTENSIONS = new Set([
  ".md", ".txt", ".log",
  ".ts", ".tsx", ".js", ".jsx",
  ".py", ".go", ".rs", ".c", ".cpp", ".h", ".java", ".rb",
  ".sh", ".bash", ".zsh",
  ".yaml", ".yml", ".toml", ".json", ".xml",
  ".css", ".html", ".sql",
  ".proto", ".graphql", ".vue", ".svelte",
  ".dockerfile",
]);

export const ALLOWED_NO_EXT = new Set([
  "Makefile", "Dockerfile", "Procfile", "Justfile",
  "Vagrantfile", "Gemfile", "Rakefile",
]);

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return "";
  return filename.slice(dot).toLowerCase();
}
