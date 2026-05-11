/**
 * `move_project_file` — rename/move a tracked file on disk and update its
 * project_files row. Source must exist; destination must not.
 */

import { existsSync } from "fs";
import { rename, mkdir } from "fs/promises";
import { dirname } from "path";
import { registerTool } from "../../services/tools/toolExecutor.js";
import { updateProjectFilePath } from "../../services/stores/projectStore.js";
import {
  resolveTargetProject,
  resolveProjectFile,
  resolveProjectPath,
  projectRelativePath,
} from "./projectToolHelpers.js";

registerTool("move_project_file", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const newPathRaw = typeof args.new_path === "string" ? args.new_path.trim() : "";
  if (!newPathRaw) return "Error: new_path is required.";

  const { file, error: fileErr } = resolveProjectFile(args, project, "current_path");
  if (!file || fileErr) return `Error: ${fileErr}`;

  const oldAbs = file.path;
  const newAbs = resolveProjectPath(project, newPathRaw);

  if (!existsSync(oldAbs)) {
    return `Error: source file "${oldAbs}" does not exist on disk.`;
  }
  if (existsSync(newAbs)) {
    return `Error: destination "${newAbs}" already exists — refusing to overwrite.`;
  }

  try {
    await mkdir(dirname(newAbs), { recursive: true });
    await rename(oldAbs, newAbs);
  } catch (err) {
    return `Error: failed to move file: ${err instanceof Error ? err.message : String(err)}`;
  }

  const updated = updateProjectFilePath(file.id, newAbs, projectRelativePath(project, newAbs));
  if (!updated) {
    return `Warning: moved on disk but row update failed (possibly a destination-path collision in DB). File is at "${newAbs}".`;
  }

  return `Moved ${file.relativePath} → ${updated.relativePath} in project "${project.name}".`;
});
