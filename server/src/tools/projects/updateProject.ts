/**
 * `update_project` — rename / update description / update tags.
 * Patches the conversation's linked project unless `project_id` is supplied.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { updateProject } from "../../services/stores/projectStore.js";
import { resolveTargetProject } from "./projectToolHelpers.js";

registerTool("update_project", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const patch: { name?: string; description?: string; tags?: string[] } = {};
  if (typeof args.name === "string" && args.name.length > 0) {
    patch.name = args.name;
  }
  if (typeof args.description === "string") {
    patch.description = args.description;
  }
  if (Array.isArray(args.tags) && args.tags.every((t) => typeof t === "string")) {
    patch.tags = args.tags as string[];
  }

  if (Object.keys(patch).length === 0) {
    return "Error: at least one of name, description, or tags must be provided.";
  }

  const updated = updateProject(project.id, patch);
  if (!updated) return `Error: project "${project.id}" no longer exists.`;

  const changedFields = Object.keys(patch).join(", ");
  return `Updated project "${updated.name}" (${changedFields}).`;
});
