/**
 * utils/toolCallFingerprint.ts
 *
 * Stable hash of (tool name, normalized args) used by the anti-thrash
 * detector (Phase B1, 2026-05-11). Two calls produce the same fingerprint
 * when they're "redundant enough" to nudge the model away from repeating
 * itself.
 *
 * Normalizations applied to the args before hashing:
 *   - String values: trim, strip the common `2>/dev/null` / `2>&1` shell
 *     noise that varies between otherwise-identical `exec_command` invocations
 *   - Numeric args used only as caps (max_lines, head -n N) are flattened so
 *     two reads of the same file at different lengths still collide
 *   - Object keys are sorted recursively for a stable JSON shape
 *
 * Intentionally lossy: exact-match is too strict (the dump shows the model
 * varying flags between rounds), but two completely-different commands must
 * never collide.
 */

/** Keys whose values are flattened to a sentinel before hashing. These are
 *  capacity caps that don't change the *content* of the read. */
const CAPACITY_KEYS = new Set(["max_lines", "max_chars", "max_results", "max_depth"]);

/** Shell-redirection noise stripped from `exec_command` / `ssh_run` args. */
const SHELL_NOISE_RE = /\s*2>\s*(?:\/dev\/null|&1)\s*/g;

/** Head/tail/sed-style line-range argument normalizations on the same file:
 *  `head -n 50 foo` and `sed -n '1,50p' foo` are treated as a `cat foo`. */
const HEAD_TAIL_RE = /\s+\|\s+(?:head|tail|sed)(?:\s+-[a-zA-Z]+(?:\s+\S+)?)*\s*$/;
const LEADING_HEAD_TAIL_RE = /^(?:head|tail)\s+-[a-zA-Z]+\s+\S+\s+/;

function normalizeShellCommand(cmd: string): string {
  return cmd
    .replace(SHELL_NOISE_RE, " ")
    .replace(HEAD_TAIL_RE, "")
    .replace(LEADING_HEAD_TAIL_RE, "cat ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeValue(key: string, val: unknown): unknown {
  if (CAPACITY_KEYS.has(key)) return "__CAP__";
  if (typeof val === "string") {
    if (key === "command" || key === "script" || key === "cmd") {
      return normalizeShellCommand(val);
    }
    return val.trim();
  }
  if (Array.isArray(val)) {
    return val.map((item) => normalizeValue(key, item));
  }
  if (val && typeof val === "object") {
    return normalizeArgs(val as Record<string, unknown>);
  }
  return val;
}

function normalizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys = Object.keys(args).sort();
  for (const k of keys) {
    out[k.toLowerCase()] = normalizeValue(k, args[k]);
  }
  return out;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const keys = Object.keys(v as Record<string, unknown>).sort();
      const out: Record<string, unknown> = {};
      for (const k of keys) out[k] = (v as Record<string, unknown>)[k];
      return out;
    }
    return v;
  });
}

/**
 * Produce a stable fingerprint for `(name, args)`. Identical fingerprints
 * mean the two calls are considered redundant for nudge purposes.
 */
export function fingerprintToolCall(name: string, args: Record<string, unknown> | undefined | null): string {
  const safeArgs = args && typeof args === "object" ? args : {};
  const normalized = normalizeArgs(safeArgs);
  return `${name}:${stableStringify(normalized)}`;
}
