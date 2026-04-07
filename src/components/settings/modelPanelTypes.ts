/* Types and helpers for ModelPanel */

export { basename } from "../../utils/formatters";

export type LlamaStatus = "stopped" | "starting" | "running" | "stopping" | "error";

export interface ModelPreset {
  id: string;
  label: string;
  description: string;
  briefDescription?: string;
  modelPath: string;
  remote?: boolean;
  vision?: boolean;
  remoteModelId?: string;
  contextSize?: number;
  reasoningFormat?: string;
  thinkingBudget?: number;
  nativeToolCalling?: boolean;
  modelFileSize?: number;
  /** Remote provider name (e.g. "Synthetic", "DeepInfra"). */
  provider?: string;
  /** Per-token pricing in USD per million tokens. */
  pricing?: { inputPerMillion: number; outputPerMillion: number };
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
      .replace("Qwen3.5-", "Q3.5-")
      .replace("Qwen3-Coder ", "Coder ")
      .replace("DeepSeek-", "DS-")
      .replace("GLM-4.7 ", "GLM ")
      .replace("GLM-5.1 754B ", "GLM-5.1 ")
      .replace("MiniMax-", "MM-")
      .replace("Kimi-", "K-")
      .replace("Nemotron-3 Super ", "Nemotron ");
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

/** Derive capability tags from preset metadata + description text. */
export type PresetTag = "thinking" | "coding" | "reasoning" | "tool use" | "uncensored" | "moe" | "agentic" | "vision";

export function extractTags(p: ModelPreset): PresetTag[] {
  const tags: PresetTag[] = [];
  const desc = (p.description + " " + p.label).toLowerCase();
  if (p.reasoningFormat || desc.includes("thinking")) tags.push("thinking");
  if (desc.includes("cod")) tags.push("coding");
  if (desc.includes("reason")) tags.push("reasoning");
  if (desc.includes("tool use") || p.nativeToolCalling) tags.push("tool use");
  if (desc.includes("agentic")) tags.push("agentic");
  if (p.id.includes("uncensored")) tags.push("uncensored");
  if (desc.includes("moe")) tags.push("moe");
  if (p.vision) tags.push("vision");
  return tags;
}

/** Format context size as a human-readable string (e.g. 32768 → "32K", 262144 → "256K"). */
export function formatContext(ctx: number | undefined): string {
  if (!ctx) return "";
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(1)}M`;
  return `${Math.round(ctx / 1024)}K`;
}

/** Extract speed (t/s) from description if present. */
export function extractSpeed(desc: string): string | null {
  const m = desc.match(/(\d+)\s*t\/s/);
  return m ? `${m[1]} t/s` : null;
}

/** Format file size in bytes to human-readable (e.g. 5368709120 → "5.0 GB"). */
export function formatFileSize(bytes: number | undefined): string {
  if (!bytes) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(0)} MB`;
}

export interface CrashRecord {
  timestamp: number;
  exitCode: number | null;
  signal: string;
  uptimeMs: number;
  autoRestarted: boolean;
  presetId: string | null;
}
