/**
 * `set_project_cwd` — re-anchor the linked project to a new cwd. With
 * `move_directory=true`, also `mv` the old directory on disk.
 *
 * Static tier is "write" in the JSON catalog; commandRisk.ts escalates to
 * "destructive" at lookup time when `move_directory === true`, so the
 * approval modal correctly surfaces the elevated risk.
 */

import { existsSync, mkdirSync, rmdirSync } from "fs";
import { rename } from "fs/promises";
import { isAbsolute } from "path";
import { registerTool } from "../../services/tools/toolExecutor.js";
import { updateProject } from "../../services/stores/projectStore.js";
import { beginMove, finishMove } from "../../services/stores/cwdMoveMarker.js";
import { resolveTargetProject } from "./projectToolHelpers.js";

registerTool("set_project_cwd", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const newCwd = typeof args.cwd === "string" ? args.cwd.trim() : "";
  if (!newCwd) return "Error: cwd is required.";
  if (!isAbsolute(newCwd)) return `Error: cwd must be an absolute path, got "${newCwd}".`;

  const moveDir = args.move_directory === true;

  if (moveDir) {
    if (!existsSync(project.cwd)) {
      return `Error: source cwd "${project.cwd}" does not exist on disk.`;
    }
    if (existsSync(newCwd)) {
      return `Error: destination "${newCwd}" already exists — refusing to overwrite.`;
    }
  }

  // Mirror the REST route's behavior: when not moving, auto-create the
  // destination if it's missing (same UX as project creation). Track whether
  // we created it so we can clean up the orphan if the DB update fails.
  let createdDest = false;
  if (!moveDir && !existsSync(newCwd)) {
    try {
      mkdirSync(newCwd, { recursive: true });
      createdDest = true;
    } catch (err) {
      return `Error: failed to create new cwd: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // Update the DB row FIRST. If the disk rename then fails, we revert the DB
  // (we still have the original cwd in `project.cwd`). The reverse order leaves
  // a corrupt state when the DB update fails after a successful rename — and
  // there's no recovery path because the new directory location is unknown
  // to the row.
  const updated = updateProject(project.id, { cwd: newCwd });
  if (!updated) {
    if (createdDest) {
      try { rmdirSync(newCwd); } catch { /* not empty / gone — leave */ }
    }
    return `Error: project "${project.id}" no longer exists.`;
  }

  if (moveDir) {
    // Journal the in-flight move for crash-safe recovery at server startup.
    beginMove(project.id, project.cwd, newCwd);
    try {
      await rename(project.cwd, newCwd);
    } catch (err) {
      // Roll back the DB row so the project stays consistent with disk.
      updateProject(project.id, { cwd: project.cwd });
      finishMove(project.id);
      return `Error: failed to move directory (DB change reverted): ${err instanceof Error ? err.message : String(err)}`;
    }
    finishMove(project.id);
  }

  return [
    `Set cwd for project "${updated.name}":`,
    `  old: ${project.cwd}`,
    `  new: ${newCwd}`,
    moveDir ? `  (moved directory on disk)` : `  (rebind only; on-disk path unchanged)`,
    `Relative paths on tracked files were recomputed against the new cwd.`,
  ].join("\n");
});
