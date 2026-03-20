/**
 * Model presets — predefined llama-server configurations for local GGUF models.
 *
 * Each preset captures the quantisation variant, context size, cache types,
 * speculative-decoding settings, and other flags proven in the apehost-tamarin-ui
 * project. The bonobo-terminal backend uses these to offer one-click model
 * swapping without requiring users to remember CLI flags.
 */

export interface ModelPreset {
  id: string;
  label: string;
  description: string;
  modelPath: string;
  contextSize: number;
  flashAttention: boolean;
  jinja: boolean;
  reasoningFormat?: string;
  noContextShift: boolean;
  cacheTypeK?: string;
  cacheTypeV?: string;
  parallelSlots?: number;
  specType?: string;
  draftMax?: number;
  threads?: number;
  /** Cap reasoning/thinking tokens per turn. -1 = unlimited. */
  thinkingBudget?: number;
  /** Number of layers to offload to GPU. 999 = all. Lower values use CPU RAM for remaining layers. */
  gpuLayers?: number;
  /** Use native tool calling via OpenAI tools API instead of XML injection in system prompt.
   *  Requires --jinja and a model with tool-use chat template support. */
  nativeToolCalling?: boolean;
  /** Soft context budget for compaction. Compaction triggers at 60% of this.
   *  Default: contextSize / 2. Omit for remote presets to disable compaction. */
  softContextBudget?: number;

  // --- Sampling parameter defaults (Unsloth-recommended for Qwen3.5) ---
  temperature?: number;
  topK?: number;
  topP?: number;
  minP?: number;
  presencePenalty?: number;
  repeatPenalty?: number;

  // --- Remote provider fields (for Synthetic, OpenRouter, etc.) ---
  /** When true, requests go to an external OpenAI-compatible API instead of local llama-server. */
  remote?: boolean;
  /** Base URL for the remote API (e.g. "https://api.synthetic.new/v1"). */
  baseUrl?: string;
  /** Name of the env var holding the API key (e.g. "SYNTHETIC_API_KEY"). */
  apiKeyEnv?: string;
  /** Model ID to send in the API request body (e.g. "hf:Qwen/Qwen3.5-397B-A17B").
   *  For remote presets this is the provider's model identifier; for local presets it is unused. */
  remoteModelId?: string;
}

const HOME = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? "/home";

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: "qwen3.5-9b-q4km",
    label: "Qwen3.5-9B Q4_K_M",
    description: "Fastest — 120 t/s, thinking tokens",
    modelPath: `${HOME}/models/Qwen3.5-9B-Q4_K_M.gguf`,
    contextSize: 40960,
    flashAttention: true,
    jinja: true,
    reasoningFormat: "deepseek",
    noContextShift: false,
    cacheTypeK: "q8_0",
    cacheTypeV: "q8_0",
    parallelSlots: 1,
    threads: 8,
    specType: "ngram-mod",
    draftMax: 24,
    thinkingBudget: 8192,
    gpuLayers: 40,
    nativeToolCalling: true,
    softContextBudget: 20480,
    temperature: 0.7,
    topK: 20,
    topP: 0.8,
    minP: 0.0,
    presencePenalty: 1.5,
    repeatPenalty: 1.0,
  },
  {
    id: "qwen3.5-9b-q6k",
    label: "Qwen3.5-9B Q6_K",
    description: "Balanced quality/speed — 99 t/s",
    modelPath: `${HOME}/models/Qwen3.5-9B-Q6_K.gguf`,
    contextSize: 32768,
    flashAttention: true,
    jinja: true,
    reasoningFormat: "deepseek",
    noContextShift: false,
    cacheTypeK: "q8_0",
    cacheTypeV: "q8_0",
    parallelSlots: 1,
    threads: 8,
    specType: "ngram-mod",
    draftMax: 24,
    thinkingBudget: 8192,
    gpuLayers: 40,
    nativeToolCalling: true,
    softContextBudget: 16384,
    temperature: 0.7,
    topK: 20,
    topP: 0.8,
    minP: 0.0,
    presencePenalty: 1.5,
    repeatPenalty: 1.0,
  },
  {
    id: "qwen3.5-9b-q8",
    label: "Qwen3.5-9B Q8_0",
    description: "Best quality — 83 t/s, thinking tokens",
    modelPath: `${HOME}/models/Qwen3.5-9B-Q8_0.gguf`,
    contextSize: 65536,
    flashAttention: true,
    jinja: true,
    reasoningFormat: "deepseek",
    noContextShift: false,
    cacheTypeK: "q8_0",
    cacheTypeV: "q8_0",
    parallelSlots: 1,
    threads: 8,
    specType: "ngram-mod",
    draftMax: 24,
    thinkingBudget: 8192,
    // 33 of 40 layers on GPU, 7 on CPU RAM (~1.5 GB freed for KV cache headroom).
    // Prevents CUDA OOM when KV cache fills at 65K context on a 16 GB GPU.
    gpuLayers: 33,
    nativeToolCalling: true,
    softContextBudget: 32768,
    temperature: 0.7,
    topK: 20,
    topP: 0.8,
    minP: 0.0,
    presencePenalty: 1.5,
    repeatPenalty: 1.0,
  },
  {
    id: "qwen3.5-9b-uncensored-q8",
    label: "Qwen3.5-9B Uncensored Q8_0",
    description: "Uncensored variant — 0/465 refusals, same quality",
    modelPath: `${HOME}/models/Qwen3.5-9B-Uncensored-Q8_0.gguf`,
    contextSize: 65536,
    flashAttention: true,
    jinja: true,
    reasoningFormat: "deepseek",
    noContextShift: false,
    cacheTypeK: "q8_0",
    cacheTypeV: "q8_0",
    parallelSlots: 1,
    threads: 8,
    specType: "ngram-mod",
    draftMax: 24,
    thinkingBudget: 8192,
    gpuLayers: 33,
    nativeToolCalling: true,
    softContextBudget: 32768,
    temperature: 0.7,
    topK: 20,
    topP: 0.8,
    minP: 0.0,
    presencePenalty: 1.5,
    repeatPenalty: 1.0,
  },
  {
    id: "omnicoder-9b-q8",
    label: "OmniCoder-9B Q8_0",
    description: "Coding agent — 425k agentic trajectories, thinking, tool use",
    modelPath: `${HOME}/models/omnicoder-9b-q8_0.gguf`,
    contextSize: 65536,
    flashAttention: true,
    jinja: true,
    reasoningFormat: "deepseek",
    noContextShift: false,
    cacheTypeK: "q8_0",
    cacheTypeV: "q8_0",
    parallelSlots: 1,
    threads: 8,
    specType: "ngram-mod",
    draftMax: 24,
    thinkingBudget: 8192,
    gpuLayers: 33,
    nativeToolCalling: true,
    softContextBudget: 32768,
    temperature: 0.6,
    topK: 20,
    topP: 0.95,
    minP: 0.0,
    presencePenalty: 0.0,
    repeatPenalty: 1.0,
  },
];

