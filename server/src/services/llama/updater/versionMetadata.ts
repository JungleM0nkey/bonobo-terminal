import {
  copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";

export interface VersionInfo {
  build: number;
  commit: string;
  tag: string;
  installedAt: string;
  asset: string;
}

export interface VersionMetadata {
  current: VersionInfo | null;
  previous: VersionInfo | null;
  lastCheckAt: string | null;
}

export interface UpdateCheckResult {
  available: boolean;
  current: VersionInfo | null;
  latest: { build: number; commit: string; tag: string; publishedAt: string; releaseNotes: string | null } | null;
  asset: import("../../../utils/githubRelease.js").AssetInfo | null;
}

export interface InstalledBuild {
  build: number;
  commit: string;
  dir: string;
  active: boolean;
  installedAt: string | null;
  asset: string | null;
  sizeBytes: number | null;
}

const VERSION_FILE = "version.json";
const SUMMARIZE_MAX_LEN = 2500;

// Custom persistence (vs jsonFileStore) keeps the .bak backup on overwrite —
// this metadata gates rollback, so the extra copy is intentional.
export function readVersionMetadata(baseDir: string): VersionMetadata | null {
  const filePath = join(baseDir, VERSION_FILE);
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8")) as VersionMetadata;
  } catch {
    return null;
  }
}

export function writeVersionMetadata(baseDir: string, meta: VersionMetadata): void {
  mkdirSync(baseDir, { recursive: true });
  const filePath = join(baseDir, VERSION_FILE);
  const tmpPath = `${filePath}.tmp`;
  const bakPath = `${filePath}.bak`;
  const content = JSON.stringify(meta, null, 2);
  writeFileSync(tmpPath, content, "utf-8");
  if (existsSync(filePath)) {
    try { copyFileSync(filePath, bakPath); } catch { /* non-fatal */ }
  }
  renameSync(tmpPath, filePath);
}

export function summarizeNotes(body: string, url: string): string {
  if (body.length <= SUMMARIZE_MAX_LEN) return body;
  let truncated = body.slice(0, SUMMARIZE_MAX_LEN);
  const lastNewline = truncated.lastIndexOf("\n");
  const lastSpace = truncated.lastIndexOf(" ");
  const breakAt = lastNewline > 0 ? lastNewline : (lastSpace > 0 ? lastSpace : SUMMARIZE_MAX_LEN);
  truncated = truncated.slice(0, breakAt);
  const lines = truncated.split("\n");
  while (lines.length > 0) {
    const last = lines[lines.length - 1];
    const isListItem = /^[*-]/.test(last.trim());
    const endsProperly = last.endsWith(">") || last.endsWith("\n");
    if (isListItem && !endsProperly) {
      lines.pop();
    } else {
      break;
    }
  }
  truncated = lines.join("\n");
  return `${truncated}…\n\n[View full release notes on GitHub →](${url})`;
}
