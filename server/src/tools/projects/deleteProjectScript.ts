/**
 * `delete_project_script` — remove a script row. DB only; no file touched.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { removeProjectScript } from "../../services/stores/projectStore.js";
import { resolveTargetProject, resolveProjectScript } from "./projectToolHelpers.js";

registerTool("delete_project_script", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const { script, error: scriptErr } = resolveProjectScript(args, project);
  if (!script || scriptErr) return `Error: ${scriptErr}`;

  const ok = removeProjectScript(script.id);
  if (!ok) return `Error: removal failed for script "${script.id}".`;

  return `Deleted script "${script.name ?? "(untitled)"}" from project "${project.name}".`;
});
