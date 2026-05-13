/**
 * Auto-detection of projects from tool execution events.
 *
 * Called fire-and-forget from toolExecutor after artifact-producing tools
 * (write_file, exec_script, run_code). Groups files/scripts into projects
 * keyed by cwd. Never throws — all errors are silently swallowed to avoid
 * blocking the tool response path.
 */

import { basename, extname, relative, resolve, isAbsolute } from "path";
import { tmpdir } from "os";
import { extToLanguage } from "../../config/languageMap.js";
import {
  findOrCreateAutoProject,
  getProject,
  addFileToProject,
  addProjectScript,
  upsertProjectScript,
  linkConversation,
} from "./projectStore.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("project-tracker");

// Cached at module load so per-event checks are a cheap string prefix compare
// rather than a syscall. Tests that need to redirect tmpdir would have to also
// reload this module, which is acceptable for a defense-in-depth guard.
const TMPDIR_PREFIX = (() => {
  const t = tmpdir();
  return t.endsWith("/") ? t : `${t}/`;
})();

export interface ProjectToolEvent {
  toolName: string;
  args: Record<string, unknown>;
  result: string;
  convId: string;
  cwd: string;
  timestamp: number;
  /** Explicit project ID from session state (user chose a project via the picker).
   *  When set, artifacts are linked to this project instead of auto-creating one by cwd. */
  projectId?: string;
}

/**
 * Process a tool execution event and auto-detect / update projects.
 * Must be called fire-and-forget — never await in the critical path.
 */
export async function onToolExecuted(event: ProjectToolEvent): Promise<void> {
  try {
    // Skip auto-detection when cwd is $HOME, filesystem root, or anywhere
    // under $TMPDIR. These are never legitimate "projects" and would group
    // every shell exec under one bucket. The tmpdir guard catches tests that
    // run real tools (write_file, exec_script, run_code) without first calling
    // __setDbPathForTest — without it, every `mkdtempSync(tmpdir())` cwd
    // would leak an autoDetected row into the production projects.db.
    // Tests that explicitly opt into project tracking still work — they pass
    // `projectId` directly from their own session state.
    if (!event.projectId) {
      const home = process.env.HOME;
      if (event.cwd === "/" || (home && event.cwd === home)) return;
      if (event.cwd.startsWith(TMPDIR_PREFIX) || event.cwd === tmpdir()) return;
    }
    switch (event.toolName) {
      case "write_file":
        handleWriteFile(event);
        break;
      case "exec_script":
        handleExecScript(event);
        break;
      case "run_code":
        handleRunCode(event);
        break;
    }
  } catch (err) {
    log.warn(`project tracker error: ${err}`);
  }
}

/** Resolve project to use — explicit pick takes priority over auto-detect by cwd. */
function resolveProject(event: ProjectToolEvent) {
  if (event.projectId) {
    const explicit = getProject(event.projectId);
    if (explicit) return explicit;
  }
  const projectName = basename(event.cwd) || "project";
  return findOrCreateAutoProject(event.cwd, projectName);
}

function handleWriteFile(event: ProjectToolEvent): void {
  const filePath = String(event.args.path ?? "");
  if (!filePath) return;

  const absPath = isAbsolute(filePath) ? filePath : resolve(event.cwd, filePath);
  const ext = extname(absPath);
  const language = extToLanguage(ext) ?? undefined;
  const relPath = relative(event.cwd, absPath);
  const normalizedRel = relPath.startsWith("..") ? basename(absPath) : relPath;

  const project = resolveProject(event);

  addFileToProject(project.id, {
    path: absPath,
    relativePath: normalizedRel,
    language,
    sourceTool: "write_file",
  });

  // Upsert a project_scripts row keyed on (project_id, relative-path-as-name)
  // so that the live-write editor binds path → scriptId on subsequent writes.
  // Only do this when the file actually lives under the project's cwd —
  // out-of-tree writes (e.g. `write_file: /tmp/scratch`) shouldn't pollute
  // the scripts list with arbitrary basenames.
  if (!relPath.startsWith("..")) {
    const content = String(event.args.content ?? "");
    try {
      upsertProjectScript(project.id, {
        name: normalizedRel,
        content,
        language: language ?? "text",
        conversationId: event.convId,
      });
    } catch (err) {
      log.warn(`upsertProjectScript failed for ${normalizedRel}: ${err}`);
    }
  }

  linkConversation(project.id, event.convId);
}

function handleExecScript(event: ProjectToolEvent): void {
  const script = String(event.args.script ?? "");
  if (script.trim().length <= 10) return; // skip trivial one-liners (e.g. `echo hello`)

  const project = resolveProject(event);

  // Derive a name from the first meaningful line of the script
  const firstLine = script.split("\n").find((l) => l.trim() && !l.startsWith("#!"));
  const scriptName = firstLine
    ? firstLine.trim().slice(0, 60) + (firstLine.length > 60 ? "..." : "")
    : null;

  addProjectScript(project.id, {
    name: scriptName ?? undefined,
    content: script,
    language: "bash",
    conversationId: event.convId,
  });

  linkConversation(project.id, event.convId);
}

function handleRunCode(event: ProjectToolEvent): void {
  const code = String(event.args.code ?? "");
  const language = String(event.args.language ?? "python");
  if (code.trim().length <= 10) return;

  const project = resolveProject(event);

  // Track the code as a script
  const firstLine = code.split("\n").find((l) => l.trim() && !l.startsWith("#"));
  const scriptName = firstLine
    ? firstLine.trim().slice(0, 60) + (firstLine.length > 60 ? "..." : "")
    : `${language} snippet`;

  addProjectScript(project.id, {
    name: scriptName,
    content: code,
    language,
    conversationId: event.convId,
  });

  // Track output files if present in the result JSON
  try {
    const result = JSON.parse(event.result);
    if (Array.isArray(result.output_files)) {
      for (const file of result.output_files) {
        if (!file.path) continue;
        const ext = extname(file.path);
        const fileLang = extToLanguage(ext) ?? undefined;
        const relPath = relative(event.cwd, file.path);
        addFileToProject(project.id, {
          path: file.path,
          relativePath: relPath.startsWith("..") ? basename(file.path) : relPath,
          language: fileLang,
          sourceTool: "run_code",
        });
      }
    }
  } catch {
    // result wasn't valid JSON — no output files to track
  }

  linkConversation(project.id, event.convId);
}
