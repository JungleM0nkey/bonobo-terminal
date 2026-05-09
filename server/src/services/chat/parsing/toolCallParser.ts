import { createLogger } from "../../../utils/logger.js";

const log = createLogger("tool-call-parser");

/**
 * Valid tool names contain only letters, digits, underscores, and hyphens.
 * Rejects garbled names like "site:nixos.org\n</parameter" that occur when
 * small models emit malformed XML and the regex captures garbage.
 */
const VALID_TOOL_NAME = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

/**
 * Parse Qwen3.5's native tool_call XML format.
 *
 * Input (inside tool_call tags):
 *   <function=exec_command>
 *   <parameter=command>
 *   ls -la ~
 *   </parameter>
 *   </function>
 *
 * Returns { name: "exec_command", arguments: { command: "ls -la ~" } }
 */
function parseToolCallXml(xml: string): {
  name: string;
  arguments: Record<string, string>;
} | null {
  // Extract function name
  const funcMatch = xml.match(/<function=([^>]+)>/);
  if (!funcMatch) return null;

  const name = funcMatch[1].trim();

  // Reject garbled tool names (e.g., parameter values leaking into name position)
  if (!VALID_TOOL_NAME.test(name)) {
    log.warn(`Rejected malformed tool name from XML: ${JSON.stringify(name)}`);
    return null;
  }

  const args: Record<string, string> = {};

  // Extract all parameters
  const paramRegex = /<parameter=([^>]+)>\n?([\s\S]*?)\n?<\/parameter>/g;
  let match;
  while ((match = paramRegex.exec(xml)) !== null) {
    args[match[1]] = sanitizeParamValue(match[2].trim());
  }

  return { name, arguments: args };
}

/**
 * Strip XML tag fragments that small models sometimes leak into parameter values.
 * E.g., a connection_id ending with "\n</function>\n</tool_call>" should be cleaned.
 */
function sanitizeParamValue(value: string): string {
  return value
    .replace(/<\/?(function|tool_call|parameter[^>]*)>/g, "")
    .trim();
}

export { parseToolCallXml, sanitizeParamValue, VALID_TOOL_NAME };
