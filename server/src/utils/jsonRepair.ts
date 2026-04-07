/**
 * JSON repair utility — extracted from streamInterceptor.ts.
 *
 * Attempts to repair truncated JSON from incomplete LLM tool call arguments.
 *
 * Common patterns from local models (Qwen, etc.):
 * - `{"command":"ls -la ~`  -> close the string and object
 * - `{"command":"ls -la ~"` -> close the object
 * - `{`                     -> not enough to repair, return null
 */
export function repairJson(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;

  // Too little to work with
  if (trimmed.length <= 1) return null;

  // Count open braces/brackets
  let braces = 0;
  let brackets = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) { escaped = false; continue; }
    if (ch === "\\") { escaped = true; continue; }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === "{") braces++;
      else if (ch === "}") braces--;
      else if (ch === "[") brackets++;
      else if (ch === "]") brackets--;
    }
  }

  if (braces <= 0 && brackets <= 0) return null; // already balanced or weird

  // Build repair suffix — close brackets before braces (inner to outer)
  let suffix = "";
  if (inString) suffix += '"'; // close unclosed string
  for (let i = 0; i < brackets; i++) suffix += "]";
  for (let i = 0; i < braces; i++) suffix += "}";

  const repaired = trimmed + suffix;
  // Validate it actually parses
  try {
    JSON.parse(repaired);
    return repaired;
  } catch {
    return null;
  }
}
