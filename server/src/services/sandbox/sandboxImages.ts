/**
 * SmolVM-backend OCI image map per language.
 *
 * SmolVM consumes OCI images directly (Docker Hub by default). We pin
 * major.minor where we can and let the registry resolve the patch level —
 * none of the four images we use have a history of breaking-change patches.
 *
 * Updates:
 *   - Bump the tag here.
 *   - Re-run `scripts/warmup-sandbox-images.sh` to refresh the local cache.
 *   - Update `docs/sandbox-smolvm.md` performance baseline if numbers shift.
 *
 * Verified working 2026-04-24:
 *   python:3.12-alpine  → python3 3.12.x  warm ~0.85s
 *   bash:latest         → bash 5.3.x      warm ~0.25s
 *   oven/bun:alpine     → bun 1.3.x       warm ~0.7s  (handles js + ts)
 */

import type { Language } from "../../config/sandboxPolicy.js";

export interface LanguageImage {
  /** OCI image reference (registry/path:tag) — passed to `smolvm machine run --image`. */
  image: string;
  /** Command to invoke inside the guest. The script path is appended as a final arg. */
  argv: readonly string[];
  /** File extension for the script — matches sandboxPolicy.LANGUAGE_EXTENSIONS. */
  extension: string;
}

export const LANGUAGE_IMAGES: Readonly<Record<Language, LanguageImage>> = {
  python: {
    image: "python:3.12-alpine",
    argv: ["python3"],
    extension: ".py",
  },
  bash: {
    image: "bash:latest",
    argv: ["bash"],
    extension: ".sh",
  },
  javascript: {
    image: "oven/bun:alpine",
    argv: ["bun", "run"],
    extension: ".js",
  },
  typescript: {
    image: "oven/bun:alpine",
    argv: ["bun", "run"],
    extension: ".ts",
  },
};

/** All distinct image refs — used by the warmup script. */
export function getDistinctImages(): string[] {
  return Array.from(new Set(Object.values(LANGUAGE_IMAGES).map((m) => m.image)));
}
