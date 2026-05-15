import { useSettingsStore } from "../../stores/settingsStore.js";
import { fetchJson } from "../../services/api.js";

export interface SnapshotState {
  frontend: {
    terminalTheme: string;
    terminalFontSize: number;
    codeWordWrap: boolean;
    hiddenTabs: string[];
  };
  inference: {
    globalOverrides: Record<string, unknown>;
    presetOverrides: Record<string, Record<string, unknown>>;
    activePresetId: string | null;
  };
  videoModel: {
    modelId: string;
  };
  agents: Record<string, string>;
  builtinTools: string[];
  /** Per-MCP-tool DISABLED list, `serverName::toolName` keys. Mirrors
   *  `builtinTools`. Empty = all enabled. */
  mcpToolsDisabled: string[];
  externalSources: Array<{ id: string; type: string; url: string }>;
  infrastructure: Array<{ id: string; type: string; host: string }>;
}

interface LlamaOverridesResponse {
  _activePreset?: string;
  [presetId: string]: unknown;
}

interface VideoModelResponse {
  activeModelId: string;
}

interface AgentsResponse {
  agents: Array<{ id: string; model: string }>;
}

interface ToolboxBuiltinToolsResponse {
  builtinTools: string[];
}

interface McpToolsStateResponse {
  disabled: string[];
}

interface ToolboxMcpSourcesResponse {
  externalSources: Array<{ id: string; type: string; url: string }>;
}

interface ToolboxInfrastructureResponse {
  infrastructure: Array<{ id: string; type: string; host: string }>;
}

export function useProfileSnapshot() {
  const settings = useSettingsStore();

  async function gatherSnapshot(): Promise<Omit<SnapshotState, "name" | "createdAt" | "updatedAt">> {
    const [
      overridesData,
      videoData,
      agentsData,
      builtinToolsData,
      mcpToolsStateData,
      mcpSourcesData,
      infraData,
    ] = await Promise.all([
      fetchJson<LlamaOverridesResponse>("/api/llama/overrides"),
      fetchJson<VideoModelResponse>("/api/system/video-model"),
      fetchJson<AgentsResponse>("/api/agents"),
      fetchJson<ToolboxBuiltinToolsResponse>("/api/toolbox/builtin-tools"),
      fetchJson<McpToolsStateResponse>("/api/mcp/tools-state"),
      fetchJson<ToolboxMcpSourcesResponse>("/api/mcp/sources"),
      fetchJson<ToolboxInfrastructureResponse>("/api/infrastructure"),
    ]);

    const globalOverrides: Record<string, unknown> = {};
    const presetOverrides: Record<string, Record<string, unknown>> = {};
    let activePresetId: string | null = null;

    if (overridesData) {
      const entries = Object.entries(overridesData).filter(([k]) => k !== "_activePreset");
      for (const [presetId, overrides] of entries) {
        if (presetId === "_global") {
          Object.assign(globalOverrides, overrides);
        } else {
          presetOverrides[presetId] = overrides as Record<string, unknown>;
        }
        activePresetId = (overridesData as Record<string, unknown>)._activePreset as string | null;
      }
    }

    const agents: Record<string, string> = {};
    if (agentsData?.agents) {
      for (const agent of agentsData.agents) {
        agents[agent.id] = agent.model;
      }
    }

    return {
      frontend: {
        terminalTheme: settings.terminalTheme,
        terminalFontSize: settings.terminalFontSize,
        codeWordWrap: settings.codeWordWrap,
        hiddenTabs: settings.hiddenTabs,
      },
      inference: {
        globalOverrides,
        presetOverrides,
        activePresetId,
      },
      videoModel: {
        modelId: videoData?.activeModelId ?? "ltx",
      },
      agents,
      builtinTools: builtinToolsData?.builtinTools ?? [],
      mcpToolsDisabled: mcpToolsStateData?.disabled ?? [],
      externalSources: mcpSourcesData?.externalSources ?? [],
      infrastructure: infraData?.infrastructure ?? [],
    };
  }

  return { gatherSnapshot };
}
