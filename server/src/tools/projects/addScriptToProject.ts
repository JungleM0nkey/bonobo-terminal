import { registerTool } from "../../services/tools/toolExecutor.js";
import { str, optStr } from "../../utils/toolArgs.js";
import { addProjectScript, getProject, listProjects } from "../../services/stores/projectStore.js";
import { extToLanguage } from "../../config/languageMap.js";

registerTool("add_script_to_project", async (args, context) => {
  const projectIdentifier = optStr(args, "project_name") ?? optStr(args, "project_id");
  const name = optStr(args, "name");
  const content = str(args, "content");
  const language = optStr(args, "language");

  if (!projectIdentifier) {
    return "Error: project_name or project_id is required";
  }

  if (!content) {
    return "Error: content is required";
  }

  // Find project by name or ID
  let project = getProject(projectIdentifier);
  if (!project) {
    // Try to find by name (case-insensitive)
    const allProjects = listProjects();
    project = allProjects.find(
      (p) => p.name.toLowerCase() === projectIdentifier.toLowerCase()
    ) ?? null;
  }

  if (!project) {
    return `Error: project "${projectIdentifier}" not found. Available projects: ${listProjects().map((p) => p.name).join(", ") || "none"}`;
  }

  // Determine language from extension if not provided
  let finalLanguage = language ?? "bash";
  if (!language && name) {
    const ext = name.includes(".") ? name.split(".").pop() : null;
    if (ext) {
      const derived = extToLanguage(ext);
      if (derived) finalLanguage = derived;
    }
  }

  const script = addProjectScript(project.id, {
    name: name ?? undefined,
    content,
    language: finalLanguage,
    conversationId: context.convId,
  });

  return `Script added to project "${project.name}" successfully.\nScript ID: ${script.id}\nScript name: ${script.name ?? "(untitled)"}\nLanguage: ${script.language}`;
});