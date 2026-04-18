import { Hono } from "hono";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { createLogger } from "../utils/logger.js";
import { reloadHFPresets } from "../config/modelPresets.js";

const log = createLogger("hf-presets");
const hfPresetRoutes = new Hono();

const HF_PRESETS_PATH = join(SERVER_DATA_DIR, "hf-presets.json");

interface HFPreset {
  id: string;
  label: string;
  description: string;
  modelPath: string;
  contextSize: number;
  flashAttention: boolean;
  jinja: boolean;
  noContextShift: boolean;
  gpuLayers?: number;
  batchSize?: number;
  ubatchSize?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  threads?: number;
  nativeToolCalling?: boolean;
  thinkingBudget?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  reasoningFormat?: string;
}

function loadHFPresets(): HFPreset[] {
  if (!existsSync(HF_PRESETS_PATH)) return [];
  try {
    const raw = readFileSync(HF_PRESETS_PATH, "utf-8");
    return JSON.parse(raw) as HFPreset[];
  } catch {
    return [];
  }
}

function saveHFPresets(presets: HFPreset[]): void {
  writeFileSync(HF_PRESETS_PATH, JSON.stringify(presets, null, 2), "utf-8");
}

hfPresetRoutes.get("/hf-presets", (c) => {
  const presets = loadHFPresets();
  return c.json(presets);
});

hfPresetRoutes.post("/hf-presets", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const preset = body as Partial<HFPreset>;

  if (!preset.id || !preset.label || !preset.modelPath) {
    return c.json({ error: "Missing required fields: id, label, modelPath" }, 400);
  }

  const presets = loadHFPresets();
  const existingIdx = presets.findIndex((p) => p.id === preset.id);

  if (existingIdx >= 0) {
    presets[existingIdx] = preset as HFPreset;
  } else {
    presets.push(preset as HFPreset);
  }

  try {
    saveHFPresets(presets);
    reloadHFPresets();
    return c.json(preset, 201);
  } catch (err) {
    log.error(`Failed to save HF preset: ${err}`);
    return c.json({ error: "Failed to save preset" }, 500);
  }
});

hfPresetRoutes.delete("/hf-presets/:id", (c) => {
  const id = c.req.param("id");
  const presets = loadHFPresets();
  const filtered = presets.filter((p) => p.id !== id);

  if (filtered.length === presets.length) {
    return c.json({ error: "Preset not found" }, 404);
  }

  try {
    saveHFPresets(filtered);
    reloadHFPresets();
    return c.body(null, 204);
  } catch (err) {
    log.error(`Failed to delete HF preset: ${err}`);
    return c.json({ error: "Failed to delete preset" }, 500);
  }
});

export { hfPresetRoutes };
