import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  MODEL_PRESETS, DEFAULT_PRESET_ID, generateRouterPresetIni, routerModeArgs,
} from "../../../config/modelPresets.js";
import { createLogger } from "../../../utils/logger.js";
import type { LlamaConfig } from "./llamaManager.js";

const log = createLogger("llama");

/**
 * Pre-spawn file existence checks. Returns the user-facing error message,
 * or null when all required paths resolve. Cheap to call before each spawn —
 * avoids opaque SIGSEGV / SIGABRT from llama-server itself when files are
 * missing.
 */
export function validateSpawnPaths(config: LlamaConfig): string | null {
  if (!existsSync(config.binary)) {
    return `llama-server binary not found at ${config.binary}`;
  }
  if (!config.routerMode && !existsSync(config.model)) {
    return `Model file not found at ${config.model}`;
  }
  if (!config.routerMode) {
    const mmprojIdx = config.extraArgs.indexOf("--mmproj");
    if (mmprojIdx !== -1) {
      const mmprojPath = config.extraArgs[mmprojIdx + 1];
      if (mmprojPath && !existsSync(mmprojPath)) {
        return `Vision model (mmproj) not found at ${mmprojPath}`;
      }
    }
  }
  return null;
}

/**
 * Build the CLI argument list for llama-server.
 *
 * Router mode also writes the preset INI file to a shared `.cache/` directory
 * as a side effect — keeping the file write co-located with the args that
 * point at it makes the lifecycle obvious. Single mode is a pure mapping.
 */
export function buildSpawnArgs(config: LlamaConfig): string[] {
  if (config.routerMode) {
    const iniDir = join(import.meta.dir, "../../.cache");
    mkdirSync(iniDir, { recursive: true });
    const iniPath = join(iniDir, "router-presets.ini");
    const iniContent = generateRouterPresetIni(
      MODEL_PRESETS,
      config.activePresetId ?? DEFAULT_PRESET_ID,
    );
    writeFileSync(iniPath, iniContent, "utf-8");
    log.info(`router mode: wrote preset INI to ${iniPath}`);

    return [
      "--port", String(config.port),
      ...routerModeArgs({ presetIniPath: iniPath, modelsMax: 2 }),
    ];
  }

  return [
    "-m", config.model,
    "--port", String(config.port),
    ...config.extraArgs,
  ];
}
