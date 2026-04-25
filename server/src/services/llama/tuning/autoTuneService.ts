/**
 * Auto-tune service — LLM-powered inference parameter optimization.
 *
 * Collects hardware info, speed test history, and current preset config,
 * then asks a remote LLM to suggest optimal ik_llama.cpp parameters.
 */

import { isNativeToolCalling, type ModelPreset } from "../../../config/modelPresets.js";
import { collectLocal } from "../../metrics/resourceCollector.js";
import { getSpeedTests } from "../../stores/speedTestDb.js";
import { createLogger } from "../../../utils/logger.js";
import { getProxyForUrl } from "../../../config/proxyConfig.js";

const log = createLogger("auto-tune");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const TUNABLE_PARAMS = [
  "gpuLayers", "contextSize", "batchSize", "ubatchSize",
  "cacheTypeK", "cacheTypeV", "cacheRam", "threads",
  "flashAttention", "specType", "specNgramSizeN", "draftMax", "draftMin",
  "parallelSlots", "autoFit",
] as const;

export type TunableParam = (typeof TUNABLE_PARAMS)[number];

export interface AutoTuneRequest {
  /** The local preset ID to tune. */
  presetId: string;
  /** The resolved local preset (base + overrides). */
  resolvedPreset: ModelPreset;
  /** The base local preset (before overrides). */
  localPreset: ModelPreset;
  /** The remote preset used as the "tuning brain". */
  remotePreset: ModelPreset;
  /** API key for the remote preset. */
  apiKey: string;
}

export interface AutoTuneResult {
  suggestions: Record<string, unknown>;
  reasoning: Record<string, string>;
  summary: string;
  raw: string;
  currentConfig: Record<string, unknown>;
  remoteModel: string;
}

export class AutoTuneError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly raw?: string,
  ) {
    super(message);
    this.name = "AutoTuneError";
  }
}

// ---------------------------------------------------------------------------
// Parameter validation / clamping
// ---------------------------------------------------------------------------

/** Valid ranges for auto-tune suggestions. Prevents LLM from suggesting nonsensical values. */
const PARAM_RANGES: Record<string, { min?: number; max?: number; allowed?: unknown[] }> = {
  gpuLayers: { min: 0, max: 999 },
  contextSize: { min: 1024, max: 131072 },
  batchSize: { min: 128, max: 8192 },
  ubatchSize: { min: 128, max: 8192 },
  cacheRam: { min: -1, max: 65536 },
  threads: { min: 1, max: 128 },
  draftMax: { min: 1, max: 64 },
  draftMin: { min: 0, max: 32 },
  cacheTypeK: { allowed: ["f16", "q8_0", "q8_kv", "q5_1", "q5_0", "q4_1", "q4_0", "iq4_nl"] },
  cacheTypeV: { allowed: ["f16", "q8_0", "q8_kv", "q5_1", "q5_0", "q4_1", "q4_0", "iq4_nl"] },
  flashAttention: { allowed: [true, false] },
  specType: { allowed: [null, "ngram-mod"] },
  specNgramSizeN: { min: 4, max: 64 },
  parallelSlots: { min: 1, max: 32 },
  autoFit: { allowed: [true, false] },
};

/** Clamp a suggested param value to valid range. Returns undefined if invalid enum value. */
function clampParam(key: string, value: unknown): unknown | undefined {
  const range = PARAM_RANGES[key];
  if (!range) return value;
  if (range.allowed) return range.allowed.includes(value) ? value : undefined;
  if (typeof value !== "number") return value;
  let v = value;
  if (range.min !== undefined) v = Math.max(range.min, v);
  if (range.max !== undefined) v = Math.min(range.max, v);
  return v;
}

// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------

