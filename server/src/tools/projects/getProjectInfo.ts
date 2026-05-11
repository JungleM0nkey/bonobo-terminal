/**
 * `get_project_info` — return the linked project's metadata + scripts + files.
 * Read-only. Used by the model to learn what's tracked before editing.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  listProjectScripts,
  listProjectFiles,
} from "../../services/stores/projectStore.js";
import { resolveTargetProject } from "./projectToolHelpers.js";

const MAX_SCRIPTS = 50;
const MAX_FILES = 100;

registerTool("get_project_info", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const scripts = listProjectScripts(project.id);
  const files = listProjectFiles(project.id);

  const scriptLines = scripts.slice(0, MAX_SCRIPTS).map((s) => {
    const name = s.name ?? "(untitled)";
    return `  - [${s.id}] ${name} (${s.language})`;
  });
  if (scripts.length > MAX_SCRIPTS) {
    scriptLines.push(`  ... and ${scripts.length - MAX_SCRIPTS} more`);
  }

  const fileLines = files.slice(0, MAX_FILES).map((f) => {
    const status = f.exists ? "" : " [missing]";
    return `  - [${f.id}] ${f.relativePath}${status}`;
  });
  if (files.length > MAX_FILES) {
    fileLines.push(`  ... and ${files.length - MAX_FILES} more`);
  }

  return [
    `Project: ${project.name}`,
    `  id: ${project.id}`,
    `  cwd: ${project.cwd}`,
    project.description ? `  description: ${project.description}` : null,
    project.tags.length ? `  tags: ${project.tags.join(", ")}` : null,
    ``,
    `Scripts (${scripts.length}):`,
    scriptLines.length ? scriptLines.join("\n") : "  (none)",
    ``,
    `Files (${files.length}):`,
    fileLines.length ? fileLines.join("\n") : "  (none)",
  ]
    .filter((l) => l !== null)
    .join("\n");
});
