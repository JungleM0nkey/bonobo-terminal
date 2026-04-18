import { apiFetch } from "./api.js";

export interface HFModelSummary {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  tags: string[];
  pipelineTag: string;
  updatedAt: string;
  gated: boolean;
}

export interface HFModelDetail extends HFModelSummary {
  description: string | null;
  files: Array<{ filename: string; size: number }>;
}

export async function searchModels(params: {
  search?: string;
  filter?: string;
  sort?: string;
  direction?: string;
  limit?: number;
}): Promise<HFModelSummary[]> {
  const searchParams = new URLSearchParams();
  if (params.search) searchParams.set("search", params.search);
  if (params.filter) searchParams.set("filter", params.filter);
  if (params.sort) searchParams.set("sort", params.sort);
  if (params.direction) searchParams.set("direction", params.direction);
  if (params.limit) searchParams.set("limit", String(params.limit));

  const res = await apiFetch(`/api/huggingface/search?${searchParams}`);
  if (!res.ok) throw new Error(`Search failed: ${res.status}`);
  return res.json();
}

export async function getModelDetails(modelId: string): Promise<HFModelDetail> {
  const res = await apiFetch(`/api/huggingface/models/${encodeURIComponent(modelId)}`);
  if (!res.ok) throw new Error(`Failed to get model: ${res.status}`);
  return res.json();
}

export interface HFPreset {
  id: string;
  label: string;
  description: string;
  modelPath: string;
  contextSize: number;
  flashAttention: boolean;
  jinja: boolean;
  noContextShift: boolean;
  gpuLayers?: number;
  batchSize?: number;
  ubatchSize?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  threads?: number;
  nativeToolCalling?: boolean;
  thinkingBudget?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  reasoningFormat?: string;
}

export async function getHFGresets(): Promise<HFPreset[]> {
  const res = await apiFetch("/api/hf-presets");
  if (!res.ok) throw new Error(`Failed to get HF presets: ${res.status}`);
  return res.json();
}

export async function saveHFPreset(preset: Omit<HFPreset, "id"> & { id?: string }): Promise<HFPreset> {
  const res = await apiFetch("/api/hf-presets", {
    method: "POST",
    body: JSON.stringify(preset),
  });
  if (!res.ok) throw new Error(`Failed to save HF preset: ${res.status}`);
  return res.json();
}

export async function deleteHFPreset(id: string): Promise<void> {
  const res = await apiFetch(`/api/hf-presets/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Failed to delete HF preset: ${res.status}`);
}
