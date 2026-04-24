import { useState, useMemo } from "react";
import {
  CollapsibleSection,
  Stack,
  Group,
  Text,
  Badge,
  Box,
  Code,
} from "@bonobo/ui";
import { PolyGlobe, PolyCode, PolyBrain, PolyFile, PolyTools, PolyLayerGroup } from "@bonobo/ui";
import classes from "./ApiChart.module.css";

interface Endpoint {
  id: string;
  name: string;
  method: string;
  path: string;
}

interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
  endpoints: Endpoint[];
}

const ICON_MAP: Record<string, React.ComponentType<{ size?: number; primary: string; secondary: string }>> = {
  PolyGlobe,
  PolyCode,
  PolyBrain,
  PolyFile,
  PolyTools,
  PolyLayerGroup,
};

const COLOR_MAP: Record<string, { primary: string; secondary: string }> = {
  chat: { primary: "#ff6b9d", secondary: "#ff6b9d44" },
  models: { primary: "#c084fc", secondary: "#c084fc44" },
  llama: { primary: "#f97316", secondary: "#f9731644" },
  system: { primary: "#3b82f6", secondary: "#3b82f644" },
  mcp: { primary: "#00d4aa", secondary: "#00d4aa44" },
  ssh: { primary: "#3b82f6", secondary: "#3b82f644" },
  cli: { primary: "#8888a0", secondary: "#8888a044" },
  downloads: { primary: "#eab308", secondary: "#eab30844" },
  screenshots: { primary: "#ef4444", secondary: "#ef444444" },
  benchmarks: { primary: "#22c55e", secondary: "#22c55e44" },
  knowledge: { primary: "#00d4aa", secondary: "#00d4aa44" },
  projects: { primary: "#c084fc", secondary: "#c084fc44" },
  profiles: { primary: "#3b82f6", secondary: "#3b82f644" },
  toolbox: { primary: "#8888a0", secondary: "#8888a044" },
  agents: { primary: "#c084fc", secondary: "#c084fc44" },
  synthetic: { primary: "#eab308", secondary: "#eab30844" },
  vpn: { primary: "#22c55e", secondary: "#22c55e44" },
  bonobo_ui: { primary: "#ff6b9d", secondary: "#ff6b9d44" },
  media: { primary: "#ef4444", secondary: "#ef444444" },
  deprecated: { primary: "#55556a", secondary: "#55556a44" },
  health: { primary: "#22c55e", secondary: "#22c55e44" },
  conversations: { primary: "#ff6b9d", secondary: "#ff6b9d44" },
};

const METHOD_COLORS: Record<string, string> = {
  GET: "green",
  POST: "blue",
  PUT: "yellow",
  DELETE: "red",
  PATCH: "orange",
};

