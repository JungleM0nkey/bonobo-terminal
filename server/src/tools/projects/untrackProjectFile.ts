/**
 * `untrack_project_file` — remove the project_files row only. File stays on disk.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { removeProjectFile } from "../../services/stores/projectStore.js";
import { resolveTargetProject, resolveProjectFile } from "./projectToolHelpers.js";

registerTool("untrack_project_file", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const { file, error: fileErr } = resolveProjectFile(args, project, "path");
  if (!file || fileErr) return `Error: ${fileErr}`;

  const ok = removeProjectFile(file.id);
  if (!ok) return `Error: untrack failed for file "${file.id}".`;

  return `Untracked ${file.relativePath} from project "${project.name}" (file on disk is unchanged).`;
});