/** Build a structured prompt for the auto-tune LLM call. */
export function buildAutoTunePrompt(ctx: {
  modelLabel: string;
  modelId: string;
  gpu?: { name: string; vramUsedMB: number; vramTotalMB: number; utilPercent: number; tempC: number };
  cpu?: { cores: number; loadAvg1: number };
  memory?: { usedBytes: number; totalBytes: number };
  currentConfig: Record<string, unknown>;
  speedHistory: unknown[];
  tunableParams: string[];
  /** Effective tool calling mode after FORCE_XML_TOOLS override. */
  effectiveToolCalling: "native" | "xml";
  /** Whether FORCE_XML_TOOLS env var is active (overrides nativeToolCalling on local presets). */
  forceXmlToolsActive: boolean;
}): string {
  const vramFreeGB = ctx.gpu
    ? ((ctx.gpu.vramTotalMB - ctx.gpu.vramUsedMB) / 1024).toFixed(1)
    : "unknown";
  const vramTotalGB = ctx.gpu ? (ctx.gpu.vramTotalMB / 1024).toFixed(0) : "unknown";
  const ramTotalGB = ctx.memory ? (ctx.memory.totalBytes / 1024 / 1024 / 1024).toFixed(0) : "unknown";

  return `Optimize inference parameters for ik_llama.cpp (ikawrakow's high-performance llama.cpp fork) running as a local llama-server.

## System Hardware
- GPU: ${ctx.gpu?.name ?? "unknown"} (${vramTotalGB} GB VRAM total, ${vramFreeGB} GB free right now)
- GPU temp: ${ctx.gpu?.tempC ?? "?"}C, utilization: ${ctx.gpu?.utilPercent ?? "?"}%
- CPU: ${ctx.cpu?.cores ?? "?"} cores, load avg ${ctx.cpu?.loadAvg1?.toFixed(1) ?? "?"}
- RAM: ${ramTotalGB} GB total

## Model Being Tuned
- Name: ${ctx.modelLabel}
- Preset ID: ${ctx.modelId}
- Effective tool calling mode: ${ctx.effectiveToolCalling}${ctx.forceXmlToolsActive ? " (FORCE_XML_TOOLS=1 overrides preset to XML mode — spec-decoding IS available)" : ""}

## Current ik_llama.cpp Configuration
${JSON.stringify(ctx.currentConfig, null, 2)}

## Speed Test History (newest first, generation t/s excludes prefill)
${ctx.speedHistory.length > 0 ? JSON.stringify(ctx.speedHistory, null, 2) : "No tests yet — suggest a conservative starting config."}

## Tunable Parameters (ik_llama.cpp specific)
${ctx.tunableParams.join(", ")}

### Parameter Reference (ik_llama.cpp)
- **gpuLayers**: Number of transformer layers offloaded to GPU via -ngl flag. 999 = all layers. More layers on GPU = faster generation but more VRAM. When VRAM is tight, offloading some layers to CPU trades ~10-15% speed for significant VRAM savings.
- **contextSize**: Context window in tokens (-c flag). Range 4096-131072. Each slot's KV cache scales with this. Doubling context roughly doubles KV cache VRAM. ik_llama.cpp supports very large contexts with flash attention.
- **batchSize**: Prompt processing batch size (-b flag). Range 512-4096. Larger = faster prefill but more VRAM during prompt ingestion. 2048 is a good default.
- **ubatchSize**: Physical micro-batch (-ub flag). Must be <= batchSize. Smaller values reduce peak GPU memory during prefill at the cost of prefill speed.
- **cacheTypeK/cacheTypeV**: KV cache quantization for keys and values. Options: f16, q8_0, q8_kv, q5_1, q5_0, q4_1, q4_0, iq4_nl. Lower quantization = less VRAM per context token, with minor quality trade-off. q8_0 is a good balance. iq4_nl is most aggressive.
- **cacheRam**: Host-memory prompt cache size in MiB (--cache-ram flag). Stores pre-computed KV states in system RAM for instant prefix reuse across requests. -1 = unlimited, 0 = disabled. Useful for repeated prompts (e.g., same system prompt).
- **threads**: CPU threads for generation (-t flag). Auto-detected if unset. For generation (which is memory-bound), physical core count is usually optimal. Hyper-threading rarely helps.
- **flashAttention**: Enables flash attention (-fa flag). Reduces VRAM usage and speeds up long-context inference. Generally stable in ik_llama.cpp. Should be enabled unless debugging compatibility issues.
- **specType**: Speculative decoding type (--spec-type flag). "ngram-mod" is ik_llama.cpp's improved ngram prediction. Predicts likely next tokens from n-gram patterns, accepts matches in parallel. Can improve generation speed 1.5-2x for structured/code output. IMPORTANT: incompatible with native tool calling (grammar-constrained JSON). Set to null if nativeToolCalling is true.
- **draftMax**: Max draft tokens per speculation step (--draft-max flag). Range 1-64. Higher = more aggressive speculation. 16-24 is typical. Diminishing returns past 32.
- **draftMin**: Min draft tokens per step (--draft-min flag). Range 0-32. Set > 0 to avoid wasting time on very short speculation runs.
- **specNgramSizeN**: Ngram window size for speculative decoding (--spec-ngram-size-n flag). Default 12, Unsloth recommends 24 for better acceptance rates. Larger windows find longer matching patterns.
- **parallelSlots**: Number of concurrent request slots (-np flag). Range 1-32. Each slot reserves KV cache memory. More slots = more concurrent requests but more VRAM per slot. 1 is typical for single-user local setups.
- **autoFit**: Enable automatic per-tensor VRAM placement (--fit flag). Probes free GPU memory and places tensors optimally. Overrides gpuLayers when enabled. Use when manual layer counting is too tedious.

### Key ik_llama.cpp Constraints
1. Speculative decoding (specType) CANNOT be used with native tool calling due to grammar engine conflicts — one or the other. However, when FORCE_XML_TOOLS=1 is active, tool calling uses XML injection instead of grammar, so spec-decoding IS compatible. Current effective mode: ${ctx.effectiveToolCalling}${ctx.forceXmlToolsActive ? " (spec-decoding available)" : " (spec-decoding blocked if nativeToolCalling=true)"}
2. VRAM budget: model weights + KV cache (scales with contextSize * layers on GPU * cacheType size) + compute buffers (batchSize). Leave ~1GB free for OS/CUDA overhead
3. For MoE models, consider cpuMoe=true instead of reducing gpuLayers — it keeps attention on GPU while only expert FFN goes to CPU, much faster than crude layer splitting
4. KV cache memory formula (approximate): contextSize * 2 * numLayers * headDim * numKVHeads * bytesPerElement. q8_0 halves VRAM vs f16, q4_0 quarters it

## Instructions
Analyze the hardware capabilities, VRAM budget, current config, and speed test trends. Suggest changes to maximize generation throughput (t/s) while:
1. Staying within VRAM limits with ~1GB safety margin
2. Not sacrificing quality unnecessarily (prefer q8_0 over q4_0 when VRAM allows)
3. Considering the interaction between specType and nativeToolCalling

Respond with ONLY this JSON structure:
{
  "params": { <parameter_name>: <suggested_value>, ... },
  "reasoning": { <parameter_name>: "<brief explanation why this value>", ... },
  "summary": "<1-2 sentence summary of the key optimization strategy>"
}

Only include parameters you want to CHANGE from current values. Omit parameters that are already optimal.`;
}

