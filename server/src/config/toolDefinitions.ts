import type { ToolDefinition } from "../types/index.js";

// Core tools — always loaded
export const CORE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "exec_command",
    description: "Execute a shell command in the terminal sandbox.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Shell command",
        },
        timeout_ms: {
          type: "integer",
          description: "Timeout ms (default: 30000)",
        },
      },
      required: ["command"],
    },
    riskTier: "execute",
  },
  {
    name: "read_terminal",
    description: "Read terminal scrollback (up to 500 lines).",
    parameters: {
      type: "object",
      properties: {
        lines: {
          type: "integer",
          description: "Lines to read (default: 50, max: 500)",
        },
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
        path: {
          type: "string",
          description: "File path",
        },
        max_lines: {
          type: "integer",
          description: "Max lines (default: 200)",
        },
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
        path: {
          type: "string",
          description: "File path",
        },
        content: {
          type: "string",
          description: "Content to write",
        },
      },
      required: ["path", "content"],
    },
    riskTier: "write",
  },
  {
    name: "get_working_directory",
    description: "Get current working directory.",
    parameters: {
      type: "object",
      properties: {},
    },
    riskTier: "read",
  },
  {
    name: "web_scrape",
    description:
      "Fetch a web page and convert it to readable Markdown. Best for articles, documentation, and blog posts. WARNING: Large pages (file directories, long listings) will be truncated — for those, use exec_command with curl+grep instead. You have full internet access.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Full URL to scrape (must start with http:// or https://)",
        },
      },
      required: ["url"],
    },
    riskTier: "read",
  },
  {
    name: "web_search",
    description:
      "Ask a question about a specific web page. Requires a URL — this is NOT a general search engine. To search the web, first use web_scrape on a Google URL like https://www.google.com/search?q=your+query, then use web_search on specific result pages to extract answers.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "URL of the page to query (must start with http:// or https://). This is required — do not pass an empty string.",
        },
        question: {
          type: "string",
          description: "Question to answer about the page content",
        },
      },
      required: ["url", "question"],
    },
    riskTier: "read",
  },
  {
    name: "batch_commands",
    description:
      "Execute multiple independent shell commands in one call. Returns structured output " +
      "with per-command results. Use instead of calling exec_command repeatedly when commands " +
      "are independent (different topics, no shared state). Max 10 commands.",
    parameters: {
      type: "object",
      properties: {
        commands: {
          type: "array",
          items: { type: "string" },
          description: "Array of shell commands to execute",
        },
        stop_on_error: {
          type: "boolean",
          description: "Stop executing remaining commands if one fails (default: false)",
        },
      },
      required: ["commands"],
    },
    riskTier: "execute",
  },
];

// Code search tools — loaded when message mentions search/find/code
export const CODE_SEARCH_TOOLS: ToolDefinition[] = [
  {
    name: "search_code",
    description: "Search file contents with ripgrep (regex, filtering, context).",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Regex pattern",
        },
        path: {
          type: "string",
          description: "Search path (default: workspace root)",
        },
        mode: {
          type: "string",
          enum: ["content", "files", "count"],
          description: "Output: files|content|count (default: files)",
        },
        file_type: {
          type: "string",
          description: "Language filter (e.g. ts, py)",
        },
        case_insensitive: { type: "boolean", description: "Case-insensitive" },
        max_results: {
          type: "integer",
          description: "Max results (default: 50)",
        },
        glob: {
          type: "string",
          description: "Glob pattern to filter files (e.g. '*.ts', 'src/**/*.js').",
        },
        word_match: {
          type: "boolean",
          description: "Match whole words only.",
        },
        fixed_string: {
          type: "boolean",
          description: "Treat pattern as literal string, not regex.",
        },
        multiline: {
          type: "boolean",
          description: "Enable multiline matching (dot matches newlines).",
        },
        context_lines: {
          type: "integer",
          description: "Number of context lines around each match. Default: 2.",
        },
      },
      required: ["pattern"],
    },
    riskTier: "read",
  },
  {
    name: "find_files",
    description: "Find files by name or glob pattern.",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Filename pattern (regex or glob)",
        },
        path: {
          type: "string",
          description: "Search path (default: workspace root)",
        },
        extension: {
          type: "string",
          description: "Extension filter (e.g. ts, py)",
        },
        max_results: {
          type: "integer",
          description: "Max results (default: 50)",
        },
        glob_mode: {
          type: "boolean",
          description: "Treat pattern as glob instead of regex.",
        },
        type: {
          type: "string",
          enum: ["file", "directory", "symlink"],
          description: "Filter by entry type. Default: file.",
        },
        max_depth: {
          type: "integer",
          description: "Maximum directory depth. Default: 10.",
        },
      },
      required: ["pattern"],
    },
    riskTier: "read",
  },
  {
    name: "search_code_structural",
    description: "Search code by AST pattern via ast-grep. Use $VAR for single nodes, $$$ for multiple.",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "AST pattern ($VAR=single, $$$=multiple)",
        },
        language: {
          type: "string",
          description: "Language (e.g. ts, py, go)",
        },
        path: {
          type: "string",
          description: "Search path (default: workspace root)",
        },
        max_results: {
          type: "integer",
          description: "Max results (default: 30)",
        },
      },
      required: ["pattern", "language"],
    },
    riskTier: "read",
  },
  {
    name: "list_symbols",
    description: "List symbols (functions, classes, types) via ctags.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File or directory path",
        },
        kind: {
          type: "string",
          enum: ["function", "class", "method", "type", "variable", "all"],
          description: "Kind filter (default: all)",
        },
        language: {
          type: "string",
          description: "Language filter (e.g. TypeScript)",
        },
        max_results: {
          type: "integer",
          description: "Max results (default: 100)",
        },
      },
      required: ["path"],
    },
    riskTier: "read",
  },
];

