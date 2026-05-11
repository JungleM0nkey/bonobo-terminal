/**
 * Model capability derivation — single source of truth.
 *
 * Capabilities (vision, tool-use, thinking, etc.) live on three different
 * input shapes across the app:
 *
 *   1. `HFSearchResult` — Browse-tab cards. No structured caps, only tags +
 *      siblings + repo id. Heuristic derivation from those inputs.
 *   2. `ModelPreset` — installed local presets and remote (Synthetic) ones.
 *      Has structured `vision` / `nativeToolCalling` / `reasoningFormat`
 *      booleans plus a free-form description that's keyword-scanned.
 *   3. Raw GGUF + sibling list — pre-preset, used by the backend at
 *      download/inventory time before a `ModelPreset` exists.
 *
 * All three derivers normalize to the same `ModelCapabilities` shape so
 * downstream renderers (e.g. `<CapabilityTags>`) only ever consume one type.
 *
 * The string union `PresetTag` is duplicated here from `@bonobo/ui`'s
 * declaration on purpose — the shared package can't depend on the UI
 * library, and TypeScript treats matching string literal unions
 * structurally so the two are interchangeable.
 */

import type { HFSearchResult } from "./modelPortal.js";

/** Ordered list of capability tag identifiers. Renderers iterate in this
 *  order so badges read consistently across surfaces. Mirrors the order
 *  used by `@bonobo/ui`'s `extractTags()` for installed presets. */
export const PRESET_TAG_ORDER = [
  "thinking",
  "coding",
  "reasoning",
  "tool use",
  "agentic",
  "uncensored",
  "moe",
  "vision",
] as const;

export type PresetTag = (typeof PRESET_TAG_ORDER)[number];

/** Boolean fan-out of every tag in `PRESET_TAG_ORDER`. The canonical
 *  capability shape — every deriver returns this; renderers consume it. */
export interface ModelCapabilities {
  thinking: boolean;
  coding: boolean;
  reasoning: boolean;
  toolUse: boolean;
  agentic: boolean;
  uncensored: boolean;
  moe: boolean;
  vision: boolean;
}

export const EMPTY_CAPABILITIES: ModelCapabilities = Object.freeze({
  thinking: false,
  coding: false,
  reasoning: false,
  toolUse: false,
  agentic: false,
  uncensored: false,
  moe: false,
  vision: false,
});

/** Convert structured capabilities → ordered tag list for rendering. */
export function capabilitiesToTags(caps: ModelCapabilities): PresetTag[] {
  const out: PresetTag[] = [];
  if (caps.thinking) out.push("thinking");
  if (caps.coding) out.push("coding");
  if (caps.reasoning) out.push("reasoning");
  if (caps.toolUse) out.push("tool use");
  if (caps.agentic) out.push("agentic");
  if (caps.uncensored) out.push("uncensored");
  if (caps.moe) out.push("moe");
  if (caps.vision) out.push("vision");
  return out;
}

// ─── Heuristic helpers ────────────────────────────────────────────

/** Vision marker — repos that ship a separate `mmproj-*.gguf` projector. */
function hasMmprojSibling(siblings: ReadonlyArray<{ rfilename: string }>): boolean {
  return siblings.some((s) => /mmproj/i.test(s.rfilename));
}

/** Tool-calling hint from tags + repo id. HF doesn't surface a structured
 *  tool-calling capability, so we match common tag conventions and a
 *  permissive repo-id fallback for the Hermes/Tool/Func families. */
function toolUseFromTagsAndId(tags: ReadonlyArray<string>, id: string): boolean {
  const tagHit = tags.some((t) => /tool[-_ ]?(use|call|calling)|function[-_ ]?call/i.test(t));
  if (tagHit) return true;
  return /\b(hermes|toolcall|toolcalling|tool-?use|func)\b/i.test(id);
}

/** Lowercase haystack of "id + tags + extra" for keyword scanning. */
function buildHaystack(id: string, tags: ReadonlyArray<string>, extra = ""): string {
  return `${id} ${tags.join(" ")} ${extra}`.toLowerCase();
}

// ─── Derivers ─────────────────────────────────────────────────────

/** Derive capabilities from an HF search result (Browse tab / detail
 *  window). All signals are heuristic — there is no structured capability
 *  field in the HF API response. */