const API_DATA: Category[] = [
  {
    id: "health",
    name: "Health",
    icon: "PolyGlobe",
    color: "health",
    endpoints: [
      { id: "health-check", name: "Health Check", method: "GET", path: "/health" },
    ],
  },
  {
    id: "chat",
    name: "Chat",
    icon: "PolyBrain",
    color: "chat",
    endpoints: [
      { id: "send-chat", name: "Send Chat Message", method: "POST", path: "/api/chat" },
      { id: "chat-file", name: "Chat with File Upload", method: "POST", path: "/api/chat/file" },
      { id: "chat-debug", name: "Create Debug Dump", method: "POST", path: "/api/chat/debug" },
    ],
  },
  {
    id: "conversations",
    name: "Conversations",
    icon: "PolyBrain",
    color: "conversations",
    endpoints: [
      { id: "list-conversations", name: "List Conversations", method: "GET", path: "/api/conversations" },
      { id: "create-conversation", name: "Create Conversation", method: "POST", path: "/api/conversations" },
      { id: "delete-conversation", name: "Delete Conversation", method: "DELETE", path: "/api/conversations/:id" },
    ],
  },
  {
    id: "models",
    name: "Models",
    icon: "PolyTools",
    color: "models",
    endpoints: [
      { id: "list-models", name: "List Models", method: "GET", path: "/api/models" },
      { id: "get-installed", name: "Get Installed Models", method: "GET", path: "/api/models/installed" },
      { id: "search-models", name: "Search Models", method: "GET", path: "/api/models/search" },
      { id: "download-model", name: "Download Model", method: "POST", path: "/api/models/download" },
      { id: "repo-info", name: "Get Model Repo Info", method: "GET", path: "/api/models/repo/:id/info" },
      { id: "repo-tree", name: "Get Model Repo Tree", method: "GET", path: "/api/models/repo/:id/tree" },
      { id: "inspect-gguf", name: "Inspect GGUF File", method: "POST", path: "/api/models/gguf/inspect" },
      { id: "download-progress", name: "Get Download Progress", method: "GET", path: "/api/models/download/progress" },
      { id: "pause-download", name: "Pause Model Download", method: "POST", path: "/api/models/download/pause" },
      { id: "resume-download", name: "Resume Model Download", method: "POST", path: "/api/models/download/resume" },
      { id: "cancel-download", name: "Cancel Model Download", method: "POST", path: "/api/models/download/cancel" },
      { id: "delete-model", name: "Delete Installed Model", method: "DELETE", path: "/api/models/installed/:id" },
      { id: "scan-models", name: "Scan Models Directory", method: "POST", path: "/api/models/scan" },
      { id: "model-updates", name: "Get Model Updates", method: "GET", path: "/api/models/updates" },
      { id: "check-updates", name: "Check Model Updates", method: "POST", path: "/api/models/updates/check" },
      { id: "hf-token-status", name: "Get HF Token Status", method: "GET", path: "/api/models/hf/token" },
      { id: "set-hf-token", name: "Set HF Token", method: "PUT", path: "/api/models/hf/token" },
      { id: "delete-hf-token", name: "Delete HF Token", method: "DELETE", path: "/api/models/hf/token" },
    ],
  },
  {
    id: "llama",
    name: "Llama",
    icon: "PolyTools",
    color: "llama",
    endpoints: [
      { id: "llama-status", name: "Llama Status", method: "GET", path: "/api/llama/status" },
      { id: "llama-config", name: "Llama Config", method: "GET", path: "/api/llama/config" },
      { id: "llama-presets", name: "Llama Presets", method: "GET", path: "/api/llama/presets" },
      { id: "start-llama", name: "Start Llama", method: "POST", path: "/api/llama/start" },
      { id: "stop-llama", name: "Stop Llama", method: "POST", path: "/api/llama/stop" },
      { id: "llama-stream", name: "Llama Status Stream", method: "GET", path: "/api/llama/status/stream" },
      { id: "restart-llama", name: "Restart Llama", method: "POST", path: "/api/llama/restart" },
      { id: "select-preset", name: "Select Llama Preset", method: "POST", path: "/api/llama/preset" },
      { id: "swap-model", name: "Swap Llama Model", method: "POST", path: "/api/llama/model/swap" },
      { id: "get-overrides", name: "Get Llama Overrides", method: "GET", path: "/api/llama/overrides" },
      { id: "set-override", name: "Set Llama Override", method: "PUT", path: "/api/llama/overrides" },
      { id: "merge-override", name: "Merge Llama Override", method: "POST", path: "/api/llama/overrides/merge" },
      { id: "get-rollback", name: "Get Override Rollback", method: "GET", path: "/api/llama/overrides/rollback" },
      { id: "apply-rollback", name: "Apply Override Rollback", method: "POST", path: "/api/llama/overrides/rollback" },
      { id: "clear-rollback", name: "Clear Override Rollback", method: "DELETE", path: "/api/llama/overrides/rollback" },
      { id: "clear-override", name: "Clear Llama Override", method: "DELETE", path: "/api/llama/overrides" },
      { id: "speed-test", name: "Run Speed Test", method: "POST", path: "/api/llama/speedtest" },
      { id: "latest-speedtest", name: "Get Latest Speed Tests", method: "GET", path: "/api/llama/speedtest/latest" },
      { id: "speedtest-history", name: "Get Speed Test History", method: "GET", path: "/api/llama/speedtest/history" },
      { id: "delete-speedtest", name: "Delete Speed Test Record", method: "DELETE", path: "/api/llama/speedtest/:id" },
      { id: "autotune", name: "Run Auto-Tune", method: "POST", path: "/api/llama/autotune" },
      { id: "autotune-history", name: "Get Auto-Tune History", method: "GET", path: "/api/llama/autotune/history" },
    ],
  },
  {
    id: "llama-updates",
    name: "Llama Updates",
    icon: "PolyLayerGroup",
    color: "llama",
    endpoints: [
      { id: "update-info", name: "Get Llama Update Info", method: "GET", path: "/api/llama-updates/info" },
      { id: "check-updates", name: "Check for Llama Updates", method: "POST", path: "/api/llama-updates/check" },
      { id: "update-status", name: "Get Llama Update Status", method: "GET", path: "/api/llama-updates/status" },
      { id: "install-update", name: "Install Llama Update", method: "POST", path: "/api/llama-updates/install" },
      { id: "install-progress", name: "Get Llama Install Progress", method: "GET", path: "/api/llama-updates/install/progress" },
      { id: "poll-install", name: "Poll Llama Install Status", method: "GET", path: "/api/llama-updates/install/poll" },
      { id: "rollback-update", name: "Rollback Llama Update", method: "POST", path: "/api/llama-updates/rollback" },
      { id: "list-builds", name: "List Llama Builds", method: "GET", path: "/api/llama-updates/builds" },
      { id: "switch-build", name: "Switch Llama Build", method: "POST", path: "/api/llama-updates/builds/switch" },
      { id: "delete-build", name: "Delete Llama Build", method: "DELETE", path: "/api/llama-updates/builds/:id" },
    ],
  },
  {
    id: "mcp",
    name: "MCP",
    icon: "PolyGlobe",
    color: "mcp",
    endpoints: [
      { id: "list-servers", name: "List MCP Servers", method: "GET", path: "/api/mcp/servers" },
      { id: "connect-server", name: "Connect MCP Server", method: "POST", path: "/api/mcp/servers/connect" },
      { id: "disconnect-server", name: "Disconnect MCP Server", method: "POST", path: "/api/mcp/servers/disconnect" },
      { id: "test-server", name: "Test MCP Server", method: "POST", path: "/api/mcp/servers/test" },
    ],
  },
  {
    id: "ssh",
    name: "SSH",
    icon: "PolyLayerGroup",
    color: "ssh",
    endpoints: [
      { id: "list-connections", name: "List SSH Connections", method: "GET", path: "/api/ssh/connections" },
      { id: "disconnect-ssh", name: "Disconnect SSH Connection", method: "DELETE", path: "/api/ssh/connections/:id" },
      { id: "list-tunnels", name: "List SSH Tunnels", method: "GET", path: "/api/ssh/tunnels" },
      { id: "close-tunnel", name: "Close SSH Tunnel", method: "DELETE", path: "/api/ssh/tunnels/:id" },
      { id: "list-hosts", name: "List SSH Hosts", method: "GET", path: "/api/ssh/hosts" },
      { id: "ssh-env", name: "Get SSH Environment", method: "GET", path: "/api/ssh/environment" },
      { id: "probe-host", name: "Probe SSH Host", method: "POST", path: "/api/ssh/hosts/probe" },
    ],
  },
  {
    id: "system",
    name: "System",
    icon: "PolyTools",
    color: "system",
    endpoints: [
      { id: "system-distro", name: "System Distro", method: "GET", path: "/api/system/distro" },
      { id: "system-vram", name: "System VRAM", method: "GET", path: "/api/system/vram" },
      { id: "system-resources", name: "System Resources", method: "GET", path: "/api/system/resources" },
      { id: "system-whoami", name: "System Who Am I", method: "GET", path: "/api/system/whoami" },
      { id: "services-status", name: "Get Services Status", method: "GET", path: "/api/system/services" },
      { id: "knowledge-map", name: "Get Knowledge Map", method: "GET", path: "/api/system/knowledge-map" },
      { id: "build-memory-graph", name: "Build Memory Graph", method: "POST", path: "/api/system/memory-graph" },
      { id: "tool-groups", name: "Get Tool Groups", method: "GET", path: "/api/system/tool-groups" },
      { id: "get-video-model", name: "Get Video Model", method: "GET", path: "/api/system/video-model" },
      { id: "set-video-model", name: "Set Video Model", method: "PUT", path: "/api/system/video-model" },
      { id: "open-folder", name: "Open Folder", method: "POST", path: "/api/system/open-folder" },
    ],
  },
  {
    id: "cli-tools",
    name: "CLI Tools",
    icon: "PolyCode",
    color: "cli",
    endpoints: [
      { id: "add-tool-source", name: "Add CLI Tool Source", method: "POST", path: "/api/cli/tools/sources" },
      { id: "refresh-tools", name: "Refresh CLI Tools", method: "POST", path: "/api/cli/tools/refresh" },
      { id: "remove-tool-source", name: "Remove CLI Tool Source", method: "DELETE", path: "/api/cli/tools/sources/:id" },
      { id: "tool-suggestions", name: "Get CLI Tool Suggestions", method: "GET", path: "/api/cli/tools/suggestions" },
      { id: "discover-openapi", name: "Discover OpenAPI Spec", method: "POST", path: "/api/cli/tools/discover" },
      { id: "get-access-levels", name: "Get CLI Tool Access Levels", method: "GET", path: "/api/cli/tools/access" },
      { id: "set-access-level", name: "Set CLI Tool Access Level", method: "PUT", path: "/api/cli/tools/access" },
    ],
  },
  {
    id: "downloads",
    name: "Downloads",
    icon: "PolyLayerGroup",
    color: "downloads",
    endpoints: [
      { id: "list-downloads", name: "List Downloads", method: "GET", path: "/api/downloads" },
      { id: "start-download", name: "Start Download", method: "POST", path: "/api/downloads" },
      { id: "download-content", name: "Get Download Content", method: "GET", path: "/api/downloads/:id/content" },
      { id: "delete-all-downloads", name: "Delete All Downloads", method: "DELETE", path: "/api/downloads" },
    ],
  },
  {
    id: "screenshots",
    name: "Screenshots",
    icon: "PolyFile",
    color: "screenshots",
    endpoints: [
      { id: "save-screenshot", name: "Save Screenshot", method: "POST", path: "/api/screenshots" },
      { id: "list-screenshots", name: "List Screenshots", method: "GET", path: "/api/screenshots" },
      { id: "screenshot-thumb", name: "Get Screenshot Thumbnail", method: "GET", path: "/api/screenshots/:id/thumb" },
      { id: "download-screenshot", name: "Download Screenshot", method: "GET", path: "/api/screenshots/:id/download" },
      { id: "delete-screenshot", name: "Delete Screenshot", method: "DELETE", path: "/api/screenshots/:id" },
      { id: "delete-all-screenshots", name: "Delete All Screenshots", method: "DELETE", path: "/api/screenshots" },
    ],
  },
  {
    id: "benchmarks",
    name: "Benchmarks",
    icon: "PolyLayerGroup",
    color: "benchmarks",
    endpoints: [
      { id: "benchmark-results", name: "Benchmark Results", method: "GET", path: "/api/benchmarks" },
      { id: "run-benchmark", name: "Run Benchmark", method: "POST", path: "/api/benchmarks/run" },
    ],
  },
  {
    id: "knowledge",
    name: "Knowledge",
    icon: "PolyBrain",
    color: "knowledge",
    endpoints: [
      { id: "knowledge-docs", name: "Knowledge Documents", method: "GET", path: "/api/knowledge/docs" },
      { id: "knowledge-status", name: "Knowledge Status", method: "GET", path: "/api/knowledge/status" },
      { id: "ingest-doc", name: "Ingest Document", method: "POST", path: "/api/knowledge/ingest" },
      { id: "ingest-chat", name: "Ingest Chat Export", method: "POST", path: "/api/knowledge/ingest/chat" },
      { id: "doc-content", name: "Get Document Content", method: "GET", path: "/api/knowledge/docs/:id" },
      { id: "delete-doc", name: "Delete Document", method: "DELETE", path: "/api/knowledge/docs/:id" },
      { id: "list-memories", name: "List Memories", method: "GET", path: "/api/knowledge/memories" },
      { id: "delete-memory", name: "Delete Memory", method: "DELETE", path: "/api/knowledge/memories/:id" },
    ],
  },
  {
    id: "projects",
    name: "Projects",
    icon: "PolyFile",
    color: "projects",
    endpoints: [
      { id: "list-projects", name: "List Projects", method: "GET", path: "/api/projects" },
      { id: "create-project", name: "Create Project", method: "POST", path: "/api/projects" },
      { id: "projects-by-conversation", name: "Get Projects by Conversation", method: "GET", path: "/api/projects/by-conversation/:id" },
      { id: "project-dirs", name: "List Project Directories", method: "GET", path: "/api/projects/:id/dirs" },
      { id: "update-project", name: "Update Project", method: "PUT", path: "/api/projects/:id" },
      { id: "delete-project", name: "Delete Project", method: "DELETE", path: "/api/projects/:id" },
      { id: "project-files", name: "List Project Files", method: "GET", path: "/api/projects/:id/files" },
      { id: "add-file", name: "Add File to Project", method: "POST", path: "/api/projects/:id/files" },
      { id: "remove-file", name: "Remove File from Project", method: "DELETE", path: "/api/projects/:id/files/:fileId" },
      { id: "file-content", name: "Get Project File Content", method: "GET", path: "/api/projects/:id/files/:fileId/content" },
      { id: "save-file-content", name: "Save Project File Content", method: "PUT", path: "/api/projects/:id/files/:fileId/content" },
      { id: "project-scripts", name: "List Project Scripts", method: "GET", path: "/api/projects/:id/scripts" },
      { id: "add-script", name: "Add Script to Project", method: "POST", path: "/api/projects/:id/scripts" },
      { id: "update-script", name: "Update Script Content", method: "PUT", path: "/api/projects/:id/scripts/:scriptId" },
      { id: "run-script", name: "Run Project Script", method: "POST", path: "/api/projects/:id/scripts/:scriptId/run" },
      { id: "delete-script", name: "Delete Project Script", method: "DELETE", path: "/api/projects/:id/scripts/:scriptId" },
      { id: "project-conversations", name: "List Project Conversations", method: "GET", path: "/api/projects/:id/conversations" },
      { id: "link-conversation", name: "Link Conversation to Project", method: "POST", path: "/api/projects/:id/conversations" },
      { id: "unlink-conversation", name: "Unlink Conversation from Project", method: "DELETE", path: "/api/projects/:id/conversations/:convId" },
    ],
  },
  {
    id: "profiles",
    name: "Profiles",
    icon: "PolyLayerGroup",
    color: "profiles",
    endpoints: [
      { id: "current-profile", name: "Get Current Profile", method: "GET", path: "/api/profiles/current" },
      { id: "set-current-profile", name: "Set Current Profile", method: "PUT", path: "/api/profiles/current" },
      { id: "get-profile", name: "Get Profile", method: "GET", path: "/api/profiles/:id" },
      { id: "update-profile", name: "Update Profile", method: "PUT", path: "/api/profiles/:id" },
      { id: "delete-profile", name: "Delete Profile", method: "DELETE", path: "/api/profiles/:id" },
      { id: "restore-profile", name: "Restore Profile", method: "POST", path: "/api/profiles/:id/restore" },
    ],
  },
  {
    id: "toolbox",
    name: "Toolbox",
    icon: "PolyTools",
    color: "toolbox",
    endpoints: [
      { id: "get-builtin-tools", name: "Get Builtin Tools", method: "GET", path: "/api/toolbox/builtin" },
      { id: "set-builtin-tools", name: "Set Builtin Tools", method: "PUT", path: "/api/toolbox/builtin" },
      { id: "get-mcp-sources", name: "Get MCP Sources", method: "GET", path: "/api/toolbox/mcp-sources" },
      { id: "set-mcp-sources", name: "Set MCP Sources", method: "PUT", path: "/api/toolbox/mcp-sources" },
      { id: "get-infrastructure", name: "Get Infrastructure", method: "GET", path: "/api/toolbox/infra" },
      { id: "set-infrastructure", name: "Set Infrastructure", method: "PUT", path: "/api/toolbox/infra" },
    ],
  },
  {
    id: "agents",
    name: "Agents",
    icon: "PolyBrain",
    color: "agents",
    endpoints: [
      { id: "list-agents", name: "List Agents", method: "GET", path: "/api/agents" },
      { id: "list-ollama-models", name: "List Ollama Models", method: "GET", path: "/api/agents/ollama/models" },
      { id: "update-agent-model", name: "Update Agent Model", method: "PUT", path: "/api/agents/:id/model" },
      { id: "reset-agent-model", name: "Reset Agent Model", method: "DELETE", path: "/api/agents/:id/model" },
    ],
  },
  {
    id: "synthetic",
    name: "Synthetic",
    icon: "PolyLayerGroup",
    color: "synthetic",
    endpoints: [
      { id: "synthetic-status", name: "Get Synthetic Status", method: "GET", path: "/api/synthetic/status" },
      { id: "provider-status", name: "Get Provider Status", method: "GET", path: "/api/synthetic/providers/:name/status" },
      { id: "set-provider-key", name: "Set Provider API Key", method: "PUT", path: "/api/synthetic/providers/:name/key" },
      { id: "provider-usage", name: "Get Provider Usage", method: "GET", path: "/api/synthetic/providers/:name/usage" },
      { id: "record-usage", name: "Record Token Usage", method: "POST", path: "/api/synthetic/usage/record" },
      { id: "set-provider-budget", name: "Set Provider Budget", method: "PUT", path: "/api/synthetic/providers/:name/budget" },
    ],
  },
  {
    id: "vpn",
    name: "VPN Gateway",
    icon: "PolyGlobe",
    color: "vpn",
    endpoints: [
      { id: "get-vpn-proxy", name: "Get VPN Proxy Config", method: "GET", path: "/api/vpn/proxy" },
      { id: "set-vpn-proxy", name: "Set VPN Proxy Config", method: "PUT", path: "/api/vpn/proxy" },
      { id: "test-vpn-proxy", name: "Test VPN Proxy", method: "POST", path: "/api/vpn/proxy/test" },
    ],
  },
  {
    id: "bonobo-ui",
    name: "Bonobo UI",
    icon: "PolyBrain",
    color: "bonobo_ui",
    endpoints: [
      { id: "list-releases", name: "List Bonobo UI Releases", method: "GET", path: "/api/bonobo-ui/releases" },
      { id: "get-release", name: "Get Bonobo UI Release", method: "GET", path: "/api/bonobo-ui/releases/:version" },
      { id: "get-asset", name: "Get Bonobo UI Asset", method: "GET", path: "/api/bonobo-ui/releases/:version/assets/:name" },
    ],
  },
  {
    id: "media",
    name: "Media",
    icon: "PolyFile",
    color: "media",
    endpoints: [
      { id: "serve-media", name: "Serve Media File", method: "GET", path: "/api/media/:path" },
    ],
  },
  {
    id: "deprecated",
    name: "Deprecated",
    icon: "PolyLayerGroup",
    color: "deprecated",
    endpoints: [
      { id: "hf-search-deprecated", name: "HuggingFace Search (Deprecated)", method: "GET", path: "/api/huggingface/search" },
      { id: "hf-models-deprecated", name: "HuggingFace Models (Deprecated)", method: "GET", path: "/api/huggingface/models" },
      { id: "hf-presets-deprecated", name: "HF Presets (Deprecated)", method: "GET", path: "/api/huggingface/presets" },
    ],
  },
];