// Memory tools — loaded when message mentions recall/remember/history
export const MEMORY_TOOLS: ToolDefinition[] = [
  {
    name: "save_memory",
    description: "Store knowledge for future recall.",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "Knowledge to save",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Categorization tags",
        },
        source: {
          type: "string",
          description: "Origin (e.g. user, file, command)",
        },
      },
      required: ["content"],
    },
    riskTier: "write",
  },
  {
    name: "search_memory",
    description: "Search saved knowledge and past conversations.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query",
        },
        limit: {
          type: "integer",
          description: "Max results (default: 10)",
        },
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
        query: {
          type: "string",
          description: "Search query",
        },
        limit: {
          type: "integer",
          description: "Max results (default: 10)",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];

// Web & MCP tools — loaded when message mentions URLs, browse, scrape, research, etc.
// Note: web_scrape and web_search are now in CORE_TOOL_DEFINITIONS (always available).
export const WEB_TOOLS: ToolDefinition[] = [
  {
    name: "web_crawl",
    description:
      "Crawl a website by following links from a starting URL. Use for indexing or exploring multiple pages on the same site. Returns Markdown content from each page. Not suitable for large file directories — use exec_command with curl+grep for those.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Starting URL",
        },
        max_depth: {
          type: "integer",
          description: "Link depth (default: 1)",
        },
        max_pages: {
          type: "integer",
          description: "Max pages (default: 5)",
        },
      },
      required: ["url"],
    },
    riskTier: "read",
  },
  {
    name: "discover_tools",
    description:
      "List all available tools from connected MCP servers. Use this when you need to find what capabilities are available beyond your core tools.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Filter by name or description",
        },
      },
    },
    riskTier: "read",
  },
  {
    name: "internet_search",
    description:
      "Search the internet using SearXNG metasearch engine. Returns a list of results with titles, URLs, and snippets. Use this to discover URLs before scraping them with web_scrape. Supports time range filtering and pagination.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query",
        },
        pageno: {
          type: "integer",
          description: "Result page number (1-20). Default: 1.",
        },
        time_range: {
          type: "string",
          enum: ["day", "week", "month", "year"],
          description: "Filter results by time period.",
        },
        language: {
          type: "string",
          description: "Language code (e.g. 'en', 'en-US').",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
  {
    name: "search_tool_results",
    description:
      "Search through previously retrieved tool results in this conversation. " +
      "Use to recall specific details from earlier web scrapes, command outputs, " +
      "or search results without re-fetching. Best for exact recall: error messages, " +
      "file paths, URLs, specific data points.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query — use specific keywords from what you're looking for",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];

// Download tool — loaded when message mentions download/fetch/save/pull/gguf/model
export const DOWNLOAD_TOOLS: ToolDefinition[] = [
  {
    name: "download_file",
    description:
      "Download a file from a URL to the local Downloads directory. ALWAYS use this tool when the user asks to download something — never use exec_command with wget or curl for downloads. Supports parallel chunked transfers with automatic resume for large files (models, datasets, ROMs, archives). Progress is shown in real-time in the Downloads tab. You can call this multiple times for batch downloads.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Direct URL to the file (must start with http:// or https://). For file listing pages, first extract individual file URLs, then call download_file for each one.",
        },
        filename: {
          type: "string",
          description: "Optional filename override (default: derived from URL)",
        },
      },
      required: ["url"],
    },
    riskTier: "execute",
  },
];

// Browser tools — loaded when message mentions browse/interact/click/form
export const BROWSER_TOOLS: ToolDefinition[] = [
  {
    name: "browse_web",
    description: "Browse web pages interactively. Call 'snapshot' first to get element refs (@e1, @e2), then use them: 'click @e1', 'fill @e2 text'. Start with 'open URL'.",
    parameters: {
      type: "object",
      properties: {
        commands: {
          type: "array",
          items: { type: "string" },
          description: "Agent-browser commands (e.g. 'open URL', 'click @e1')",
        },
      },
      required: ["commands"],
    },
    riskTier: "execute",
  },
];

