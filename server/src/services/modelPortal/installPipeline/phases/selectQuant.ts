/**
 * Pure quant-selection algorithm. No I/O, no globals — testable with fixtures.
 *
 * Algorithm:
 *   1. Rank quants by quality table
 *   2. Reserve KV-cache for ctxTarget (heuristic on layer count)
 *   3. Apply quality knob to filter the candidate window
 *   4. Walk highest-quality first; pick first that fits with 1.15 fudge (green)
 *      or without fudge (yellow). CPU fallback if RAM permits.
 */

export interface QuantCandidate {
  filename: string;
  quantTag: string;
  sizeBytes: number;
  layers: number | null;
  contextDefault: number;
}

export interface HardwareSnapshot {
  freeVramBytes: number | null;
  totalVramBytes: number | null;
  freeRamBytes: number;
}

export interface SelectorKnobs {
  quality: "max" | "balanced" | "small";
  ctxTarget: number;
}

export interface QuantPick {
  chosen: QuantCandidate;
  rationale: string;
  reservedKvBytes: number;
  fitVerdict: "green" | "yellow" | "red-cpu-fallback";
}

export type SelectQuantResult = QuantPick | { error: "no_candidates" | "none_fit" };

const QUANT_RANK = [
  "Q8_0", "Q6_K",
  "Q5_K_M", "Q5_K_S",
  "Q4_K_M", "Q4_K_S",
  "IQ4_XS",
  "Q3_K_M", "IQ3_M", "Q3_K_S", "IQ3_XS",
  "Q2_K",
];

function rankIndex(tag: string): number {
  const i = QUANT_RANK.indexOf(tag);
  return i === -1 ? QUANT_RANK.length : i;
}

const QUALITY_FLOOR: Record<SelectorKnobs["quality"], number> = {
  max: 0,
  balanced: QUANT_RANK.indexOf("Q5_K_M"),
  small: QUANT_RANK.indexOf("Q4_K_S"),
};

function paramsBFromFilename(name: string): number | null {
  const m = name.match(/(\d+(?:\.\d+)?)\s*[Bb]\b/);
  return m ? Number(m[1]) : null;
}

function estimateLayers(c: QuantCandidate): number {
  if (c.layers != null) return c.layers;
  const params = paramsBFromFilename(c.filename) ?? 8;
  if (params <= 8) return 32;
  if (params <= 32) return 48;
  return 64;
}

/** KV-cache reserve in bytes for ctxTarget tokens at fp16 (K and V combined).
 *  Approximation: ctx × layers × 4096 bytes — derived from typical GQA 8B
 *  (n_kv_heads ≈ 8, head_dim = 128, fp16 → 2 × 8 × 128 × 2 ≈ 4 KB per
 *  token per layer). Coarse but the right order of magnitude. */
function kvReserve(c: QuantCandidate, ctxTarget: number): number {
  return ctxTarget * estimateLayers(c) * 4096;
}

function rankedFiltered(candidates: QuantCandidate[], knobs: SelectorKnobs): QuantCandidate[] {
  const floor = QUALITY_FLOOR[knobs.quality];
  return [...candidates]
    .sort((a, b) => rankIndex(a.quantTag) - rankIndex(b.quantTag))
    .filter((c) => rankIndex(c.quantTag) >= floor);
}

function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function selectQuant(
  candidates: QuantCandidate[],
  hw: HardwareSnapshot,
  knobs: SelectorKnobs,
): SelectQuantResult {
  if (candidates.length === 0) return { error: "no_candidates" };
  const filtered = rankedFiltered(candidates, knobs);
  if (filtered.length === 0) return { error: "no_candidates" };

  if (hw.freeVramBytes != null) {
    for (const c of filtered) {
      const kv = kvReserve(c, knobs.ctxTarget);
      const need = c.sizeBytes * 1.15 + kv;
      if (need <= hw.freeVramBytes) {
        return {
          chosen: c,
          reservedKvBytes: kv,
          fitVerdict: "green",
          rationale: `${c.quantTag} (${formatGb(c.sizeBytes)}) fits with ${formatGb(hw.freeVramBytes - need)} VRAM headroom for a ${knobs.ctxTarget}-token context.`,
        };
      }
    }
    for (const c of filtered) {
      const kv = kvReserve(c, knobs.ctxTarget);
      if (c.sizeBytes + kv <= hw.freeVramBytes) {
        return {
          chosen: c,
          reservedKvBytes: kv,
          fitVerdict: "yellow",
          rationale: `${c.quantTag} (${formatGb(c.sizeBytes)}) — tight fit, may swap KV under load at ${knobs.ctxTarget}-token context.`,
        };
      }
    }
  }

  const smallest = [...filtered].sort((a, b) => a.sizeBytes - b.sizeBytes)[0];
  if (smallest.sizeBytes * 1.2 <= hw.freeRamBytes) {
    const gpuMsg = hw.freeVramBytes == null
      ? "no GPU detected"
      : `your ${formatGb(hw.freeVramBytes)} GPU can't hold any quant + ${knobs.ctxTarget}-token KV`;
    return {
      chosen: smallest,
      reservedKvBytes: kvReserve(smallest, knobs.ctxTarget),
      fitVerdict: "red-cpu-fallback",
      rationale: `${smallest.quantTag} (${formatGb(smallest.sizeBytes)}), CPU fallback — ${gpuMsg}; expect ~10× slower inference.`,
    };
  }
  return { error: "none_fit" };
}
