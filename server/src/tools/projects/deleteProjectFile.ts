/**
 * `delete_project_file` — destructive: removes the row AND the on-disk file.
 */

import { existsSync } from "fs";
import { unlink } from "fs/promises";
import { registerTool } from "../../services/tools/toolExecutor.js";
import { removeProjectFile } from "../../services/stores/projectStore.js";
import { resolveTargetProject, resolveProjectFile } from "./projectToolHelpers.js";

registerTool("delete_project_file", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const { file, error: fileErr } = resolveProjectFile(args, project, "path");
  if (!file || fileErr) return `Error: ${fileErr}`;

  let diskRemoved = false;
  if (existsSync(file.path)) {
    try {
      await unlink(file.path);
      diskRemoved = true;
    } catch (err) {
      return `Error: failed to delete file on disk: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  removeProjectFile(file.id);

  return `Deleted ${file.relativePath} from project "${project.name}" (${diskRemoved ? "removed on-disk + DB row" : "DB row only; file did not exist on disk"}).`;
});