// SSH tools — loaded when message mentions ssh/remote/server/tunnel
export const SSH_TOOLS: ToolDefinition[] = [
  {
    name: "ssh_connect",
    description: "Connect to remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        host: {
          type: "string",
          description: "Hostname or IP",
        },
        user: {
          type: "string",
          description: "Username (default: current user)",
        },
        port: {
          type: "integer",
          description: "Port (default: 22)",
        },
        password: {
          type: "string",
          description: "Password (prefer key-based auth)",
        },
        key_path: {
          type: "string",
          description: "Private key path",
        },
        use_agent: {
          type: "boolean",
          description: "Use SSH agent (default: true)",
        },
      },
      required: ["host"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_run",
    description: "Run command on remote SSH host.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        command: {
          type: "string",
          description: "Remote command",
        },
        timeout_ms: {
          type: "integer",
          description: "Timeout ms (default: 30000)",
        },
      },
      required: ["connection_id", "command"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_read_file",
    description: "Read file on remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        remote_path: {
          type: "string",
          description: "Remote file path",
        },
      },
      required: ["connection_id", "remote_path"],
    },
    riskTier: "read",
  },
  {
    name: "ssh_write_file",
    description: "Write file on remote host via SSH.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        remote_path: {
          type: "string",
          description: "Remote file path",
        },
        content: {
          type: "string",
          description: "Content to write",
        },
      },
      required: ["connection_id", "remote_path", "content"],
    },
    riskTier: "write",
  },
  {
    name: "ssh_tunnel",
    description: "Create SSH port-forwarding tunnel.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
        local_port: {
          type: "integer",
          description: "Local port",
        },
        remote_host: {
          type: "string",
          description: "Remote host (default: 127.0.0.1)",
        },
        remote_port: {
          type: "integer",
          description: "Remote port",
        },
      },
      required: ["connection_id", "local_port", "remote_port"],
    },
    riskTier: "execute",
  },
  {
    name: "ssh_list_connections",
    description: "List active SSH connections.",
    parameters: {
      type: "object",
      properties: {},
    },
    riskTier: "read",
  },
  {
    name: "ssh_disconnect",
    description: "Close SSH connection and its tunnels.",
    parameters: {
      type: "object",
      properties: {
        connection_id: {
          type: "string",
          description: "Connection ID",
        },
      },
      required: ["connection_id"],
    },
    riskTier: "write",
  },
];

// System info tool — loaded when message mentions hardware/gpu/specs/topology
export const SYSTEM_INFO_TOOLS: ToolDefinition[] = [
  {
    name: "get_system_info",
    description:
      "Get hardware specs, network topology, running services, and OS details " +
      "for the local machine and known network hosts.",
    parameters: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["all", "hardware", "network", "services", "os"],
          description:
            "What category of system information to return. Defaults to 'all'.",
        },
      },
    },
    riskTier: "read",
  },
];

// Llama update tool — loaded when message mentions update/version/upgrade llama
export const LLAMA_UPDATE_TOOLS: ToolDefinition[] = [
  {
    name: "check_llama_updates",
    description:
      "Check if a newer ik_llama.cpp binary is available and report current vs latest version.",
    parameters: {
      type: "object",
      properties: {},
    },
    riskTier: "read",
  },
];

// Video generation tools — loaded when message mentions video/animate/ltx
export const VIDEO_TOOLS: ToolDefinition[] = [
  {
    name: "generate_video",
    description:
      "Generate a video from a local image file using LTX-2.3. " +
      "Cold start takes 30-60s on first call. Generation takes 1-3 minutes depending on resolution. " +
      "The tool blocks until the video is downloaded locally. " +
      "Requires an absolute local file path to a source image (png, jpg, webp). " +
      "If the user provides a URL, download the image first with exec_command.",
    parameters: {
      type: "object",
      properties: {
        image_path: {
          type: "string",
          description: "Absolute local file path to source image (png, jpg, webp)",
        },
        prompt: {
          type: "string",
          description: "Text prompt describing desired motion and action",
        },
        resolution: {
          type: "string",
          enum: ["sd", "sd-portrait", "hd", "hd-portrait", "fullhd", "square"],
          description:
            "Resolution preset (default: hd). sd=512x288, hd=960x544, fullhd=1280x720, square=544x544. Portrait variants swap width/height.",
        },
        duration: {
          type: "string",
          enum: ["short", "medium", "long"],
          description: "Duration preset (default: medium). short=3s, medium=5s, long=8s.",
        },
        seed: {
          type: "integer",
          description: "Random seed for reproducibility (omit for random)",
        },
        audio: {
          type: "boolean",
          description: "Generate synchronized audio (default: true)",
        },
      },
      required: ["image_path", "prompt"],
    },
    riskTier: "execute",
  },
];

// Knowledge base tools — loaded when message mentions documents/uploaded files/knowledge base
export const KNOWLEDGE_TOOLS: ToolDefinition[] = [
  {
    name: "search_knowledge",
    description:
      "Search the knowledge base for information from uploaded documents, saved chat exports, and extracted memories. Use when the user references previously uploaded files, asks about saved content, or needs context from past conversations that were exported.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query — describe what information you're looking for",
        },
        limit: {
          type: "integer",
          description: "Max results (default: 10)",
        },
        source: {
          type: "string",
          enum: ["document", "chat-export", "auto-extract", "conversation", "user-request"],
          description: "Optional: only search specific knowledge sources",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];
