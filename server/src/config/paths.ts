/**
 * Shared filesystem path constants.
 *
 * Centralises path resolution so every module uses the same value
 * instead of computing paths independently.
 */

import { resolve, join, dirname, isAbsolute } from "path";
import { fileURLToPath } from "url";
import { mkdirSync, readFileSync, writeFileSync } from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Default download directory — ~/Downloads, overridable via DOWNLOAD_DIR env. */
export const DOWNLOADS_DIR: string =
  process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");

/** Debug dump output directory — server/dumps/, overridable via DUMPS_DIR env. */
export const DUMPS_DIR: string =
  process.env.DUMPS_DIR ?? resolve(__dirname, "../../dumps");

/** server/data/ — JSON config files, profile-access, etc. */
export const SERVER_DATA_DIR: string = join(__dirname, "../../data");

/** ~/.bonobo-terminal/ — user-specific data (SQLite DBs, logs). */
export const USER_DATA_DIR: string = join(process.env.HOME ?? "/tmp", ".bonobo-terminal");

// ──────────────────────────────────────────────────────────────────
// Runtime-configurable paths — persisted to server/data/paths.json
// ──────────────────────────────────────────────────────────────────

const PATHS_JSON = join(SERVER_DATA_DIR, "paths.json");

interface PathsConfig {
  modelsDir: string | null;
}

function readPathsConfig(): PathsConfig {
  try {
    const raw = readFileSync(PATHS_JSON, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const modelsDir = typeof parsed.modelsDir === "string" ? parsed.modelsDir : null;
    return { modelsDir };
  } catch {
    return { modelsDir: null };
  }
}

function writePathsConfig(cfg: PathsConfig): void {
  const body = {
    $schema: "./schemas/paths.schema.json",
    modelsDir: cfg.modelsDir,
  };
  writeFileSync(PATHS_JSON, JSON.stringify(body, null, 2) + "\n");
}

/** Resolve the effective MODELS_DIR by precedence:
 *  1. MODELS_DIR env var (tests / alt installs)
 *  2. paths.json override (user-configured via UI)
 *  3. $HOME/models default
 *  Always returns an absolute path.
 */
function resolveModelsDir(cfg: PathsConfig): string {
  if (process.env.MODELS_DIR) return process.env.MODELS_DIR;
  if (cfg.modelsDir && isAbsolute(cfg.modelsDir)) return cfg.modelsDir;
  return join(process.env.HOME ?? "/tmp", "models");
}

let _currentModelsDir: string = resolveModelsDir(readPathsConfig());
mkdirSync(_currentModelsDir, { recursive: true });

/** Where downloaded model weights live on disk. Runtime-mutable via
 *  `setModelsDir()`; reflect the current value whenever it's read. */
export function getModelsDir(): string {
  return _currentModelsDir;
}

/** Change the active MODELS_DIR at runtime. Validates that the path is
 *  absolute and writable (creates it if absent), persists to paths.json so
 *  the value survives a server restart. Existing installed models are not
 *  moved — new downloads will land in the new directory; existing rows in
 *  installed_models keep their original modelPath. Callers are responsible
 *  for surfacing any "move manually" hints to the user.
 *
 *  `MODELS_DIR` env var takes precedence. If it's set, `setModelsDir()`
 *  refuses the update so the env-controlled value isn't silently shadowed.
 */
export class PathsConfigError extends Error {
  readonly code: "not-absolute" | "env-pinned" | "blocked-path" | "not-writable";
  constructor(code: PathsConfigError["code"], message: string) {
    super(message);
    this.code = code;
    this.name = "PathsConfigError";
  }
}

const BLOCKED_PREFIXES = ["/proc", "/sys", "/dev", "/boot"];

export function setModelsDir(path: string): void {
  if (process.env.MODELS_DIR) {
    throw new PathsConfigError(
      "env-pinned",
      "MODELS_DIR is pinned by the $MODELS_DIR environment variable. Unset the env var to manage it from the UI.",
    );
  }
  if (!isAbsolute(path)) {
    throw new PathsConfigError("not-absolute", "Path must be absolute (start with /).");
  }
  if (path === "/" || BLOCKED_PREFIXES.some((p) => path === p || path.startsWith(p + "/"))) {
    throw new PathsConfigError(
      "blocked-path",
      `Refusing to use ${path} as a model directory (system path).`,
    );
  }
  try {
    mkdirSync(path, { recursive: true });
  } catch (err) {
    throw new PathsConfigError(
      "not-writable",
      `Cannot create or write to ${path}: ${(err as Error).message}`,
    );
  }
  _currentModelsDir = path;
  writePathsConfig({ modelsDir: path });
}

/** Status snapshot for `GET /api/system/paths`. `modelsDirLocked=true` means
 *  the value is pinned by the `$MODELS_DIR` env var and the UI must not offer
 *  a Change action (the env would just shadow whatever gets persisted). */
export function getPathsStatus(): {
  modelsDir: string;
  modelsDirSource: "env" | "config" | "default";
  modelsDirLocked: boolean;
} {
  const cfg = readPathsConfig();
  let source: "env" | "config" | "default";
  if (process.env.MODELS_DIR) source = "env";
  else if (cfg.modelsDir) source = "config";
  else source = "default";
  return {
    modelsDir: _currentModelsDir,
    modelsDirSource: source,
    modelsDirLocked: source === "env",
  };
}

/** Test helper — resets the cached value by re-reading the config file and
 *  env. Not exported for general use; keep scoped to the test suite. */
export function _reloadPathsForTests(): void {
  _currentModelsDir = resolveModelsDir(readPathsConfig());
}

/**
 * DEPRECATED: prefer `getModelsDir()`. This export is kept only for files
 * that don't need runtime-reload (mostly tests). Reading at import time
 * captures the value once and never refreshes — writing new code that
 * respects `setModelsDir()` requires `getModelsDir()`.
 */
export const MODELS_DIR = _currentModelsDir;

/** Ensure any path referenced by `ModelPreset.modelPath` actually lives under
 *  (or was once under) a known models root. Accepts absolute paths only. */
export function isUnderModelsDir(candidate: string): boolean {
  const root = _currentModelsDir.endsWith("/") ? _currentModelsDir : _currentModelsDir + "/";
  return candidate === _currentModelsDir || candidate.startsWith(root);
}
