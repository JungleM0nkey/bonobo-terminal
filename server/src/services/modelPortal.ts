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
// GGUF header inspection
// ──────────────────────────────────────────────────────────────────

import { gguf } from "@huggingface/gguf";
import type { GGUFMetadata as OurGGUFMetadata } from "../types/modelPortal.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("modelPortal");

/** Safe-fallback metadata when parsing fails. Filename-derived fields
 *  remain accurate (quantization comes from the filename regardless). */
function fallbackMetadata(filename: string): OurGGUFMetadata {
  return {
    architecture: "unknown",
    contextLength: 4096,
    parameterCount: null,
    chatTemplate: null,
    quantization: quantFromFilename(filename),
    hasVision: false,
  };
}

/** Map @huggingface/gguf metadata dict → our GGUFMetadata shape. */
function extractMetadata(
  raw: Record<string, unknown>,
  filename: string,
  hasMmprojSibling: boolean,
): OurGGUFMetadata {
  const arch =
    typeof raw["general.architecture"] === "string"
      ? (raw["general.architecture"] as string)
      : "unknown";
  const ctxKey = `${arch}.context_length`;
  const ctxRaw = raw[ctxKey];
  const contextLength =
    typeof ctxRaw === "number" || typeof ctxRaw === "bigint"
      ? Number(ctxRaw)
      : 4096;
  const paramCountRaw = raw["general.parameter_count"];
  const parameterCount =
    typeof paramCountRaw === "number" || typeof paramCountRaw === "bigint"
      ? Number(paramCountRaw)
      : null;
  const chatTemplate =
    typeof raw["tokenizer.chat_template"] === "string"
      ? (raw["tokenizer.chat_template"] as string)
      : null;
  return {
    architecture: arch,
    contextLength,
    parameterCount,
    chatTemplate,
    quantization: quantFromFilename(filename),
    hasVision: hasMmprojSibling,
  };
}

/** Parse a GGUF file from disk — defensive: returns safe fallbacks on
 *  any failure so callers can always proceed with a preset. */
export async function parseGgufLocal(
  path: string,
  filename: string,
  hasMmprojSibling = false,
): Promise<OurGGUFMetadata> {
  try {
    const result = await gguf(path, { allowLocalFile: true });
    return extractMetadata(
      result.metadata as unknown as Record<string, unknown>,
      filename,
      hasMmprojSibling,
    );
  } catch (err) {
    log.warn(`parseGgufLocal failed for ${filename}: ${String(err)}`);
    const meta = fallbackMetadata(filename);
    meta.hasVision = hasMmprojSibling;
    return meta;
  }
}

/** Remote inspection — fetches enough of the file via HTTP range requests
 *  for the @huggingface/gguf library to parse the header. */
export async function inspectGgufRemote(
  repoId: string,
  filename: string,
  commitSha: string | null,
  hasMmprojSibling: boolean,
  authToken: string | undefined,
): Promise<OurGGUFMetadata> {
  try {
    const rev = commitSha ?? "main";
    const url = `https://huggingface.co/${repoId}/resolve/${rev}/${filename}`;
    const result = await gguf(
      url,
      authToken
        ? { additionalFetchHeaders: { Authorization: `Bearer ${authToken}` } }
        : undefined,
    );
    return extractMetadata(
      result.metadata as unknown as Record<string, unknown>,
      filename,
      hasMmprojSibling,
    );
  } catch (err) {
    log.warn(`inspectGgufRemote failed for ${repoId}/${filename}: ${String(err)}`);
    const meta = fallbackMetadata(filename);
    meta.hasVision = hasMmprojSibling;
    return meta;
  }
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
