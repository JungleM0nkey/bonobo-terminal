/**
 * `add_file_to_project` — register an existing on-disk file as a tracked
 * file on the linked project.
 */

import { existsSync } from "fs";
import { extname } from "path";
import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  addFileToProject,
  getProjectFileByPath,
} from "../../services/stores/projectStore.js";
import { extToLanguage } from "../../config/languageMap.js";
import {
  resolveTargetProject,
  resolveProjectPath,
  projectRelativePath,
} from "./projectToolHelpers.js";

registerTool("add_file_to_project", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const rawPath = typeof args.path === "string" ? args.path.trim() : "";
  if (!rawPath) return "Error: path is required.";

  const absPath = resolveProjectPath(project, rawPath);
  if (!existsSync(absPath)) {
    return `Error: file "${absPath}" does not exist on disk.`;
  }

  const existing = getProjectFileByPath(project.id, absPath);
  if (existing) {
    return `File already tracked at ${existing.relativePath} (id ${existing.id}).`;
  }

  const relative = projectRelativePath(project, absPath);
  const language = extToLanguage(extname(absPath)) ?? null;

  const row = addFileToProject(project.id, {
    path: absPath,
    relativePath: relative,
    language: language ?? undefined,
    sourceTool: "manual",
  });
  if (!row) return `Error: failed to register "${relative}".`;

  return `Tracked ${relative} in project "${project.name}" (id ${row.id}).`;
});
