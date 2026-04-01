/**
 * videoModels.ts — Video model definitions and active model selection.
 *
 * Supports LTX-2.3 (fast, GGUF) and FramePack (high quality, FP8).
 * The active model is persisted to disk and exposed via API.
 */

import { readFileSync, writeFileSync, renameSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { createLogger } from "../utils/logger.js";

const log = createLogger("video-models");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VideoModelDef {
  id: string;
  label: string;
  description: string;
  /** Expected generation time range. */
  speed: string;
  /** VRAM usage estimate. */
  vram: string;
  /** Maximum video duration in seconds. */
  maxDuration: number;
  /** Output FPS. */
  fps: number;
}

// ---------------------------------------------------------------------------
// Model definitions
// ---------------------------------------------------------------------------

export const VIDEO_MODELS: VideoModelDef[] = [
  {
    id: "ltx",
    label: "LTX-2.3",
    description: "Fast generation, 8-step distilled, GGUF Q4_K_M",
    speed: "2-5 min",
    vram: "~15 GB",
    maxDuration: 10,
    fps: 24,
  },
  {
    id: "framepack",
    label: "FramePack",
    description: "High quality motion, HunyuanVideo-based, FP8",
    speed: "5-15 min",
    vram: "~6 GB",
    maxDuration: 60,
    fps: 30,
  },
];

// ---------------------------------------------------------------------------
// Active model state (persisted to disk)
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_PATH = resolve(__dirname, "../../video-model.json");

let _activeModelId = "ltx";

function loadState(): void {
  try {
    if (existsSync(STATE_PATH)) {
      const raw = readFileSync(STATE_PATH, "utf-8");
      const data = JSON.parse(raw) as { activeModelId?: string };
      if (data.activeModelId && VIDEO_MODELS.some((m) => m.id === data.activeModelId)) {
        _activeModelId = data.activeModelId;
      }
    }
  } catch {
    // Corrupt or missing — use default
  }
}

function saveState(): void {
  try {
    const tmp = STATE_PATH + ".tmp";
    writeFileSync(tmp, JSON.stringify({ activeModelId: _activeModelId }), "utf-8");
    renameSync(tmp, STATE_PATH);
  } catch (err) {
    log.warn(`Failed to save video model state: ${err}`);
  }
}

// Load on import
loadState();

export function getActiveVideoModel(): VideoModelDef {
  return VIDEO_MODELS.find((m) => m.id === _activeModelId) ?? VIDEO_MODELS[0];
}

export function getActiveVideoModelId(): string {
  return _activeModelId;
}

export function setActiveVideoModel(modelId: string): boolean {
  const model = VIDEO_MODELS.find((m) => m.id === modelId);
  if (!model) return false;
  _activeModelId = modelId;
  saveState();
  log.info(`Active video model set to: ${model.label}`);
  return true;
}
