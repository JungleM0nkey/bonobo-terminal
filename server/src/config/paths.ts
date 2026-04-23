/**
 * Shared filesystem path constants.
 *
 * Centralises path resolution so every module uses the same value
 * instead of computing paths independently.
 */

import { resolve, join, dirname } from "path";
import { fileURLToPath } from "url";
import { mkdirSync } from "fs";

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

/** Where downloaded model weights live on disk. Overridable for tests / alt installs. */
export const MODELS_DIR = process.env.MODELS_DIR
  ? process.env.MODELS_DIR
  : join(process.env.HOME ?? "/tmp", "models");

mkdirSync(MODELS_DIR, { recursive: true });