interface ApiChartProps {
  className?: string;
}

export function ApiChart({ className }: ApiChartProps) {
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => {
    return new Set(API_DATA.slice(0, 4).map((c) => c.id));
  });

  const totalEndpoints = useMemo(() => {
    return API_DATA.reduce((sum, cat) => sum + cat.endpoints.length, 0);
  }, []);

  const methodCounts = useMemo(() => {
    const counts: Record<string, number> = { GET: 0, POST: 0, PUT: 0, DELETE: 0 };
    API_DATA.forEach((cat) => {
      cat.endpoints.forEach((ep) => {
        if (counts[ep.method] !== undefined) counts[ep.method]++;
      });
    });
    return counts;
  }, []);

  const toggleCategory = (categoryId: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  };

  return (
    <Box className={className} style={{ padding: "16px 24px" }}>
      <Stack gap="xl">
        <Stack gap="xs">
          <Text size="xl" fw={700} component="h1">
            Bonobo Terminal API
          </Text>
          <Group gap="md">
            <Text size="sm" c="dimmed">
              bun + hono backend
            </Text>
            <Group gap={6}>
              <Badge size="sm" variant="light" color="teal">
                {totalEndpoints} endpoints
              </Badge>
              <Badge size="sm" variant="light" color="gray">
                {API_DATA.length} groups
              </Badge>
            </Group>
          </Group>
        </Stack>

        <Group gap="xl">
          <Group gap={6}>
            <Badge size="sm" variant="filled" color="green">
              {methodCounts.GET} GET
            </Badge>
            <Badge size="sm" variant="filled" color="blue">
              {methodCounts.POST} POST
            </Badge>
            <Badge size="sm" variant="filled" color="yellow">
              {methodCounts.PUT} PUT
            </Badge>
            <Badge size="sm" variant="filled" color="red">
              {methodCounts.DELETE} DELETE
            </Badge>
          </Group>
        </Group>

        <Stack gap="md">
          {API_DATA.map((category) => {
            const colors = COLOR_MAP[category.color] ?? COLOR_MAP.system;
            const IconComponent = ICON_MAP[category.icon] ?? PolyGlobe;
            const isExpanded = expandedCategories.has(category.id);

            return (
              <CollapsibleSection
                key={category.id}
                opened={isExpanded}
                onToggle={() => toggleCategory(category.id)}
                icon={
                  <IconComponent size={18} primary={colors.primary} secondary={colors.secondary} />
                }
                label={
                  <Text size="sm" fw={500}>
                    {category.name}
                  </Text>
                }
                extra={
                  <Badge size="xs" variant="light" color="gray">
                    {category.endpoints.length}
                  </Badge>
                }
                contentClassName={classes.sectionContent}
              >
                <Stack gap={4}>
                  {category.endpoints.map((endpoint) => (
                    <Group
                      key={endpoint.id}
                      gap="md"
                      style={{ padding: "6px 12px" }}
                      className={classes.endpoint}
                    >
                      <Badge
                        size="xs"
                        variant="filled"
                        color={METHOD_COLORS[endpoint.method] ?? "gray"}
                        className={classes.methodBadge}
                      >
                        {endpoint.method}
                      </Badge>
                      <Text size="xs" className={classes.endpointName}>
                        {endpoint.name}
                      </Text>
                      <Code className={classes.endpointPath}>
                        {endpoint.path}
                      </Code>
                    </Group>
                  ))}
                </Stack>
              </CollapsibleSection>
            );
          })}
        </Stack>
      </Stack>
    </Box>
  );
}
