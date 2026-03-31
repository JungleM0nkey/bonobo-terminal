import type { ToolDefinition } from "../../types/index.js";

// System info tool -- loaded when message mentions hardware/gpu/specs/topology
export const SYSTEM_INFO_TOOLS: ToolDefinition[] = [
  {
    name: "get_system_info",
    description: "Get hardware, network, services, or OS details for local machine and known hosts.",
    parameters: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["all", "hardware", "network", "services", "os"] },
      },
    },
    riskTier: "read",
  },
];

// Llama update tool -- loaded when message mentions update/version/upgrade llama
export const LLAMA_UPDATE_TOOLS: ToolDefinition[] = [
  {
    name: "check_llama_updates",
    description: "Check if a newer ik_llama.cpp binary is available.",
    parameters: { type: "object", properties: {} },
    riskTier: "read",
  },
];

// Browser tools -- loaded when message mentions browse/interact/click/form
export const BROWSER_TOOLS: ToolDefinition[] = [
  {
    name: "browse_web",
    description: "Interactive browser. 'open URL' then 'snapshot' for element refs (@e1), then 'click @e1'/'fill @e2 text'.",
    parameters: {
      type: "object",
      properties: {
        commands: { type: "array", items: { type: "string" } },
      },
      required: ["commands"],
    },
    riskTier: "execute",
  },
];

// Video generation tools -- loaded when message mentions video/animate/ltx
export const VIDEO_TOOLS: ToolDefinition[] = [
  {
    name: "generate_video",
    description: "Generate video from a local image via LTX-2.3. Takes 1-3 min. Download URL images first.",
    parameters: {
      type: "object",
      properties: {
        image_path: { type: "string", description: "Absolute path to image (png/jpg/webp). Use \"attached\" when the user attached an image to their message." },
        prompt: { type: "string", description: "Desired motion/action" },
        resolution: {
          type: "string",
          enum: ["sd", "sd-portrait", "hd", "hd-portrait", "fullhd", "square"],
          description: "Default: hd (960x544)",
        },
        duration: { type: "string", enum: ["short", "medium", "long"], description: "3s/5s/8s, default: medium" },
        seed: { type: "integer" },
        audio: { type: "boolean", description: "Default: true" },
      },
      required: ["image_path", "prompt"],
    },
    riskTier: "execute",
  },
];

// Diagram tools -- loaded when message mentions network diagram/map/topology diagram
export const DIAGRAM_TOOLS: ToolDefinition[] = [
  {
    name: "generate_network_diagram",
    description:
      "Generate a mermaid network diagram of known hosts, services, and local interfaces. Returns valid mermaid markup ready to render.",
    parameters: {
      type: "object",
      properties: {
        include_docker: {
          type: "boolean",
          description: "Include Docker bridge networks. Default: true",
        },
        include_services: {
          type: "boolean",
          description: "Include per-host service details. Default: true",
        },
      },
    },
    riskTier: "read",
  },
];

// MCP management tools -- loaded when message mentions mcp/connect/add tool/discover tools
export const MCP_TOOLS: ToolDefinition[] = [
  {
    name: "discover_tools",
    description: "List available tools from connected MCP servers.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Filter by name/description" },
      },
    },
    riskTier: "read",
  },
  {
    name: "connect_mcp_server",
    description:
      "Connect to an MCP server to add new tools. Supports stdio (npx/docker/python), streamable-http, and sse transports.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Unique name for this server (e.g., 'cloudflare', 'github')" },
        transport: { type: "string", enum: ["stdio", "streamable-http", "sse"], description: "Default: stdio" },
        command: { type: "string", description: "For stdio: executable (e.g., 'npx', 'docker', 'python')" },
        args: { type: "array", items: { type: "string" }, description: "For stdio: command arguments" },
        env: { type: "object", description: "For stdio: extra env vars (e.g., API keys)" },
        url: { type: "string", description: "For streamable-http/sse: server URL" },
      },
      required: ["name"],
    },
    riskTier: "execute",
  },
];

// Knowledge base tools -- loaded when message mentions documents/uploaded files/knowledge base
export const KNOWLEDGE_TOOLS: ToolDefinition[] = [
  {
    name: "search_knowledge",
    description: "Search uploaded documents, chat exports, and extracted memories.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer" },
        source: { type: "string", enum: ["document", "chat-export", "auto-extract", "conversation", "user-request"] },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];
