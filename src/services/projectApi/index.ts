// ---------------------------------------------------------------------------
// projectApi — frontend client for /api/projects routes (and the
// /api/system/open-folder utility used alongside project workflows).
//
// Public surface is grouped across sibling files; this barrel is the canonical
// import path. Consumers should import from `services/projectApi` (or,
// transitionally, the same path that previously resolved to `projectApi.ts`
// and now resolves to this `index.ts` via Node module resolution).
// ---------------------------------------------------------------------------

// Types
export type {
  Project,
  ProjectSummary,
  ProjectFileWithStatus,
  ProjectFileEntry,
  ProjectFileListing,
  ProjectScript,
  ProjectConversation,
  FileContent,
  ScriptRunResult,
  DirListResult,
} from "./types.js";

// Domain endpoint groups
export { fetchDirectories, openFolderInExplorer } from "./directories.js";
export {
  fetchProjects,
  createProject,
  updateProject,
  deleteProject,
  reorderProjects,
  moveProjectCwd,
} from "./projects.js";
export {
  fetchProjectFiles,
  fetchProjectAllFiles,
  openProjectFile,
  addFileToProject,
  removeProjectFile,
  fetchFileContent,
  saveFileContent,
  syncProjectFiles,
} from "./files.js";
export type { ProjectSyncResult } from "./files.js";
export {
  resolveScriptByPath,
  fetchProjectScripts,
  addProjectScript,
  runProjectScript,
  updateProjectScript,
  removeProjectScript,
} from "./scripts.js";
export {
  fetchProjectConversations,
  fetchConversationProjects,
  linkConversation,
  unlinkConversation,
} from "./conversations.js";
