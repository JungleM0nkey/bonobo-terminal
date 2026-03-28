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
  /** N-gram window size for ngram-mod speculative decoding (default: ik_llama.cpp default 12).
   *  Unsloth recommends 24 for better draft matches on structured/code output. */
  specNgramSizeN?: number;
  draftMax?: number;
  draftMin?: number;
  threads?: number;
  /** Cap reasoning/thinking tokens per turn. -1 = unlimited. */
  thinkingBudget?: number;
  /** Host-memory prompt cache size in MiB. Stores pre-computed KV states in RAM
   *  for instant prefix reuse across requests. Default: ik_llama.cpp default (8192).
   *  Set to 0 to disable, -1 for unlimited. */
  cacheRam?: number;
  /** Keep all MoE expert weights in CPU memory while routing/attention stays on GPU.
   *  Much faster than crude layer splitting for MoE models — only expert FFN math
   *  goes to CPU while attention stays on GPU. Maps to --cpu-moe flag.
   *  Mutually exclusive with `autoFit`. */
  cpuMoe?: boolean;
  /** Automatically determine optimal tensor placement based on available VRAM.
   *  Probes free GPU memory and places tensors per-tensor. Maps to --fit flag.
   *  Overrides gpuLayers (sets ngl=999 internally). Mutually exclusive with cpuMoe.
   *  Use fitMargin to set safety margin in MiB (default: 1024). */
  autoFit?: boolean;
  /** Safety margin in MiB for --fit auto-offloading (default: 1024 = 1GB). */
  fitMargin?: number;
  /** Number of layers to offload to GPU. 999 = all. Lower values use CPU RAM for remaining layers.
   *  Ignored when autoFit is true (--fit sets ngl=999 internally). */
  gpuLayers?: number;
  /** Prompt processing batch size (-b flag). Default: llama-server default (2048).
   *  Reducing this shrinks the compute buffer allocation on GPU, trading prefill speed for VRAM. */
  batchSize?: number;
  /** Micro-batch size for prompt processing (-ub flag). Default: llama-server default (512).
   *  Must be <= batchSize. Smaller values reduce peak GPU memory during prefill. */
  ubatchSize?: number;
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

  /** When true, the model supports image/vision input (multipart content with image_url).
   *  Local models need --mmproj loaded; remote models vary by provider. */
  vision?: boolean;
  /** Path to the multimodal projection GGUF file (e.g. mmproj-F16.gguf).
   *  Required for local vision models; maps to --mmproj CLI arg. */
  mmproj?: string;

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
const MMPROJ_9B = `${HOME}/models/mmproj-Qwen3.5-9B-F16.gguf`;

// ---------------------------------------------------------------------------
// Base preset objects — inheritance pattern for DRY preset definitions
// ---------------------------------------------------------------------------
//
// Each preset spreads a base object and overrides only the fields that differ.
// The resolved values of every preset are identical to the pre-refactor version;
// this is a pure structural refactor with zero behavior change.
//
//   BASE_LOCAL          — shared by all local presets (llama-server flags, threads, etc.)
//   QWEN35_SAMPLING     — Unsloth-recommended sampling defaults for Qwen3.5 family
//   Q8_65K_OVERRIDES    — VRAM-optimized overrides for Q8_0 + 65K context on 16 GB GPU
//
// GRAMMAR CRASH (FIXED in ik_llama.cpp build 4364, commit cdf9142a):
// "Unexpected empty grammar stack after accepting piece: =int (16075)"
// Previously crashed with Qwen3.5 + --reasoning-format deepseek + native tool calling.
// Fix merged upstream — native tool calling now safe on all local Qwen3.5 presets.
//
// SPEC-DECODE + NATIVE TOOLS (STILL INCOMPATIBLE):
// ik_llama.cpp SIGABRT (exit 134) when --spec-type ngram-mod + --jinja + tools API.
// presetToArgs() automatically drops spec-decoding when nativeToolCalling=true.
// This means native tool calling trades ngram-mod speculation (~1.5-2x throughput)
// for grammar-constrained JSON (more reliable tool calls, no XML parsing overhead).
// ---------------------------------------------------------------------------

/** Shared defaults for all local llama-server presets. */
const BASE_LOCAL = {
  flashAttention: true,
  jinja: true,
  reasoningFormat: "deepseek",
  noContextShift: false,
  cacheTypeK: "q8_0",
  cacheTypeV: "q8_0",
  parallelSlots: 1,
  threads: 8,
  // Spec-decoding config — kept for reference and for when FORCE_XML_TOOLS=1 is set.
  // When nativeToolCalling=true (default), presetToArgs() skips these automatically.
  specType: "ngram-mod",
  specNgramSizeN: 24,
  draftMin: 48,
  draftMax: 64,
  thinkingBudget: 8192,
  cacheRam: 16384,
  gpuLayers: 40,
  nativeToolCalling: true,
} satisfies Partial<ModelPreset>;

