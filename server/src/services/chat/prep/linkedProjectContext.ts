/**
 * Build a compact "Linked Project" system-prompt block, injected when the
 * conversation has a linked project. Tells the model what project it is
 * operating on, what scripts/files are already tracked, and which
 * project-management tools to reach for.
 *
 * Token budget: ~250 tokens. Listings are truncated to keep the block small.
 */

import {
  getProject,
  listProjectScripts,
  listProjectFiles,
} from "../../stores/projectStore.js";

const MAX_SCRIPTS_LISTED = 8;
const MAX_FILES_LISTED = 12;

export function buildLinkedProjectContext(projectId: string | undefined): string | undefined {
  if (!projectId) return undefined;
  const project = getProject(projectId);
  if (!project) return undefined;

  const scripts = listProjectScripts(project.id);
  const files = listProjectFiles(project.id);

  const scriptList = scripts.length === 0
    ? "none yet"
    : scripts.slice(0, MAX_SCRIPTS_LISTED).map((s) => s.name ?? "(untitled)").join(", ")
      + (scripts.length > MAX_SCRIPTS_LISTED ? `, +${scripts.length - MAX_SCRIPTS_LISTED} more` : "");

  const fileList = files.length === 0
    ? "none yet"
    : files.slice(0, MAX_FILES_LISTED).map((f) => f.relativePath).join(", ")
      + (files.length > MAX_FILES_LISTED ? `, +${files.length - MAX_FILES_LISTED} more` : "");

  return `\n## Linked Project

This conversation is linked to project **${project.name}** at \`${project.cwd}\`.
- Tracked scripts (${scripts.length}): ${scriptList}
- Tracked files (${files.length}): ${fileList}

Project-management tools you can call:
- \`get_project_info\` — full listing of scripts + files
- \`update_project\` — rename, update description, update tags
- \`set_project_cwd\` — re-anchor the project (optionally move the dir on disk)
- \`rename_project_script\`, \`update_project_script\`, \`delete_project_script\`
- \`add_file_to_project\`, \`move_project_file\`, \`untrack_project_file\`, \`delete_project_file\`
- \`sync_project_files\` — scan cwd, add untracked files + upsert scripts

When \`write_file\` lands a file under \`${project.cwd}\`, it is automatically tracked. Use the tools above to rename, reorganize, or clean up.`;
}
