import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { ToolDefinition } from "../../types/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = join(__dirname, "../../../data/tool-definitions.json");

let data: Record<string, ToolDefinition[]>;
try {
  const raw = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  delete raw.$schema;
  data = raw;
} catch (err) {
  throw new Error(`Failed to load tool definitions from ${DATA_PATH}: ${err}`);
}

export const CORE_TOOL_DEFINITIONS = data.core;
export const MEMORY_TOOLS = data.memory;
export const RUN_CODE_TOOLS = data.runCode;
export const META_TOOLS = data.meta;
export const CODE_SEARCH_TOOLS = data.codeSearch;
export const WEB_TOOLS = data.web;
export const TOOL_RESULT_TOOLS = data.toolResults;
export const DOWNLOAD_TOOLS = data.download;
export const DEVIANTART_TOOLS = data.deviantart;
export const YOUTUBE_TOOLS = data.youtube;
export const SSH_TOOLS = data.ssh;
export const SYSTEM_INFO_TOOLS = data.systemInfo;
export const LLAMA_UPDATE_TOOLS = data.llamaUpdate;
export const BROWSER_TOOLS = data.browser;
export const VIDEO_TOOLS = data.video;
export const DIAGRAM_TOOLS = data.diagram;
export const MCP_TOOLS = data.mcp;
export const KNOWLEDGE_TOOLS = data.knowledge;
export const SUB_AGENT_TOOLS = data.subAgent;
export const MERMAID_AGENT_TOOLS = data.mermaidAgent;
export const RESEARCH_AGENT_TOOLS = data.researchAgent;