// ---------------------------------------------------------------------------
// System prompt for the remote LLM
// ---------------------------------------------------------------------------

const AUTO_TUNE_SYSTEM_PROMPT = `You are an expert at optimizing ik_llama.cpp (a high-performance fork of llama.cpp by ikawrakow) inference server parameters.

ik_llama.cpp key differences from upstream llama.cpp:
- Supports --fit flag for automatic per-tensor GPU placement based on available VRAM (alternative to manual gpuLayers)
- Supports --cpu-moe for keeping MoE expert FFN weights in CPU while routing/attention stays on GPU
- Has ngram-mod speculative decoding (--spec-type ngram-mod) which is faster than upstream's ngram
- Supports --spec-ngram-size-n for ngram window size (default 12, Unsloth recommends 24)
- Has --cache-ram for host-memory prompt cache (stores pre-computed KV states in RAM)
- KV cache quantization options: f16, q8_0, q8_kv, q5_1, q5_0, q4_1, q4_0, iq4_nl
- Flash attention is generally stable and recommended for long contexts
- Speculative decoding (ngram-mod) is incompatible with native tool calling (--jinja + tools API) due to grammar engine conflicts
- CUDA fusion can cause issues on Blackwell GPUs (sm_120) — disabled via -cuda fusion=0

CRITICAL: Do NOT use <think> tags or reasoning blocks. Respond ONLY with the JSON object, no preamble, no explanation, no markdown fences.`;

// ---------------------------------------------------------------------------
// Core auto-tune logic
// ---------------------------------------------------------------------------

/**
 * Run the auto-tune pipeline: collect context, call remote LLM, parse and validate.
 *
 * Throws `AutoTuneError` with an appropriate HTTP status code on failure.
 */
