/**
 * Auto-detection of projects from tool execution events.
 *
 * Called fire-and-forget from toolExecutor after artifact-producing tools
 * (write_file, exec_script, run_code). Groups files/scripts into projects
 * keyed by cwd. Never throws — all errors are silently swallowed to avoid
 * blocking the tool response path.
 */

import { basename, extname, relative, resolve, isAbsolute } from "path";
import { extToLanguage } from "../../config/languageMap.js";
import {
  findOrCreateAutoProject,
  addFileToProject,
  addProjectScript,
  linkConversation,
} from "./projectStore.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("project-tracker");

export interface ProjectToolEvent {
  toolName: string;
  args: Record<string, unknown>;
  result: string;
  convId: string;
  cwd: string;
  timestamp: number;
}

/**
 * Process a tool execution event and auto-detect / update projects.
 * Must be called fire-and-forget — never await in the critical path.
 */
export async function onToolExecuted(event: ProjectToolEvent): Promise<void> {
  try {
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

function handleWriteFile(event: ProjectToolEvent): void {
  const filePath = String(event.args.path ?? "");
  if (!filePath) return;

  const absPath = isAbsolute(filePath) ? filePath : resolve(event.cwd, filePath);
  const ext = extname(absPath);
  const language = extToLanguage(ext) ?? undefined;
  const projectName = basename(event.cwd) || "project";
  const relPath = relative(event.cwd, absPath);

  const project = findOrCreateAutoProject(event.cwd, projectName);

  addFileToProject(project.id, {
    path: absPath,
    relativePath: relPath.startsWith("..") ? basename(absPath) : relPath,
    language,
    sourceTool: "write_file",
  });

  linkConversation(project.id, event.convId);
}

function handleExecScript(event: ProjectToolEvent): void {
  const script = String(event.args.script ?? "");
  if (!script || script.length < 10) return; // skip trivial one-liners

  const projectName = basename(event.cwd) || "project";
  const project = findOrCreateAutoProject(event.cwd, projectName);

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
  if (!code || code.length < 10) return;

  const projectName = basename(event.cwd) || "project";
  const project = findOrCreateAutoProject(event.cwd, projectName);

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
