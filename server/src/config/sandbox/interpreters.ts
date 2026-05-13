/**
 * Resolves interpreter paths (python3, bash, bun, node) at first use and
 * caches them for the life of the process. Also owns the small `whichSync`
 * helper used by both interpreter lookup and the systemd-run probe.
 */

import { createLogger } from "../../utils/logger.js";
import { state } from "./state.js";
import { LANGUAGE_EXTENSIONS, type Language } from "./types.js";

const log = createLogger("sandbox");

/**
 * Resolve a binary name to an absolute path using the host's `which`.
 * Returns null on miss. Swallows errors — a missing binary is the expected
 * failure mode and should not throw at module init.
 */
export function whichSync(name: string): string | null {
  try {
    const result = Bun.spawnSync(["which", name]);
    if (result.exitCode === 0) {
      return result.stdout.toString().trim();
    }
  } catch { /* expected: binary not found */ }
  return null;
}

/**
 * Resolve interpreter paths for each supported language.
 * Results are cached — subsequent calls return the same object.
 */
export function resolveInterpreters(): Record<Language, string | null> {
  if (state.resolvedInterpreters) return state.resolvedInterpreters;

  state.resolvedInterpreters = {
    python: whichSync("python3") ?? whichSync("python"),
    bash: whichSync("bash"),
    javascript: whichSync("bun") ?? whichSync("node"),
    typescript: whichSync("bun"), // Bun runs TS natively; node cannot
  };

  for (const [lang, path] of Object.entries(state.resolvedInterpreters)) {
    if (path) {
      log.info(`Interpreter ${lang}: ${path}`);
    } else {
      log.warn(`Interpreter ${lang}: not found — language disabled`);
    }
  }

  return state.resolvedInterpreters;
}

/** Return languages that have a resolved interpreter. */
export function getAvailableLanguages(): Language[] {
  const interps = resolveInterpreters();
  return (Object.keys(interps) as Language[]).filter((l) => interps[l] !== null);
}

/** Get the file extension for a language. */
export function getExtension(language: Language): string {
  return LANGUAGE_EXTENSIONS[language];
}
