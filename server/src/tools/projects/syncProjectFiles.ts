/**
 * `sync_project_files` — walk the linked project's cwd, register all
 * untracked files in project_files (capped), and (by default) also upsert
 * project_scripts rows so the live-write editor can wire up on subsequent
 * writes.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  addFileToProject,
  upsertProjectScript,
  walkProjectCwd,
  readProjectFileContent,
} from "../../services/stores/projectStore.js";
import { resolveTargetProject } from "./projectToolHelpers.js";

const MAX_SCRIPT_BYTES = 256 * 1024; // skip script upsert for files > 256 KB

registerTool("sync_project_files", async (args, context) => {
  const { project, error } = resolveTargetProject(args, context.convId);
  if (!project || error) return `Error: ${error}`;

  const upsertScripts = args.scripts !== false;
  const result = walkProjectCwd(project.id);

  let filesAdded = 0;
  let scriptsAdded = 0;
  let scriptsSkipped = 0;

  for (const c of result.candidates) {
    const row = addFileToProject(project.id, {
      path: c.absPath,
      relativePath: c.relPath,
      language: c.language ?? undefined,
      sourceTool: "manual",
    });
    if (row) filesAdded++;

    if (upsertScripts) {
      const content = await readProjectFileContent(c.absPath);
      if (content === null) {
        scriptsSkipped++;
        continue;
      }
      if (content.length > MAX_SCRIPT_BYTES) {
        scriptsSkipped++;
        continue;
      }
      try {
        upsertProjectScript(project.id, {
          name: c.relPath,
          content,
          language: c.language ?? "text",
          conversationId: context.convId,
        });
        scriptsAdded++;
      } catch {
        scriptsSkipped++;
      }
    }
  }

  const truncatedNote = result.truncated
    ? " (walk truncated at file cap; re-run to pick up remaining files)"
    : "";

  return [
    `Synced project "${project.name}":`,
    `  Tracked files: ${filesAdded} added (${result.candidates.length - filesAdded} duplicates skipped).`,
    upsertScripts
      ? `  Scripts: ${scriptsAdded} upserted, ${scriptsSkipped} skipped (binary/too large).`
      : `  Scripts: not requested (scripts=false).`,
    `  Already tracked before sync: ${result.trackedRelPaths.size} files.${truncatedNote}`,
  ].join("\n");
});
