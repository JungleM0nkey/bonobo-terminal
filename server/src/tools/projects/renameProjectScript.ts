/**
 * `rename_project_script` — update the `name` column on a script row.
 * Identifies the row by script_id or current_name.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { updateScriptContent } from "../../services/stores/projectStore.js";
import { resolveTargetProject, resolveProjectScript } from "./projectToolHelpers.js";

registerTool("rename_project_script", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const newName = typeof args.new_name === "string" ? args.new_name.trim() : "";
  if (!newName) return "Error: new_name is required.";

  const { script, error: scriptErr } = resolveProjectScript(args, project);
  if (!script || scriptErr) return `Error: ${scriptErr}`;

  const updated = updateScriptContent(script.id, { name: newName });
  if (!updated) return `Error: rename failed for script "${script.id}".`;

  return `Renamed script ${script.name ?? "(untitled)"} → ${newName} in project "${project.name}".`;
});
