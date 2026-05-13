// ---------------------------------------------------------------------------
// Type definitions mirroring the server-side project shapes. Kept in a single
// file so domain modules can import from a stable path without circular deps.
// ---------------------------------------------------------------------------

export interface ProjectSummary {
  id: string;
  name: string;
  cwd: string;
  description: string | null;
  tags: string[];
  autoDetected: boolean;
  createdAt: number;
  updatedAt: number;
  fileCount: number;
  scriptCount: number;
  conversationCount: number;
  languageCounts: Record<string, number>;
}

export interface Project {
  id: string;
  name: string;
  cwd: string;
  description: string | null;
  tags: string[];
  autoDetected: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectFileWithStatus {
  id: string;
  projectId: string;
  path: string;
  relativePath: string;
  language: string | null;
  addedAt: number;
  sourceTool: "write_file" | "run_code" | "exec_script" | "manual";
  exists: boolean;
  sizeBytes: number | null;
}

export interface ProjectScript {
  id: string;
  projectId: string;
  name: string | null;
  content: string;
  language: string;
  lastRunAt: number | null;
  lastExitCode: number | null;
  createdAt: number;
  conversationId: string | null;
}

export interface ProjectConversation {
  projectId: string;
  conversationId: string;
  linkedAt: number;
}

export interface FileContent {
  content: string;
  language: string | null;
  path: string;
  relativePath: string;
}

export interface ScriptRunResult {
  output: string;
  exitCode: number;
}

export interface DirListResult {
  path: string;
  dirs: string[];
}

/** Single entry returned by /list-all-files — file on disk + tracking status. */
export interface ProjectFileEntry {
  relativePath: string;
  language: string | null;
  sizeBytes: number;
  mtimeMs: number;
  birthtimeMs: number;
  tracked: boolean;
  fileId: string | null;
  sourceTool: ProjectFileWithStatus["sourceTool"] | null;
}

export interface ProjectFileListing {
  entries: ProjectFileEntry[];
  truncated: boolean;
}
