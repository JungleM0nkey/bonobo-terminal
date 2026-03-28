/**
 * Shared filesystem path constants.
 *
 * Centralises ~/Downloads resolution so every module uses the same value
 * and respects the DOWNLOAD_DIR env override.
 */

import { resolve } from "path";

/** Default download directory — ~/Downloads, overridable via DOWNLOAD_DIR env. */
export const DOWNLOADS_DIR: string =
  process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");
