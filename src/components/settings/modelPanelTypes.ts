/* Types and helpers for ModelPanel */

export type LlamaStatus = "stopped" | "starting" | "running" | "stopping" | "error";

export interface ModelPreset {
  id: string;
  label: string;
  description: string;
  modelPath: string;
  remote?: boolean;
  remoteModelId?: string;
  contextSize?: number;
}

export interface LlamaConfig {
  binary: string;
  model: string;
  port: number;
  extraArgs: string[];
  activePresetId: string | null;
  authToken?: string | null;
}

export interface SyntheticStatusData {
  connected: boolean;
  error?: string;
  quota?: { limit: number; requests: number; renewsAt: string } | null;
}

export function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

export function formatQuotaRenewal(renewsAt: string): string {
  const diff = new Date(renewsAt).getTime() - Date.now();
  if (diff <= 0) return "now";
  const hours = Math.floor(diff / 3_600_000);
  const mins = Math.floor((diff % 3_600_000) / 60_000);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/** Shorten preset labels for the compact grid chips. */
export function chipLabel(preset: ModelPreset): { name: string; detail?: string } {
  if (preset.remote) {
    const l = preset.label
      .replace(" (Synthetic)", "")
      .replace("Qwen3.5-", "Q3.5-")
      .replace("Qwen3-Coder ", "Coder ")
      .replace("DeepSeek-", "DS-")
      .replace("GLM-4.7 ", "GLM ")
      .replace("Kimi-", "K-");
    return { name: l };
  }
  const match = preset.label.match(/Q\d[_.]\w+/);
  const quant = match ? match[0] : preset.label.replace("Qwen3.5-9B ", "");
  const isUncensored = preset.id.includes("uncensored");
  const speedMatch = preset.description.match(/(\d+)\s*t\/s/);
  const detail = speedMatch ? `${speedMatch[1]} t/s` : undefined;
  return {
    name: isUncensored ? `${quant} UC` : quant,
    detail,
  };
}
