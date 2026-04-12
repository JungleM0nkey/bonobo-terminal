/**
 * generate_diagram — Sub-agent tool for Mermaid diagram generation.
 *
 * Delegates diagram creation to a remote model (Synthetic API) that
 * handles structured Mermaid syntax reliably. Local models consistently
 * produce malformed diagrams; this tool routes to a stronger model.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { mermaidAgent } from "../../services/agents/mermaidAgentService.js";
import { createLogger } from "../../utils/logger.js";
import { str, optStr } from "../../utils/toolArgs.js";

const log = createLogger("generate-diagram");

registerTool("generate_diagram", async (args, context) => {
  const description = str(args, "description").trim();
  if (!description) {
    return "Error: no diagram description provided";
  }

  const diagramType = optStr(args, "diagram_type");

  log.info(`Diagram generation: "${description.slice(0, 80)}" (type=${diagramType ?? "auto"})`);
  context.onProgress?.("Generating mermaid diagram...");

  const result = await mermaidAgent.generateDiagram(
    description,
    diagramType,
    context.signal,
  );

  if (!result) {
    return (
      "Mermaid diagram agent unavailable — no remote model is configured or reachable. " +
      "Write the mermaid diagram inline instead."
    );
  }

  log.info(`Diagram generated: ${result.diagram.length} chars via ${result.provider}/${result.model}`);

  return `\`\`\`mermaid\n${result.diagram}\n\`\`\``;
});
