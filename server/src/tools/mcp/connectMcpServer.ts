import { registerTool } from "../../services/tools/toolExecutor.js";
import { mcpClient, type McpServerConfig } from "../../services/mcp/mcpClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { str } from "../../utils/toolArgs.js";

const log = createLogger("connect-mcp");

registerTool("connect_mcp_server", async (args) => {
  const name = str(args, "name").trim();
  if (!name) return "Error: name is required";

  const transport = str(args, "transport", "stdio").trim();
  if (!["stdio", "streamable-http", "sse"].includes(transport)) {
    return `Error: transport must be "stdio", "streamable-http", or "sse" — got "${transport}"`;
  }

  // Build config based on transport type
  const config: McpServerConfig = { name, transport: transport as McpServerConfig["transport"] };

  if (transport === "stdio") {
    const command = str(args, "command").trim();
    if (!command) return "Error: command is required for stdio transport (e.g., 'npx', 'docker', 'python')";
    config.command = command;

    if (Array.isArray(args.args)) {
      config.args = args.args.map((a: unknown) => String(a));
    } else if (typeof args.args === "string") {
      // Model might pass a single string — split on spaces
      config.args = args.args.split(/\s+/).filter(Boolean);
    }

    if (args.env && typeof args.env === "object") {
      config.env = Object.fromEntries(
        Object.entries(args.env as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
      );
    }
  } else {
    // SSE or streamable-http — need URL
    const url = str(args, "url").trim();
    if (!url) return `Error: url is required for ${transport} transport`;
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return `Error: url must start with http:// or https:// — got "${url}"`;
    }
    config.url = url;
  }

  // Check if already connected
  if (mcpClient.isConnected(name)) {
    const existingTools = mcpClient.getCachedTools(name);
    return `Server "${name}" is already connected with ${existingTools.length} tools. Use discover_tools to see them.`;
  }

  // Connect and discover tools
  try {
    log.info(`Connecting to MCP server "${name}" via ${transport}...`);
    await mcpClient.connect(config);
    const tools = mcpClient.getCachedTools(name);
    const toolList = tools.map((t) => `  - ${t.name}: ${t.description ?? "(no description)"}`).join("\n");
    log.info(`Connected to "${name}" — ${tools.length} tools available`);
    return `Connected to MCP server "${name}" — ${tools.length} tools available:\n${toolList}`;
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`Failed to connect to "${name}": ${msg}`);
    return `Error connecting to "${name}": ${msg}`;
  }
});
