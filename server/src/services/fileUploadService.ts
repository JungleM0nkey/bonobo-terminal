/**
 * File upload processing service — extracted from chat.ts upload handler.
 *
 * Handles file validation, base64 encoding, temp file persistence, vision
 * capability checks, and sampling parameter clamping for multipart uploads.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { llamaManager } from "./llama/llamaManager.js";
import { findPreset } from "../config/modelPresets.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

/** 10 MB max upload size. */
export const MAX_FILE_SIZE = 10 * 1024 * 1024;

// ---------------------------------------------------------------------------
// File processing
// ---------------------------------------------------------------------------

export interface ProcessedFile {
  /** Base64-encoded file content (raw, no data-URL prefix). */
  base64: string;
  /** MIME type of the uploaded file. */
  mimeType: string;
  /** data:mime;base64,... URL for the LLM vision API. */
  dataUrl: string;
  /** Absolute path where the file was persisted on disk. */
  tempPath: string;
}

/**
 * Validate, encode, and persist an uploaded file.
 *
 * Throws a descriptive error string (suitable for a 400 response) when
 * validation fails. On success returns the processed file metadata.
 */
export async function processUploadedFile(
  file: File,
  conversationId: string,
): Promise<ProcessedFile> {
  // --- Type check ---
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new FileUploadError(
      `Unsupported file type: ${file.type}. Allowed: ${[...ALLOWED_MIME_TYPES].join(", ")}`,
    );
  }

  // --- Size check ---
  if (file.size > MAX_FILE_SIZE) {
    throw new FileUploadError(
      `File too large: ${(file.size / 1024 / 1024).toFixed(1)}MB. Max: 10MB`,
    );
  }

  // --- Encode ---
  const arrayBuffer = await file.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");
  const dataUrl = `data:${file.type};base64,${base64}`;

  // --- Persist to temp directory ---
  const uploadDir = join("/tmp", "bonobo-uploads", conversationId);
  mkdirSync(uploadDir, { recursive: true });
  const ext = file.name.split(".").pop() ?? "png";
  const tempPath = join(uploadDir, `upload_${Date.now()}.${ext}`);
  writeFileSync(tempPath, Buffer.from(arrayBuffer));

  return { base64, mimeType: file.type, dataUrl, tempPath };
}

// ---------------------------------------------------------------------------
// Vision support check
// ---------------------------------------------------------------------------

/**
 * Returns `true` when the active (or specified) model preset supports vision.
 * Returns `null` when no preset could be resolved (caller decides behaviour).
 */
export function checkVisionSupport(
  modelOverride?: string | null,
): { supported: boolean; presetLabel: string } | null {
  const activePresetId = modelOverride ?? llamaManager.getConfig().activePresetId;
  const preset = activePresetId ? findPreset(activePresetId) : undefined;
  if (!preset) return null;
  return { supported: !!preset.vision, presetLabel: preset.label };
}

// ---------------------------------------------------------------------------
// Sampling parameter clamping (FormData extraction)
// ---------------------------------------------------------------------------

/**
 * Clamp a numeric value into [min, max]. Returns `undefined` for NaN/null.
 */
function clamp(
  v: number | undefined,
  min: number,
  max: number,
): number | undefined {
  return v != null && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : undefined;
}

/**
 * Extract and clamp sampling parameters from raw FormData values.
 *
 * The JSON route uses Zod for validation; the upload route receives raw
 * strings from FormData. This function bridges the gap by parsing numbers
 * and clamping to the same ranges that Zod enforces on the JSON route.
 */
export function clampSamplingParams(formData: FormData) {
  const rawTemp = formData.get("temperature")
    ? Number(formData.get("temperature"))
    : undefined;
  const rawTopP = formData.get("top_p")
    ? Number(formData.get("top_p"))
    : undefined;
  const rawMinP = formData.get("min_p")
    ? Number(formData.get("min_p"))
    : undefined;
  const rawRepeat = formData.get("repeat_penalty")
    ? Number(formData.get("repeat_penalty"))
    : undefined;
  const rawSeed = formData.get("seed")
    ? Number(formData.get("seed"))
    : undefined;
  const rawTopK = formData.get("top_k")
    ? Number(formData.get("top_k"))
    : undefined;
  const rawPresence = formData.get("presence_penalty")
    ? Number(formData.get("presence_penalty"))
    : undefined;

  return {
    temperature: clamp(rawTemp, 0, 2),
    topP: clamp(rawTopP, 0, 1),
    minP: clamp(rawMinP, 0, 1),
    repeatPenalty: clamp(rawRepeat, 0, 3),
    seed:
      rawSeed != null && Number.isInteger(rawSeed) ? rawSeed : undefined,
    topK:
      rawTopK != null && Number.isInteger(rawTopK)
        ? clamp(rawTopK, 0, 100)
        : undefined,
    presencePenalty: clamp(rawPresence, -2, 3),
  };
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

/**
 * Typed error for file upload validation failures.
 * The `message` is safe to return directly in a 400 response body.
 */
export class FileUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileUploadError";
  }
}
