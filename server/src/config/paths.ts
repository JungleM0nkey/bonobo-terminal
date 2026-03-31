/**
 * Shared filesystem path constants.
 *
 * Centralises ~/Downloads resolution so every module uses the same value
 * and respects the DOWNLOAD_DIR env override.
 */

import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Default download directory — ~/Downloads, overridable via DOWNLOAD_DIR env. */
export const DOWNLOADS_DIR: string =
  process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");

/** Debug dump output directory — server/dumps/, overridable via DUMPS_DIR env. */
export const DUMPS_DIR: string =
  process.env.DUMPS_DIR ?? resolve(__dirname, "../../dumps");
