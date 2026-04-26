/**
 * Pure classifier — "will this model fit in free VRAM?". No coupling to
 * the GGUF parser, the HF client, or any I/O. Lives in its own module so
 * that a future swap of the metric's input shape (e.g. accounting for
 * activation memory or KV-cache headroom) doesn't ripple into the GGUF
 * inspection code.
 */

/** Rough traffic-light classifier for "will this model fit in free VRAM?".
 *  green  → model * 1.15 < freeVram (comfortable headroom)
 *  yellow → model < freeVram (tight — possibly with layer offloading)
 *  red    → model >= freeVram (won't fit with any sane gpu_layers)
 *  unknown → freeVram is not available (e.g. CPU-only host) */
export function vramFitClassifier(
  modelBytes: number,
  freeVramBytes: number | null,
): "green" | "yellow" | "red" | "unknown" {
  if (freeVramBytes == null) return "unknown";
  if (modelBytes * 1.15 < freeVramBytes) return "green";
  if (modelBytes < freeVramBytes) return "yellow";
  return "red";
}
