/**
 * GGUF header inspection (local file + remote range-fetch via HF) and the
 * tiny VRAM-fit classifier used by the Models tab traffic-light badge.
 *
 * Local parsing is defensive — every failure path falls back to filename-
 * derived metadata so callers can always proceed with a usable preset.
 *
 * Remote inspection composes HF auth, sanitisation, and the rev/repoId
 * URL guards so a hostile sibling list can't escape into a file path.
 */

import { gguf } from "@huggingface/gguf";

import { createLogger } from "../../utils/logger.js";
import type { GGUFMetadata as OurGGUFMetadata } from "../../types/modelPortal.js";
import {
  encodeRepoId,
  quantFromFilename,
  sanitizeRfilename,
  validateRev,
} from "./filenames.js";
import {
  classifyHFError,
  noteHFFailure,
  noteHFSuccess,
} from "./hf/failureCounter.js";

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

/** Open a local GGUF and extract any HuggingFace `<owner>/<repo>` hints
 *  embedded in its general metadata. Different quant publishers stash the
 *  source repo under different keys — we inspect the well-known set:
 *
 *    general.url, general.source.url, general.source.repository,
 *    general.repo_url, general.repo, general.source.huggingface.repository
 *
 *  Returns deduplicated repo paths in source order. Empty array on parse
 *  failure (matcher will fall back to filename search). */
export async function inspectGgufHints(filePath: string): Promise<string[]> {
  let raw: Record<string, unknown>;
  try {
    const result = await gguf(filePath, { allowLocalFile: true });
    raw = result.metadata as unknown as Record<string, unknown>;
  } catch (err) {
    log.debug(`inspectGgufHints parse failed for ${filePath}: ${String(err)}`);
    return [];
  }
  return extractHFRepoHints(raw);
}

/** Pure: extract `<owner>/<repo>` paths from any HF URL embedded in the
 *  metadata. Exported for testing without disk I/O. */
export function extractHFRepoHints(raw: Record<string, unknown>): string[] {
  const HINT_KEYS = [
    "general.url",
    "general.source.url",
    "general.source.repository",
    "general.repo_url",
    "general.repo",
    "general.source.huggingface.repository",
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const key of HINT_KEYS) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    const repo = parseHFRepoFromValue(value);
    if (repo && !seen.has(repo)) {
      seen.add(repo);
      out.push(repo);
    }
  }
  return out;
}

/** Accept either a full URL (`https://huggingface.co/owner/repo[/...]`) or a
 *  bare `owner/repo` slug. Returns canonical `owner/repo` or null. */
function parseHFRepoFromValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  // URL form
  const urlMatch = trimmed.match(/huggingface\.co\/([^/\s?#]+)\/([^/\s?#]+)/i);
  if (urlMatch) return `${urlMatch[1]}/${urlMatch[2]}`;
  // Bare slug form (single slash, no protocol, no whitespace)
  const slugMatch = trimmed.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
  if (slugMatch) return `${slugMatch[1]}/${slugMatch[2]}`;
  return null;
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
  sanitizeRfilename(filename);
  try {
    const rev = validateRev(commitSha ?? "main");
    const url = `https://huggingface.co/${encodeRepoId(repoId)}/resolve/${rev}/${encodeURIComponent(filename)}`;
    const result = await gguf(
      url,
      authToken
        ? { additionalFetchHeaders: { Authorization: `Bearer ${authToken}` } }
        : undefined,
    );
    const meta = extractMetadata(
      result.metadata as unknown as Record<string, unknown>,
      filename,
      hasMmprojSibling,
    );
    noteHFSuccess(repoId);
    return meta;
  } catch (err) {
    const cls = classifyHFError(err);
    const promote = noteHFFailure(repoId, cls);
    const sink = promote ? log.warn : log.debug;
    sink(`inspectGgufRemote failed for ${repoId}/${filename}: ${String(err)}`);
    const meta = fallbackMetadata(filename);
    meta.hasVision = hasMmprojSibling;
    return meta;
  }
}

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
