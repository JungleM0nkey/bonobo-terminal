const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** MIME types we accept for text/code files. */
const TEXT_MIME_TYPES = new Set([
  "text/plain", "text/markdown", "text/html", "text/css", "text/xml", "text/csv",
  "application/json", "application/xml", "application/javascript", "application/typescript",
  "application/x-yaml", "application/toml", "application/x-sh",
]);

/** Extensions accepted when MIME type is unreliable (e.g. .ts -> "video/mp2t"). */
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "json", "xml", "html", "css", "js", "mjs", "cjs",
  "ts", "tsx", "jsx", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "hpp",
  "sh", "bash", "zsh", "fish", "yaml", "yml", "toml", "ini", "conf", "env",
  "sql", "graphql", "gql", "proto", "vue", "svelte", "lua", "zig", "hs",
  "csv", "log", "dockerfile", "makefile", "gitignore",
]);

const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB
const MAX_TEXT_SIZE = 512 * 1024; // 512KB

export function isImageFile(file: File): boolean {
  return IMAGE_TYPES.has(file.type);
}

export function isTextFile(file: File): boolean {
  if (TEXT_MIME_TYPES.has(file.type)) return true;
  if (file.type.startsWith("text/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return TEXT_EXTENSIONS.has(ext);
}

export function validateFile(file: File): string | null {
  if (isImageFile(file)) {
    if (file.size > MAX_IMAGE_SIZE) {
      return `File too large: ${(file.size / 1024 / 1024).toFixed(1)}MB (max 10MB)`;
    }
    return null;
  }
  if (isTextFile(file)) {
    if (file.size > MAX_TEXT_SIZE) {
      return `File too large: ${(file.size / 1024).toFixed(0)}KB (max 512KB for text files)`;
    }
    return null;
  }
  return `Unsupported file type: ${file.type || file.name.split(".").pop()}`;
}

/** Accepted types for the file input accept attribute.
 *  Keep this short — large accept lists freeze the native file dialog on Linux
 *  (GTK scans every file against all patterns). We validate fully in JS anyway. */
export function getAcceptTypes(): string {
  return "image/*,.txt,.md,.json,.yaml,.yml,.toml,.xml,.csv,.py,.js,.ts,.tsx,.jsx,.sh,.sql,.html,.css,.go,.rs,.java,.c,.cpp,.h,.log";
}