export async function runAutoTune(req: AutoTuneRequest): Promise<AutoTuneResult> {
  const { presetId, resolvedPreset, localPreset, remotePreset, apiKey } = req;

  // Gather context in parallel
  const [systemInfo, history] = await Promise.all([
    collectLocal(),
    Promise.resolve(getSpeedTests(presetId)),
  ]);

  // Build current config snapshot
  const currentConfig: Record<string, unknown> = {};
  for (const key of TUNABLE_PARAMS) {
    const val = (resolvedPreset as unknown as Record<string, unknown>)[key];
    if (val !== undefined) currentConfig[key] = val;
  }

  // Build speed history summary (last 10)
  const recentTests = history.slice(0, 10).map((t) => ({
    date: t.createdAt,
    tokensPerSecond: t.tokensPerSecond,
    ttftMs: t.ttftMs,
    config: t.configSnapshot,
  }));

  const effectiveNative = isNativeToolCalling(resolvedPreset);
  const forceXml = process.env.FORCE_XML_TOOLS === "1";

  const prompt = buildAutoTunePrompt({
    modelLabel: localPreset.label,
    modelId: localPreset.id,
    gpu: systemInfo.gpu,
    cpu: systemInfo.cpu,
    memory: systemInfo.memory,
    currentConfig,
    speedHistory: recentTests,
    tunableParams: [...TUNABLE_PARAMS],
    effectiveToolCalling: effectiveNative ? "native" : "xml",
    forceXmlToolsActive: forceXml,
  });

  // Call remote model (non-streaming, 1 retry on transient errors)
  const fetchInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: remotePreset.remoteModelId ?? remotePreset.id,
      messages: [
        { role: "system", content: AUTO_TUNE_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      temperature: 0.3,
      max_tokens: 4096,
      // Disable extended thinking on providers that support it
      chat_template_kwargs: { enable_thinking: false },
    }),
  };
  const fetchUrl = `${remotePreset.baseUrl}/chat/completions`;

  const tuneProxy = getProxyForUrl(fetchUrl, "llm");
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    response = await fetch(fetchUrl, { ...fetchInit, signal: AbortSignal.timeout(60_000), ...(tuneProxy ? { proxy: tuneProxy } : {}) } as RequestInit);
    if (response.ok || (response.status < 500 && response.status !== 429)) break;
    if (attempt === 0) {
      log.warn(`Transient error ${response.status}, retrying in 2s`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  if (!response!.ok) {
    const text = await response!.text();
    throw new AutoTuneError(`Remote API error: ${text.slice(0, 200)}`, 502);
  }

  const data = await response!.json() as {
    choices?: { message?: { content?: string; reasoning_content?: string } }[];
  };
  const msg = data.choices?.[0]?.message;
  // Some providers put the actual output in content, others in reasoning_content
  const content: string = msg?.content || msg?.reasoning_content || "";

  // Strip thinking/reasoning tags (Qwen3, DeepSeek wrap reasoning in <think> blocks)
  const stripped = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  // Try direct JSON parse first, then markdown code blocks, then raw extraction
  let suggestions: Record<string, unknown>;
  try {
    suggestions = JSON.parse(stripped);
  } catch {
    const jsonMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)```/) ?? stripped.match(/(\{[\s\S]*\})/);
    if (!jsonMatch) {
      log.warn(`Could not extract JSON (${content.length} chars): ${content.slice(0, 200)}`);
      throw new AutoTuneError(
        "Could not parse suggestions from model response",
        502,
        content.slice(0, 500),
      );
    }
    try {
      suggestions = JSON.parse(jsonMatch[1].trim());
    } catch {
      log.warn(`JSON.parse failed: ${jsonMatch[1].slice(0, 200)}`);
      throw new AutoTuneError(
        "Invalid JSON in model response",
        502,
        content.slice(0, 500),
      );
    }
  }

  // Validate: only allow tunable params, clamp to valid ranges
  const validated: Record<string, unknown> = {};
  const reasoning: Record<string, string> = {};
  const params = (suggestions.params ?? {}) as Record<string, unknown>;
  const reasons = (suggestions.reasoning ?? {}) as Record<string, string>;
  for (const key of TUNABLE_PARAMS) {
    if (params[key] !== undefined) {
      const clamped = clampParam(key, params[key]);
      if (clamped !== undefined) validated[key] = clamped;
    }
    if (reasons[key]) {
      reasoning[key] = reasons[key];
    }
  }

  return {
    suggestions: validated,
    reasoning,
    summary: (suggestions.summary as string) ?? "",
    raw: content.slice(0, 2000),
    currentConfig,
    remoteModel: remotePreset.label,
  };
}