export function capabilitiesFromHFResult(result: HFSearchResult): ModelCapabilities {
  const haystack = buildHaystack(result.id, result.tags);
  const visionByMmproj = hasMmprojSibling(result.siblings);
  const visionByKeyword = /\b(vision|multimodal|image[-_ ]?text|vlm)\b/.test(haystack);
  return {
    thinking: /\b(thinking|reasoner|cot|chain[-_ ]?of[-_ ]?thought|r1|qwq)\b/.test(haystack),
    coding: /\b(coder|coding|programmer|swe)\b/.test(haystack),
    reasoning: /\breasoning\b/.test(haystack),
    toolUse: toolUseFromTagsAndId(result.tags, result.id),
    agentic: /\b(agent|agentic)\b/.test(haystack),
    uncensored: /\b(uncensored|abliterated|dolphin|nsfw)\b/.test(haystack),
    moe: /\bmoe\b|mixture[-_ ]?of[-_ ]?experts/.test(haystack),
    vision: visionByMmproj || visionByKeyword,
  };
}

/** Subset of `ModelPreset` we read from. Declared structurally so this
 *  file stays @bonobo/ui-free. */
export interface PresetCapabilityInputs {
  id: string;
  label: string;
  description: string;
  vision?: boolean;
  nativeToolCalling?: boolean;
  reasoningFormat?: string;
}

/** Derive capabilities from a `ModelPreset`. Structured booleans win;
 *  description/label/id are keyword-scanned for the rest. Mirrors the
 *  semantics of `@bonobo/ui`'s `extractTags()` so installed-preset cards
 *  render identically whether they go through the library or this module. */
export function capabilitiesFromPreset(preset: PresetCapabilityInputs): ModelCapabilities {
  const haystack = buildHaystack(preset.id, [], `${preset.description} ${preset.label}`);
  const idLower = preset.id.toLowerCase();
  return {
    thinking: !!preset.reasoningFormat || haystack.includes("thinking"),
    coding: haystack.includes("cod"),
    reasoning: haystack.includes("reason"),
    toolUse: !!preset.nativeToolCalling || haystack.includes("tool use"),
    agentic: haystack.includes("agentic"),
    uncensored: idLower.includes("uncensored"),
    moe: haystack.includes("moe"),
    vision: !!preset.vision,
  };
}

/** Subset of a `RemoteModel` we read from. Declared structurally so this
 *  file doesn't depend on the remote-models schema (avoids a cycle). */
export interface RemoteCapabilityInputs {
  modelId: string;
  displayLabel: string;
  description: string | null;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsThinking: boolean;
}

/** Derive capabilities from a remote-provider model row. The provider
 *  surfaces vision/tools/thinking directly; the remaining tags
 *  (coding/agentic/uncensored/moe/reasoning) come from keyword scans of
 *  the model id, display label, and description. */
export function capabilitiesFromRemoteModel(
  m: RemoteCapabilityInputs,
): ModelCapabilities {
  const haystack = buildHaystack(m.modelId, [], `${m.displayLabel} ${m.description ?? ""}`);
  return {
    thinking:
      m.supportsThinking
      || /\b(thinking|reasoner|cot|chain[-_ ]?of[-_ ]?thought|r1|qwq)\b/.test(haystack),
    coding: /\b(coder|coding|programmer|swe)\b/.test(haystack),
    reasoning: /\breasoning\b/.test(haystack),
    toolUse: m.supportsTools,
    agentic: /\b(agent|agentic)\b/.test(haystack),
    uncensored: /\b(uncensored|abliterated|dolphin|nsfw)\b/.test(haystack),
    moe: /\bmoe\b|mixture[-_ ]?of[-_ ]?experts/.test(haystack),
    vision: m.supportsVision,
  };
}

/** Derive capabilities pre-preset, when the backend has just downloaded /
 *  scanned a GGUF. Combines mmproj sibling presence with optional HF tag
 *  hints (when the caller has them — e.g. the download path keeps the
 *  search-result tags around). */
export function capabilitiesFromGguf(input: {
  repoId: string;
  siblings: ReadonlyArray<{ rfilename: string }>;
  tags?: ReadonlyArray<string>;
}): ModelCapabilities {
  const tags = input.tags ?? [];
  const haystack = buildHaystack(input.repoId, tags);
  return {
    thinking: /\b(thinking|reasoner|cot|r1|qwq)\b/.test(haystack),
    coding: /\b(coder|coding|programmer|swe)\b/.test(haystack),
    reasoning: /\breasoning\b/.test(haystack),
    toolUse: toolUseFromTagsAndId(tags, input.repoId),
    agentic: /\b(agent|agentic)\b/.test(haystack),
    uncensored: /\b(uncensored|abliterated|dolphin|nsfw)\b/.test(haystack),
    moe: /\bmoe\b|mixture[-_ ]?of[-_ ]?experts/.test(haystack),
    vision: hasMmprojSibling(input.siblings),
  };
}
