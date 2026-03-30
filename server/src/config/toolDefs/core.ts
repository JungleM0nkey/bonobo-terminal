import type { ToolDefinition } from "../../types/index.js";

// Core tools -- always loaded
export const CORE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "exec_command",
    description: "Execute a shell command.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout_ms: { type: "integer", description: "Default: 30000" },
      },
      required: ["command"],
    },
    riskTier: "execute",
  },
  {
    name: "read_terminal",
    description: "Read terminal scrollback.",
    parameters: {
      type: "object",
      properties: {
        lines: { type: "integer", description: "Default: 50, max: 500" },
      },
    },
    riskTier: "read",
  },
  {
    name: "read_file",
    description: "Read file contents.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        max_lines: { type: "integer", description: "Default: 200" },
      },
      required: ["path"],
    },
    riskTier: "read",
  },
  {
    name: "write_file",
    description: "Write content to a file.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
    riskTier: "write",
  },
  {
    name: "get_working_directory",
    description: "Get current working directory.",
    parameters: { type: "object", properties: {} },
    riskTier: "read",
  },
  {
    name: "web_scrape",
    description: "Fetch a URL as Markdown. For large listings use exec_command with curl+grep.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full URL (http/https)" },
      },
      required: ["url"],
    },
    riskTier: "read",
  },
  {
    name: "query_url",
    description: "Ask a question about the content of a specific URL. Returns an answer based on the page content. NOT for general web search -- use internet_search for that.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL to query (required)" },
        question: { type: "string" },
      },
      required: ["url", "question"],
    },
    riskTier: "read",
  },
  {
    name: "batch_commands",
    description: "Execute multiple independent shell commands in one call. Max 10. Note: sudo is not supported in batch mode -- use exec_command for commands requiring sudo.",
    parameters: {
      type: "object",
      properties: {
        commands: { type: "array", items: { type: "string" } },
        stop_on_error: { type: "boolean", description: "Default: false" },
      },
      required: ["commands"],
    },
    riskTier: "execute",
  },
];

// Memory tools -- loaded when message mentions recall/remember/history
export const MEMORY_TOOLS: ToolDefinition[] = [
  {
    name: "save_memory",
    description: "Store or update knowledge for future recall. Automatically replaces existing memories on the same topic.",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        source: { type: "string", description: "e.g. user, file, command" },
      },
      required: ["content"],
    },
    riskTier: "read",
  },
  {
    name: "search_memory",
    description: "Search saved knowledge and past conversations.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
  {
    name: "search_web_index",
    description: "Search previously scraped web content in local index.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];

// Sandbox code execution tool -- always available
export const RUN_CODE_TOOLS: ToolDefinition[] = [
  {
    name: "run_code",
    description: "Execute a script in a sandboxed environment. Supports python, bash, javascript, typescript. Inputs at /input/, outputs at /output/.",
    parameters: {
      type: "object",
      properties: {
        code: { type: "string", description: "Script source code" },
        language: { type: "string", enum: ["python", "bash", "javascript", "typescript"] },
        inputs: { type: "array", items: { type: "string" }, description: "Host paths to mount read-only into /input/" },
        timeout_s: { type: "integer", description: "Wall-clock timeout. Default: 60, max: 300" },
        max_output: { type: "integer", description: "Max stdout chars. Default: 20000" },
      },
      required: ["code", "language"],
    },
    riskTier: "execute",
  },
];

// Meta-tools for remote models -- collapse specialized tools behind discovery/execution
export const META_TOOLS: ToolDefinition[] = [
  {
    name: "find_tool",
    description: "Search available built-in tools by name or capability. Returns matching tool names, descriptions, and parameter schemas.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "What you need to do (e.g. 'search code', 'SSH into server', 'generate video')" },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
  {
    name: "call_tool",
    description: "Execute a discovered tool. This is the ONLY way to run tools found via find_tool -- you CANNOT call them directly. Always use call_tool with the exact tool_name and args from find_tool results.",
    parameters: {
      type: "object",
      properties: {
        tool_name: { type: "string", description: "Exact tool name from find_tool results (e.g. 'generate_video', 'search_code')" },
        args: { type: "object", description: "Tool arguments as a JSON object matching the parameter schema from find_tool" },
      },
      required: ["tool_name", "args"],
    },
    riskTier: "execute",
  },
];
