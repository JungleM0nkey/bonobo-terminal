import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = join(__dirname, "../../data/language-map.json");

let parsed: Record<string, unknown>;
try {
  parsed = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
} catch (err) {
  throw new Error(`Failed to load language map from ${DATA_PATH}: ${err}`);
}

// Only accept dot-prefixed keys with string values (filter out $schema, __proto__, etc.)
const EXT_MAP: Record<string, string> = {};
for (const [key, value] of Object.entries(parsed)) {
  if (key.startsWith(".") && typeof value === "string") {
    EXT_MAP[key] = value;
  }
}

/**
 * Map a file extension (including the dot) to a language identifier.
 * Returns `undefined` for unknown extensions.
 */
export function extToLanguage(ext: string): string | undefined {
  return EXT_MAP[ext.toLowerCase()];
}
