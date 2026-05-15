/**
 * Model presets — predefined llama-server configurations for local GGUF models.
 *
 * Preset DATA lives in `server/data/model-presets.json` (with $base inheritance).
 * This module loads the JSON, resolves inheritance and env templates, and exports
 * the same typed arrays + helper functions the rest of the codebase depends on.
 *
 * JSON $base inheritance: each preset may specify `"$base": ["local", "qwen35Sampling"]`.
 * Bases are merged left-to-right, then preset-specific fields overlay on top.
 * JSON `null` values explicitly unset inherited fields (converted to `undefined`).
 */

import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { HFPreset } from "../types/modelPortal.js";
import { getEnabledRemotePresets } from "../services/remoteModels/presetBridge.js";

export type { HFPreset };

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ModelPreset {
  id: string;
  label: string;
  description: string;
  briefDescription?: string;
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
  specNgramSizeN?: number;
  draftMax?: number;
  draftMin?: number;
  threads?: number;
  thinkingBudget?: number;
  cacheRam?: number;
  cpuMoe?: boolean;
  autoFit?: boolean;
  fitMargin?: number;
  gpuLayers?: number;
  batchSize?: number;
  ubatchSize?: number;
  nativeToolCalling?: boolean;
  forceNativeToolCalling?: boolean;
  /** Phase E1 (2026-05-13): force XML-style tool calling on this preset
   *  regardless of `nativeToolCalling`. Used for models that drift on
   *  grammar-constrained sampling (e.g. Qwen3-Coder-480B emits malformed
   *  args in `write_file.content`). Applies to both remote and local
   *  presets; overrides `nativeToolCalling: true` and is overridden by
   *  `forceNativeToolCalling: true`. */
  forceXmlTools?: boolean;
  /** Phase E2 (2026-05-13): UI hints. Currently rendered by `<ModelPicker>`
   *  as a subtle badge. Known flags:
   *    - "weak-tool-use"   — known to misformat tool args
   *    - "loops-on-reads"  — re-reads files; install Phase B/C and pick
   *                          better preset if available
   */
  qualityFlags?: string[];
  maxTokens?: number;
  softContextBudget?: number;
  thinkInTemplate?: boolean;
  useModelTemplate?: boolean;
  systemPromptExtra?: string;
  temperature?: number;
  topK?: number;
  topP?: number;
  minP?: number;
  presencePenalty?: number;
  repeatPenalty?: number;
  vision?: boolean;
  mmproj?: string;
  remote?: boolean;
  baseUrl?: string;
  apiKeyEnv?: string;
  remoteModelId?: string;
  provider?: string;
  /** HuggingFace org/user whose avatar represents this preset (e.g. "Qwen", "deepseek-ai"). */
  avatarAuthor?: string;
  pricing?: { inputPerMillion: number; outputPerMillion: number };
}

// ---------------------------------------------------------------------------
// JSON loader with $base inheritance and ${HOME} interpolation
// ---------------------------------------------------------------------------

interface PresetsFile {
  bases: Record<string, Record<string, unknown>>;
  local: Record<string, unknown>[];
  defaultPresetId: string;
}

const HOME = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? "/home";

/** Keys that must never be copied from JSON into runtime objects. */
const BANNED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Allowed env var names for apiKeyEnv (prevents arbitrary env exfiltration). */
const ALLOWED_API_KEY_ENVS = new Set([
  "SYNTHETIC_API_KEY",
  "DEEPINFRA_API_KEY",
  "MINIMAX_API_KEY",
  "ANTHROPIC_API_KEY",
  "HF_TOKEN",
]);

