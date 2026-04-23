/**
 * Models portal service — HF client, download coordinator, GGUF inspector,
 * update checker. EventEmitter for SSE progress.
 *
 * This file grows through subsequent tasks; for now it contains only
 * pure helpers testable without network or disk.
 */

import { EventEmitter } from "events";

// Re-export event emitter singleton (other modules subscribe to this).
export const modelPortalEvents = new EventEmitter();

// ──────────────────────────────────────────────────────────────────
// Filename & sibling helpers
// ──────────────────────────────────────────────────────────────────

/** Extract a GGUF quant label from a filename (case-insensitive match). */
export function quantFromFilename(filename: string): string {
  const match = filename.match(/(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|MXFP\d)(?=\.gguf$|[.\-_])/i);
  return match ? match[1].toUpperCase() : "unknown";
}

/** If `filename` is a split GGUF part (*-NNNNN-of-NNNNN.gguf), return all
 *  siblings that belong to the same bundle — in order. Otherwise null. */
export function detectSplitParts(filename: string, siblings: string[]): string[] | null {
  const m = filename.match(/^(.+?)-\d{5}-of-\d{5}\.gguf$/);
  if (!m) return null;
  const prefix = m[1];
  return siblings
    .filter((s) => new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{5}-of-\\d{5}\\.gguf$`).test(s))
    .sort();
}

/** Find the first sibling whose filename looks like an mmproj companion. */
export function detectMmprojSibling(siblings: string[]): string | null {
  return siblings.find((s) => /mmproj/i.test(s) && s.endsWith(".gguf")) ?? null;
}

// ──────────────────────────────────────────────────────────────────
// VRAM fit classifier
// ──────────────────────────────────────────────────────────────────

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