/** Unsloth-recommended sampling defaults for Qwen3.5 family models. */
const QWEN35_SAMPLING = {
  temperature: 0.7,
  topK: 20,
  topP: 0.8,
  minP: 0.0,
  presencePenalty: 1.5,
  repeatPenalty: 1.0,
} satisfies Partial<ModelPreset>;

/**
 * VRAM-optimized overrides for Q8_0 models with 65K context on 16 GB GPU.
 * 28 of 40 layers on GPU, 12 on CPU RAM (~1.2 GB freed).
 * Reduced batch size shrinks compute buffer from ~2004 MiB to ~600-800 MiB.
 * Prefill throughput drops ~4x but generation speed (tokens/s) is unaffected.
 */
const Q8_65K_OVERRIDES = {
  contextSize: 65536,
  gpuLayers: 28,
  batchSize: 512,
  ubatchSize: 256,
  softContextBudget: 32768,
} satisfies Partial<ModelPreset>;

export const MODEL_PRESETS: ModelPreset[] = [
  {
    ...BASE_LOCAL,
    ...QWEN35_SAMPLING,
    id: "qwen3.5-9b-q4km",
    label: "Qwen3.5-9B Q4_K_M",
    description: "Fastest — 120 t/s, thinking tokens, vision",
    modelPath: `${HOME}/models/Qwen3.5-9B-Q4_K_M.gguf`,
    contextSize: 40960,
    softContextBudget: 20480,
    vision: true,
    mmproj: MMPROJ_9B,
  },
  {
    ...BASE_LOCAL,
    ...QWEN35_SAMPLING,
    id: "qwen3.5-9b-q6k",
    label: "Qwen3.5-9B Q6_K",
    description: "Balanced quality/speed — 99 t/s, vision",
    modelPath: `${HOME}/models/Qwen3.5-9B-Q6_K.gguf`,
    contextSize: 32768,
    softContextBudget: 16384,
    vision: true,
    mmproj: MMPROJ_9B,
  },
  {
    ...BASE_LOCAL,
    ...QWEN35_SAMPLING,
    ...Q8_65K_OVERRIDES,
    id: "qwen3.5-9b-q8",
    label: "Qwen3.5-9B Q8_0",
    description: "Best quality — 83 t/s, thinking tokens, vision",
    modelPath: `${HOME}/models/Qwen3.5-9B-Q8_0.gguf`,
    vision: true,
    mmproj: MMPROJ_9B,
  },
  {
    ...BASE_LOCAL,
    ...QWEN35_SAMPLING,
    ...Q8_65K_OVERRIDES,
    id: "qwen3.5-9b-uncensored-q8",
    label: "Qwen3.5-9B Uncensored Q8_0",
    description: "Uncensored variant — 0/465 refusals, same quality",
    modelPath: `${HOME}/models/Qwen3.5-9B-Uncensored-Q8_0.gguf`,
  },
  {
    ...BASE_LOCAL,
    ...QWEN35_SAMPLING,
    id: "qwen3.5-35b-a3b-q3ks",
    label: "Qwen3.5-35B-A3B MoE Q3_K_S",
    description: "MoE quality boost — 3B active params, ~47 t/s, better tool use",
    modelPath: `${HOME}/models/Qwen3.5-35B-A3B-Q3_K_S.gguf`,
    contextSize: 32768,
    // q4_0 KV cache — halves KV VRAM vs q8_0, fitting 15.3GB weights + 32K ctx in 16GB.
    // Requires GGML_IQK_FA_ALL_QUANTS=ON build flag (enabled since build 4364).
    cacheTypeK: "q4_0",
    cacheTypeV: "q4_0",
    // No speculative decoding for MoE model
    specType: undefined,
    specNgramSizeN: undefined,
    draftMin: undefined,
    draftMax: undefined,
    thinkingBudget: 4096,
    // All 64 layers on GPU — 15.3GB weights + q8_0 KV at 32K fits in 16GB.
    gpuLayers: 999,
    softContextBudget: 16384,
  },
  {
    ...BASE_LOCAL,
    ...QWEN35_SAMPLING,
    id: "qwen3.5-35b-a3b-q4km",
    label: "Qwen3.5-35B-A3B MoE Q4_K_M",
    description: "Higher quality MoE — 3B active, auto-fit GPU+CPU, ~30 t/s",
    modelPath: `${HOME}/models/Qwen3.5-35B-A3B-Q4_K_M.gguf`,
    contextSize: 32768,
    // q4_0 KV cache — halves KV VRAM. Requires GGML_IQK_FA_ALL_QUANTS=ON (build 4364+).
    cacheTypeK: "q4_0",
    cacheTypeV: "q4_0",
    // No speculative decoding for MoE model
    specType: undefined,
    specNgramSizeN: undefined,
    draftMin: undefined,
    draftMax: undefined,
    thinkingBudget: 4096,
    // 21GB model doesn't fit in 16GB VRAM — --fit auto-places tensors per-VRAM probe.
    // Smarter than --cpu-moe: places each tensor individually rather than blanket expert offload.
    autoFit: true,
    softContextBudget: 16384,
  },
  {
    ...BASE_LOCAL,
    ...Q8_65K_OVERRIDES,
    id: "omnicoder-9b-q8",
    label: "OmniCoder-9B Q8_0",
    description: "Coding agent — 425k agentic trajectories, thinking, tool use",
    modelPath: `${HOME}/models/omnicoder-9b-q8_0.gguf`,
    // Precise coding sampling defaults (different from Qwen3.5)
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

/** Shared defaults for all Synthetic API remote presets. */
const BASE_REMOTE = {
  modelPath: "",
  flashAttention: false,
  jinja: false,
  noContextShift: false,
  nativeToolCalling: true,
  remote: true,
  baseUrl: SYNTHETIC_BASE_URL,
  apiKeyEnv: SYNTHETIC_KEY_ENV,
} satisfies Partial<ModelPreset>;

const SYNTHETIC_PRESETS: ModelPreset[] = [
  {
    ...BASE_REMOTE,
    id: "synthetic-qwen3.5-397b",
    label: "Qwen3.5-397B MoE (Synthetic)",
    description: "Remote — same Qwen3.5 family, 397B MoE, 256k context, vision",
    contextSize: 262144,
    vision: true,
    remoteModelId: "hf:Qwen/Qwen3.5-397B-A17B",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-qwen3-coder-480b",
    label: "Qwen3-Coder 480B (Synthetic)",
    description: "Remote — massive coding specialist, 256k context",
    contextSize: 262144,
    remoteModelId: "hf:Qwen/Qwen3-Coder-480B-A35B-Instruct",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-deepseek-v3.2",
    label: "DeepSeek-V3.2 (Synthetic)",
    description: "Remote — top-tier reasoning, 159k context",
    contextSize: 163840,
    remoteModelId: "hf:deepseek-ai/DeepSeek-V3.2",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-kimi-k2.5",
    label: "Kimi-K2.5 (Synthetic)",
    description: "Remote — strong coding & reasoning, vision, 256k context",
    contextSize: 262144,
    vision: true,
    remoteModelId: "hf:moonshotai/Kimi-K2.5",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-glm-4.7-flash",
    label: "GLM-4.7 Flash (Synthetic)",
    description: "Remote — fast coding & reasoning, ultra-cheap, 192k context",
    contextSize: 196608,
    remoteModelId: "hf:zai-org/GLM-4.7-Flash",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-minimax-m2.5",
    label: "MiniMax-M2.5 (Synthetic)",
    description: "Remote — strong coding & productivity, 187k context",
    contextSize: 191488,
    remoteModelId: "hf:MiniMaxAI/MiniMax-M2.5",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-nemotron-3-super",
    label: "Nemotron-3 Super 120B (Synthetic)",
    description: "Remote — NVIDIA agentic reasoning MoE, 256k context",
    contextSize: 262144,
    remoteModelId: "hf:nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-NVFP4",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-deepseek-r1",
    label: "DeepSeek-R1 (Synthetic)",
    description: "Remote — strong chain-of-thought reasoning, 128k context",
    contextSize: 131072,
    remoteModelId: "hf:deepseek-ai/DeepSeek-R1-0528",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-gpt-oss-120b",
    label: "GPT-OSS 120B (Synthetic)",
    description: "Remote — OpenAI open-source, strong coding & reasoning, 128k context",
    contextSize: 131072,
    remoteModelId: "hf:openai/gpt-oss-120b",
  },
  {
    ...BASE_REMOTE,
    id: "synthetic-qwen3-235b-thinking",
    label: "Qwen3-235B Thinking (Synthetic)",
    description: "Remote — thinking/reasoning MoE, 256k context",
    contextSize: 262144,
    remoteModelId: "hf:Qwen/Qwen3-235B-A22B-Thinking-2507",
  },
];

export const DEFAULT_PRESET_ID = "qwen3.5-9b-q8";

/**
 * FORCE_XML_TOOLS=1: Forces nativeToolCalling=false on all local presets,
 * falling back to XML tool injection + ngram-mod speculative decoding.
 * Use this if native tool calling causes issues (grammar crashes, etc.).
 * This re-enables ngram-mod speculation (~1.5-2x throughput) at the cost of
 * XML parsing reliability.
 *
 * To enable: set FORCE_XML_TOOLS=1 in server/.env
 * To disable: unset or set to "0"
 */
const FORCE_XML_TOOLS = process.env.FORCE_XML_TOOLS === "1";

/** All presets (local + remote). */
export const ALL_PRESETS: ModelPreset[] = [...MODEL_PRESETS, ...SYNTHETIC_PRESETS];

export function findPreset(id: string): ModelPreset | undefined {
  return ALL_PRESETS.find((p) => p.id === id);
}

/**
 * Resolve effective nativeToolCalling for a preset.
 * FORCE_XML_TOOLS=1 overrides local presets to use XML tool injection (re-enables ngram-mod).
 * Remote presets are never affected by the override.
 */
export function isNativeToolCalling(preset: ModelPreset): boolean {
  if (preset.remote) return preset.nativeToolCalling ?? false;
  if (FORCE_XML_TOOLS && !preset.remote) return false;
  return preset.nativeToolCalling ?? false;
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
  // ik_llama.cpp crashes (SIGABRT) when --spec-type ngram-mod + --jinja + tools API.
  // Skip spec decoding when native tool calling is active. Set FORCE_XML_TOOLS=1
  // in .env to re-enable XML tools + ngram-mod if needed.
  if (preset.specType && !isNativeToolCalling(preset)) {
    args.push("--spec-type", preset.specType);
    if (preset.specNgramSizeN != null) args.push("--spec-ngram-size-n", String(preset.specNgramSizeN));
    if (preset.draftMin != null) args.push("--draft-min", String(preset.draftMin));
    if (preset.draftMax != null) args.push("--draft", String(preset.draftMax));
  }
  if (preset.cacheRam != null) args.push("--cache-ram", String(preset.cacheRam));
  // --fit and --cpu-moe are mutually exclusive in ik_llama.cpp.
  // --fit overrides -ngl (sets 999 internally) and does per-tensor VRAM probing.
  if (preset.autoFit) {
    args.push("--fit");
    if (preset.fitMargin != null) args.push("--fit-margin", String(preset.fitMargin));
  } else {
    if (preset.cpuMoe) args.push("--cpu-moe");
  }
  if (preset.threads != null) args.push("-t", String(preset.threads));
  if (preset.thinkingBudget != null) args.push("--reasoning-budget", String(preset.thinkingBudget));
  // -ngl is still emitted even with --fit (--fit overrides it internally to 999,
  // but the flag is harmless and keeps the args self-documenting).
  args.push("-ngl", String(preset.gpuLayers ?? 999));
  // Batch size flags — reduce compute buffer GPU allocation at the cost of slower prefill.
  // Critical for VRAM-constrained configs (e.g., Q8_0 + 65K context on 16GB GPU).
  if (preset.batchSize != null) args.push("-b", String(preset.batchSize));
  if (preset.ubatchSize != null) args.push("-ub", String(preset.ubatchSize));
  // Vision: load multimodal projection model for image input
  if (preset.mmproj) args.push("--mmproj", preset.mmproj);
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
    if (preset.specType && !isNativeToolCalling(preset)) {
      lines.push(`spec-type = ${preset.specType}`);
      if (preset.specNgramSizeN != null) lines.push(`spec-ngram-size-n = ${preset.specNgramSizeN}`);
      if (preset.draftMin != null) lines.push(`draft-min = ${preset.draftMin}`);
      if (preset.draftMax != null) lines.push(`draft = ${preset.draftMax}`);
    }
    if (preset.cacheRam != null) lines.push(`cache-ram = ${preset.cacheRam}`);
    if (preset.autoFit) {
      lines.push("fit = 1");
      if (preset.fitMargin != null) lines.push(`fit-margin = ${preset.fitMargin}`);
    } else if (preset.cpuMoe) {
      lines.push("cpu-moe = 1");
    }
    if (preset.threads != null) lines.push(`threads = ${preset.threads}`);
    if (preset.thinkingBudget != null) lines.push(`reasoning-budget = ${preset.thinkingBudget}`);
    lines.push(`n-gpu-layers = ${preset.gpuLayers ?? 999}`);
    if (preset.batchSize != null) lines.push(`batch-size = ${preset.batchSize}`);
    if (preset.ubatchSize != null) lines.push(`ubatch-size = ${preset.ubatchSize}`);
    if (preset.mmproj) lines.push(`mmproj = ${preset.mmproj}`);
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