function interpolateStrings(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (BANNED_KEYS.has(key)) continue;
    if (typeof value === "string") {
      result[key] = value.replace(/\$\{HOME\}/g, HOME);
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = interpolateStrings(value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function resolvePresets(
  raw: Record<string, unknown>[],
  bases: Record<string, Record<string, unknown>>,
): ModelPreset[] {
  return raw.map((entry) => {
    const baseNames = (entry.$base as string[] | undefined) ?? [];
    // Merge bases left-to-right
    let merged: Record<string, unknown> = {};
    for (const baseName of baseNames) {
      const base = bases[baseName];
      if (base) merged = { ...merged, ...base };
    }
    // Overlay preset-specific fields (excluding $base and banned keys)
    for (const [key, value] of Object.entries(entry)) {
      if (key === "$base" || BANNED_KEYS.has(key)) continue;
      merged[key] = value;
    }
    // null → undefined (explicit unset of inherited fields)
    for (const [key, value] of Object.entries(merged)) {
      if (value === null) delete merged[key];
    }
    // Interpolate ${HOME} in string values
    merged = interpolateStrings(merged);
    return merged as unknown as ModelPreset;
  });
}

const DATA_PATH = join(__dirname, "../../data/model-presets.json");
let data: PresetsFile;
try {
  data = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
} catch (err) {
  throw new Error(`Failed to load model presets from ${DATA_PATH}: ${err}`);
}

export const MODEL_PRESETS: ModelPreset[] = resolvePresets(data.local, data.bases);

export const DEFAULT_PRESET_ID = data.defaultPresetId;

// ---------------------------------------------------------------------------
// HuggingFace downloaded model presets (runtime-only, persisted in hf-presets.json)
// ---------------------------------------------------------------------------


const HF_PRESETS_PATH = join(__dirname, "../../data/hf-presets.json");

function loadHFPresets(): ModelPreset[] {
  if (!existsSync(HF_PRESETS_PATH)) return [];
  try {
    const raw = readFileSync(HF_PRESETS_PATH, "utf-8");
    const hfPresets = JSON.parse(raw) as HFPreset[];
    return hfPresets.map((p) => ({
      ...p,
      remote: false,
    })) as ModelPreset[];
  } catch {
    return [];
  }
}

let _hfPresets: ModelPreset[] | null = null;

export function getHFPresets(): ModelPreset[] {
  if (!_hfPresets) {
    _hfPresets = loadHFPresets();
  }
  return _hfPresets;
}

export function reloadHFPresets(): void {
  _hfPresets = loadHFPresets();
}

// ---------------------------------------------------------------------------
// FORCE_XML_TOOLS override
// ---------------------------------------------------------------------------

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
/**
 * Read FORCE_XML_TOOLS at call time (not module load) so tests can toggle it
 * without re-importing the module. Production behavior is unchanged — `.env`
 * is loaded by Bun before this is ever evaluated.
 */
function isForceXmlTools(): boolean {
  return process.env.FORCE_XML_TOOLS === "1";
}

/**
 * All static presets. Now equivalent to MODEL_PRESETS — remote presets live in
 * the `remote_models` SQLite store and are surfaced via getEnabledRemotePresets().
 * Kept as a distinct export for backward compatibility with callsites that
 * imported `ALL_PRESETS` directly.
 */
export const ALL_PRESETS: ModelPreset[] = [...MODEL_PRESETS];

/** All presets including HuggingFace downloaded models and enabled remote models. */
export function getAllPresetsIncludingHF(): ModelPreset[] {
  return [...ALL_PRESETS, ...getHFPresets(), ...getEnabledRemotePresets()];
}

export function findPreset(id: string): ModelPreset | undefined {
  return getAllPresetsIncludingHF().find((p) => p.id === id);
}

/**
 * Resolve effective nativeToolCalling for a preset.
 * FORCE_XML_TOOLS=1 overrides local presets to use XML tool injection (re-enables ngram-mod).
 * Remote presets are never affected by the override.
 */
export function isNativeToolCalling(preset: ModelPreset): boolean {
  // Phase E1 (2026-05-13): per-preset forceXmlTools beats every other signal
  // *except* explicit forceNativeToolCalling (which is a stronger override).
  // Used to opt known-bad-on-native models (Qwen3-Coder-480B) off native
  // grammar-constrained sampling on Synthetic.
  if (preset.forceNativeToolCalling) return true;
  if (preset.forceXmlTools) return false;
  if (preset.remote) return preset.nativeToolCalling ?? false;
  if (isForceXmlTools() && !preset.remote) return false;
  return preset.nativeToolCalling ?? false;
}

/** Resolve the API key for a remote preset from the environment.
 *  Only allowed env var names are read (prevents arbitrary env exfiltration). */
export function resolveApiKey(preset: ModelPreset): string | undefined {
  if (!preset.apiKeyEnv) return undefined;
  if (!ALLOWED_API_KEY_ENVS.has(preset.apiKeyEnv)) return undefined;
  return process.env[preset.apiKeyEnv];
}

// ---------------------------------------------------------------------------
// resolveEffectiveFlags — single source of truth for derived launch config.
//
// Both presetToArgs() and generateRouterPresetIni() need the same resolved
// decisions about spec-decoding, mmproj, jinja template swaps, etc.
// Centralising these prevents the two serialisers from diverging on edge cases.
// ---------------------------------------------------------------------------

interface ResolvedFlags {
  effectiveNativeToolCalling: boolean;
  forceXmlActive: boolean;
  useCustomTemplate: boolean;
  useSpecDecode: boolean;
  useMmproj: boolean;
}

function resolveEffectiveFlags(preset: ModelPreset): ResolvedFlags {
  const effectiveNativeToolCalling = isNativeToolCalling(preset);

  const forceXmlActive =
    isForceXmlTools() && !preset.remote && !preset.forceNativeToolCalling && !preset.useModelTemplate;

  const useCustomTemplate = !!(preset.jinja && forceXmlActive);

  const jinjaWithOwnTemplate = preset.jinja && preset.useModelTemplate;
  const useSpecDecode = !!(
    preset.specType &&
    !effectiveNativeToolCalling &&
    !preset.mmproj &&
    !forceXmlActive &&
    !jinjaWithOwnTemplate
  );

  const useMmproj = !!(preset.mmproj && !(isForceXmlTools() && !preset.remote));

  return {
    effectiveNativeToolCalling,
    forceXmlActive,
    useCustomTemplate,
    useSpecDecode,
    useMmproj,
  };
}

/**
 * Convert a preset to llama-server CLI args, excluding the binary path,
 * the model path (`-m`), and the port (`--port`).
 */
export function presetToArgs(preset: ModelPreset): string[] {
  const flags = resolveEffectiveFlags(preset);
  const args: string[] = [
    "-c", String(preset.contextSize),
  ];
  if (preset.flashAttention) args.push("-fa", "on");
  if (flags.useCustomTemplate) {
    const templatePath = new URL("../../data/qwen-notool-template.jinja", import.meta.url).pathname;
    args.push("--chat-template-file", templatePath);
  } else if (preset.jinja) {
    args.push("--jinja");
  }
  if (preset.reasoningFormat) args.push("--reasoning-format", preset.reasoningFormat);
  if (preset.noContextShift) args.push("--no-context-shift");
  if (preset.cacheTypeK) args.push("--cache-type-k", preset.cacheTypeK);
  if (preset.cacheTypeV) args.push("--cache-type-v", preset.cacheTypeV);
  if (preset.parallelSlots != null) args.push("-np", String(preset.parallelSlots));
  if (flags.useSpecDecode) {
    args.push("--spec-type", preset.specType!);
    if (preset.specNgramSizeN != null) args.push("--spec-ngram-size-n", String(preset.specNgramSizeN));
    if (preset.draftMin != null) args.push("--draft-min", String(preset.draftMin));
    if (preset.draftMax != null) args.push("--draft", String(preset.draftMax));
  }
  if (preset.cacheRam != null) args.push("--cache-ram", String(preset.cacheRam));
  if (preset.autoFit) {
    args.push("--fit");
    if (preset.fitMargin != null) args.push("--fit-margin", String(preset.fitMargin));
  } else {
    if (preset.cpuMoe) args.push("--cpu-moe");
  }
  if (preset.threads != null) args.push("-t", String(preset.threads));
  if (preset.thinkingBudget != null) args.push("--reasoning-budget", String(preset.thinkingBudget));
  args.push("-ngl", String(preset.gpuLayers ?? 999));
  if (preset.batchSize != null) args.push("-b", String(preset.batchSize));
  if (preset.ubatchSize != null) args.push("-ub", String(preset.ubatchSize));
  if (flags.useMmproj) {
    args.push("--mmproj", preset.mmproj!);
  }
  // KNOWN BUG: CUDA fusion causes illegal memory access on Blackwell GPUs
  args.push("-cuda", "fusion=0");
  return args;
}

/**
 * Generate an INI preset file for llama-server router mode.
 */
export function generateRouterPresetIni(
  presets: ModelPreset[],
  defaultId: string,
): string {
  const lines = ["version = 1", ""];

  for (const preset of presets) {
    const flags = resolveEffectiveFlags(preset);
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
    if (flags.useSpecDecode) {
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
    if (flags.useMmproj) lines.push(`mmproj = ${preset.mmproj}`);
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
