import {
  IconFile,
  IconFolder,
  IconBrandTypescript,
  IconBrandJavascript,
  IconBrandPython,
  IconBraces,
  IconMarkdown,
  IconBrandCss3,
  IconTerminal2,
  IconPhoto,
  IconBrandRust,
  IconFileCode,
  IconDatabase,
  IconBrandHtml5,
  IconFileText,
  IconBrandGolang,
  IconBrandDocker,
  IconLock,
  IconSettings,
  IconGitBranch,
} from "@tabler/icons-react";

/**
 * Format a byte count into a human-readable string.
 * <1024 -> "N B", <1 MB -> "N.N KB", else "N.N MB"
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/**
 * Extract the lowercase file extension without the leading dot.
 * Returns "" when there is no extension.
 */
export function getFileExtension(name: string): string {
  const base = name.split("/").pop() ?? name;
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex <= 0) return "";
  return base.slice(dotIndex + 1).toLowerCase();
}

const colorMap: Record<string, string> = {
  ts: "blue",
  tsx: "blue",
  js: "yellow",
  jsx: "yellow",
  py: "green",
  rs: "orange",
  css: "violet",
  scss: "violet",
  less: "violet",
  json: "teal",
  yaml: "teal",
  yml: "teal",
  toml: "teal",
  sh: "gray",
  bash: "gray",
  zsh: "gray",
  md: "gray",
  txt: "gray",
  log: "gray",
  html: "orange",
  png: "pink",
  jpg: "pink",
  gif: "pink",
  svg: "pink",
  webp: "pink",
  go: "cyan",
  sql: "blue",
  db: "blue",
  docker: "blue",
  dockerfile: "blue",
  lock: "red",
  env: "yellow",
  config: "yellow",
  cfg: "yellow",
  git: "orange",
  gitignore: "orange",
};

/**
 * Return a Mantine color name that visually represents the given file extension.
 */
export function getFileTypeColor(ext: string): string {
  return colorMap[ext.toLowerCase()] ?? "gray";
}

const CODE_LIKE_EXTENSIONS = new Set([
  "c",
  "cpp",
  "h",
  "hpp",
  "java",
  "kt",
  "kts",
  "scala",
  "rb",
  "php",
  "swift",
  "m",
  "r",
  "lua",
  "pl",
  "ex",
  "exs",
  "erl",
  "hs",
  "ml",
  "mli",
  "fs",
  "fsi",
  "clj",
  "cljs",
  "dart",
  "zig",
  "nim",
  "v",
  "vhdl",
  "asm",
  "s",
  "wasm",
  "wat",
]);

const iconMap: Record<string, typeof IconFile> = {
  ts: IconBrandTypescript,
  tsx: IconBrandTypescript,
  js: IconBrandJavascript,
  jsx: IconBrandJavascript,
  py: IconBrandPython,
  json: IconBraces,
  md: IconMarkdown,
  css: IconBrandCss3,
  scss: IconBrandCss3,
  less: IconBrandCss3,
  sh: IconTerminal2,
  bash: IconTerminal2,
  zsh: IconTerminal2,
  png: IconPhoto,
  jpg: IconPhoto,
  gif: IconPhoto,
  svg: IconPhoto,
  webp: IconPhoto,
  rs: IconBrandRust,
  html: IconBrandHtml5,
  go: IconBrandGolang,
  sql: IconDatabase,
  db: IconDatabase,
  lock: IconLock,
  env: IconSettings,
  config: IconSettings,
  cfg: IconSettings,
  git: IconGitBranch,
  gitignore: IconGitBranch,
  txt: IconFileText,
  log: IconFileText,
};

/**
 * Return a Tabler icon component appropriate for the given file name.
 * Directories always receive `IconFolder`.
 */
export function getFileIcon(name: string, isDirectory: boolean): typeof IconFile {
  if (isDirectory) return IconFolder;

  const base = name.split("/").pop() ?? name;
  const lower = base.toLowerCase();

  // Handle Dockerfile / docker-compose without an extension
  if (lower === "dockerfile" || lower.startsWith("dockerfile.") || lower.startsWith("docker-compose")) {
    return IconBrandDocker;
  }

  const ext = getFileExtension(name);

  if (ext === "" || ext === "dockerfile" || ext === "docker") {
    // Extension-less or docker variant
    if (ext === "dockerfile" || ext === "docker") return IconBrandDocker;
    return IconFile;
  }

  const mapped = iconMap[ext];
  if (mapped) return mapped;

  if (CODE_LIKE_EXTENSIONS.has(ext)) return IconFileCode;

  return IconFile;
}
