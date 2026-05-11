/**
 * Filter-domain helpers shared by Browse, Installed, and (in part) Remote.
 *
 * Browse derives these from HF search results (no on-disk size); Installed
 * derives them from `InstalledModel.sizeBytes` + the joined preset. Keeping
 * the bucket boundaries and label maps in one place stops the two surfaces
 * from drifting (e.g. "< 5 GB" on Browse but "< 5GB" on Installed).
 */

export const KNOWN_QUANTS = ["Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0", "IQ4_XS"] as const;
export type KnownQuant = (typeof KNOWN_QUANTS)[number];
export type QuantBucket = KnownQuant | "Other";

export const ARCHITECTURES = ["llama", "qwen2/3", "gemma3", "mistral"] as const;
export type Architecture = (typeof ARCHITECTURES)[number];

export type SizeBucket = "small" | "medium" | "large"; // <5GB / 5-15GB / >15GB

export const SIZE_LABELS: Record<SizeBucket, string> = {
  small: "< 5 GB",
  medium: "5–15 GB",
  large: "> 15 GB",
};

/** Parse a quantization suffix from a GGUF filename. Returns the upper-cased
 *  raw token (e.g. "Q4_K_M") or null if no recognizable suffix is present. */
export function quantFromFilename(filename: string): string | null {
  const m = filename.match(
    /(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|MXFP\d)(?=\.gguf$|[.\-_])/i,
  );
  return m ? m[1].toUpperCase() : null;
}

/** Map a raw quant token to one of the six display buckets. */
export function bucketQuant(raw: string | null): QuantBucket {
  if (!raw) return "Other";
  const up = raw.toUpperCase();
  for (const k of KNOWN_QUANTS) {
    if (up === k) return k;
  }
  return "Other";
}

export function sizeBucketForBytes(bytes: number): SizeBucket {
  const gb = bytes / 1_000_000_000;
  if (gb < 5) return "small";
  if (gb <= 15) return "medium";
  return "large";
}

/** Set membership toggle with shallow copy — used by every filter-state
 *  facet reducer in the Models tab. */
export function toggleInSet<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/** Architecture derivation by lowercase haystack match. Used by Browse (HF
 *  tags + repo id) and Installed (preset modelPath + repoId + filename). */
export function architecturesFromHaystack(haystack: string): Set<Architecture> {
  const archs = new Set<Architecture>();
  const h = haystack.toLowerCase();
  if (/\bllama\b|\bllama[-_ ]?[234]\b/.test(h)) archs.add("llama");
  if (/\bqwen2\b|\bqwen3\b|\bqwen[-_.]?[23]/.test(h)) archs.add("qwen2/3");
  if (/\bgemma[-_]?3\b|\bgemma3\b/.test(h)) archs.add("gemma3");
  if (/\bmistral\b/.test(h)) archs.add("mistral");
  return archs;
}