// ---------------------------------------------------------------------------
// Remote presets — Synthetic API (https://api.synthetic.new)
// These bypass llamaManager entirely; requests go direct to the remote API.
// ---------------------------------------------------------------------------
const SYNTHETIC_BASE_URL = "https://api.synthetic.new/v1";
const SYNTHETIC_KEY_ENV = "SYNTHETIC_API_KEY";

const SYNTHETIC_PRESETS: ModelPreset[] = [
  {
    id: "synthetic-qwen3.5-397b",
    label: "Qwen3.5-397B MoE (Synthetic)",
    description: "Remote — same Qwen3.5 family, 397B MoE, 256k context",
    modelPath: "",
    contextSize: 262144,
    flashAttention: false,
    jinja: false,
    noContextShift: false,
    nativeToolCalling: true,
    remote: true,
    baseUrl: SYNTHETIC_BASE_URL,
    apiKeyEnv: SYNTHETIC_KEY_ENV,
    remoteModelId: "hf:Qwen/Qwen3.5-397B-A17B",
  },
  {
    id: "synthetic-qwen3-coder-480b",
    label: "Qwen3-Coder 480B (Synthetic)",
    description: "Remote — massive coding specialist, 256k context",
    modelPath: "",
    contextSize: 262144,
    flashAttention: false,
    jinja: false,
    noContextShift: false,
    nativeToolCalling: true,
    remote: true,
    baseUrl: SYNTHETIC_BASE_URL,
    apiKeyEnv: SYNTHETIC_KEY_ENV,
    remoteModelId: "hf:Qwen/Qwen3-Coder-480B-A35B-Instruct",
  },
  {
    id: "synthetic-deepseek-v3.2",
    label: "DeepSeek-V3.2 (Synthetic)",
    description: "Remote — top-tier reasoning, 159k context",
    modelPath: "",
    contextSize: 163840,
    flashAttention: false,
    jinja: false,
    noContextShift: false,
    nativeToolCalling: true,
    remote: true,
    baseUrl: SYNTHETIC_BASE_URL,
    apiKeyEnv: SYNTHETIC_KEY_ENV,
    remoteModelId: "hf:deepseek-ai/DeepSeek-V3.2",
  },
  {
    id: "synthetic-kimi-k2.5",
    label: "Kimi-K2.5 (Synthetic)",
    description: "Remote — strong general purpose, 256k context",
    modelPath: "",
    contextSize: 262144,
    flashAttention: false,
    jinja: false,
    noContextShift: false,
    nativeToolCalling: true,
    remote: true,
    baseUrl: SYNTHETIC_BASE_URL,
    apiKeyEnv: SYNTHETIC_KEY_ENV,
    remoteModelId: "hf:moonshotai/Kimi-K2.5",
  },
  {
    id: "synthetic-glm-4.7-flash",
    label: "GLM-4.7 Flash (Synthetic)",
    description: "Remote — ultra-cheap ($0.06/M input), 192k context",
    modelPath: "",
    contextSize: 196608,
    flashAttention: false,
    jinja: false,
    noContextShift: false,
    nativeToolCalling: true,
    remote: true,
    baseUrl: SYNTHETIC_BASE_URL,
    apiKeyEnv: SYNTHETIC_KEY_ENV,
    remoteModelId: "hf:zai-org/GLM-4.7-Flash",
  },
];

