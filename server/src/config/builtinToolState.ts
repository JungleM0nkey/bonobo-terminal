// In-memory cache for the disabled-tools set. Read on the hot router path.
// Invalidated on every PUT /api/toolbox/builtin-tools.
//
// Semantic: builtin-tools.json's `builtinTools` array is the EXPLICIT DISABLED LIST.
// Empty = all tools enabled (current production state).

import { join } from "node:path";
import { loadJson } from "../utils/jsonFileStore.js";
import { SERVER_DATA_DIR } from "./paths.js";

const BUILTIN_TOOLS_PATH = join(SERVER_DATA_DIR, "builtin-tools.json");

let disabledCache: Set<string> | null = null;

export function getDisabledTools(): Set<string> {
  if (!disabledCache) reloadDisabledTools();
  return disabledCache!;
}

export function reloadDisabledTools(): void {
  const data = loadJson<{ builtinTools: string[] }>(BUILTIN_TOOLS_PATH, { builtinTools: [] });
  disabledCache = new Set(data.builtinTools);
}

/** TEST-ONLY. Reset the module-global cache between test cases. */
export function __resetDisabledCacheForTests(): void {
  disabledCache = null;
}
