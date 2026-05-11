/**
 * `update_project_script` — update content / name / language on a script row.
 * DB-only; does NOT touch any file on disk.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { updateScriptContent } from "../../services/stores/projectStore.js";
import { resolveTargetProject, resolveProjectScript } from "./projectToolHelpers.js";

registerTool("update_project_script", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const { script, error: scriptErr } = resolveProjectScript(args, project);
  if (!script || scriptErr) return `Error: ${scriptErr}`;

  const patch: { content?: string; name?: string; language?: string } = {};
  if (typeof args.content === "string") patch.content = args.content;
  if (typeof args.new_name === "string" && args.new_name.length > 0) patch.name = args.new_name;
  if (typeof args.language === "string" && args.language.length > 0) patch.language = args.language;

  if (Object.keys(patch).length === 0) {
    return "Error: at least one of content, new_name, or language must be provided.";
  }

  const updated = updateScriptContent(script.id, patch);
  if (!updated) return `Error: update failed for script "${script.id}".`;

  return `Updated script ${updated.name ?? "(untitled)"} (${Object.keys(patch).join(", ")}) in project "${project.name}".`;
});