export const DEFAULT_PRESET_ID = "qwen3.5-9b-q8";

/** All presets (local + remote). */
export const ALL_PRESETS: ModelPreset[] = [...MODEL_PRESETS, ...SYNTHETIC_PRESETS];

export function findPreset(id: string): ModelPreset | undefined {
  return ALL_PRESETS.find((p) => p.id === id);
}

/** Resolve the API key for a remote preset from the environment. */
export function resolveApiKey(preset: ModelPreset): string | undefined {
  if (!preset.apiKeyEnv) return undefined;
  return process.env[preset.apiKeyEnv];
}

/**
 * Convert a preset to llama-server CLI args, excluding the binary path,
 * the model path (`-m`), and the port (`--port`).
 *
 * The caller is responsible for prepending `-m <model>` and `--port <port>`.
 */
export function presetToArgs(preset: ModelPreset): string[] {
  const args: string[] = [
    "-c", String(preset.contextSize),
  ];
  if (preset.flashAttention) args.push("-fa", "on");
  if (preset.jinja) args.push("--jinja");
  if (preset.reasoningFormat) args.push("--reasoning-format", preset.reasoningFormat);
  if (preset.noContextShift) args.push("--no-context-shift");
  if (preset.cacheTypeK) args.push("--cache-type-k", preset.cacheTypeK);
  if (preset.cacheTypeV) args.push("--cache-type-v", preset.cacheTypeV);
  if (preset.parallelSlots != null) args.push("-np", String(preset.parallelSlots));
  // KNOWN BUG: ik_llama.cpp crashes (SIGABRT) when --spec-type ngram-mod is used
  // together with native tool calling (--jinja + tools API). Skip spec decoding
  // when native tool calling is enabled to avoid exit code 134 crashes.
  if (preset.specType && !preset.nativeToolCalling) {
    args.push("--spec-type", preset.specType);
    if (preset.draftMax != null) args.push("--draft", String(preset.draftMax));
  }
  if (preset.threads != null) args.push("-t", String(preset.threads));
  if (preset.thinkingBudget != null) args.push("--reasoning-budget", String(preset.thinkingBudget));
  args.push("-ngl", String(preset.gpuLayers ?? 999));
  // KNOWN BUG: CUDA fusion causes illegal memory access on Blackwell GPUs
  // (RTX 5060 Ti, 5070 Ti, 5090 — sm_120). Disable fusion for stability.
  // See: ik_llama.cpp issues #895, #1334
  args.push("-cuda", "fusion=0");
  return args;
}

/**
 * Generate an INI preset file for llama-server router mode.
 *
 * Each ModelPreset becomes an INI section with [preset.id].
 * Shared flags go in [*]. The first preset marked as default is loaded on startup.
 */
export function generateRouterPresetIni(
  presets: ModelPreset[],
  defaultId: string,
): string {
  const lines = ["version = 1", ""];

  // Find shared values across all presets to put in [*]
  // For simplicity, emit per-model sections with full config
  for (const preset of presets) {
    lines.push(`[${preset.id}]`);
    lines.push(`model = ${preset.modelPath}`);
    lines.push(`ctx-size = ${preset.contextSize}`);
    if (preset.flashAttention) lines.push("flash-attn = 1");
    if (preset.jinja) lines.push("jinja = 1");
    if (preset.reasoningFormat) lines.push(`reasoning-format = ${preset.reasoningFormat}`);
    if (preset.noContextShift) lines.push("no-context-shift = 1");
    if (preset.cacheTypeK) lines.push(`cache-type-k = ${preset.cacheTypeK}`);
    if (preset.cacheTypeV) lines.push(`cache-type-v = ${preset.cacheTypeV}`);
    if (preset.parallelSlots != null) lines.push(`parallel = ${preset.parallelSlots}`);
    if (preset.specType && !preset.nativeToolCalling) {
      lines.push(`spec-type = ${preset.specType}`);
      if (preset.draftMax != null) lines.push(`draft = ${preset.draftMax}`);
    }
    if (preset.threads != null) lines.push(`threads = ${preset.threads}`);
    if (preset.thinkingBudget != null) lines.push(`reasoning-budget = ${preset.thinkingBudget}`);
    lines.push(`n-gpu-layers = ${preset.gpuLayers ?? 999}`);
    if (preset.id === defaultId) lines.push("load-on-startup = 1");
    lines.push("");
  }

  return lines.join("\n");
}

/** CLI args for launching llama-server in router mode (no -m flag). */
export function routerModeArgs(opts: {
  modelsMax?: number;
  presetIniPath: string;
}): string[] {
  return [
    "--models-preset", opts.presetIniPath,
    "--models-max", String(opts.modelsMax ?? 2),
  ];
}
