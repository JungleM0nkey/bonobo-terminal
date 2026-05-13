// Strips secrets from event payloads before they hit SQLite or the OTLP
// exporter. Reads `server/data/diagnostics-redaction.json` so the policy is
// reviewable and editable without rebuilding.
//
// Strategy:
//   1. Strip configured KEYS (case-insensitive): the entire value is masked.
//   2. Apply STRIPPATTERNS as regex replacements inside string values.
//   3. If a string contains any STRIPPATHFRAGMENT, the whole string is masked.
//   4. Truncate strings longer than `stringMax` (the budget kept in the redacted output).
//
// Invalid regex patterns are tolerated — a warn log is emitted and the
// remaining patterns are still applied. This avoids a single typo in the
// policy file taking the diagnostics pipeline down.

import { createLogger } from "../../utils/logger.js";

const log = createLogger("diagnostics-redactor");

export interface RedactionPolicy {
  stripKeys: string[];
  stripPatterns: string[];
  stripPathFragments: string[];
  truncate: { stringMax: number; stackFramesMax: number };
}

export type Redactor = (input: Record<string, unknown>) => Record<string, unknown>;

const REDACTED = "[REDACTED]";

function compilePatterns(patterns: string[]): RegExp[] {
  const out: RegExp[] = [];
  for (const p of patterns) {
    try {
      out.push(new RegExp(p, "g"));
    } catch (err) {
      log.warn(`invalid redaction pattern ${JSON.stringify(p)}: ${(err as Error).message}`);
    }
  }
  return out;
}

export function createRedactor(policy: RedactionPolicy): Redactor {
  const keySet = new Set(policy.stripKeys.map((k) => k.toLowerCase()));
  const patterns = compilePatterns(policy.stripPatterns);
  const pathFrags = policy.stripPathFragments;
  const { stringMax } = policy.truncate;

  function redactString(s: string): string {
    let out = s;
    for (const re of patterns) out = out.replace(re, REDACTED);
    for (const frag of pathFrags) {
      if (out.includes(frag)) out = REDACTED;
    }
    if (out.length > stringMax) {
      // Reserve 20 chars for the " [truncated Nch]" suffix so total length
      // stays close to stringMax. Covers up to 99M-char truncations.
      const sliceLen = Math.max(0, stringMax - 20);
      out = `${out.slice(0, sliceLen)} [truncated ${out.length - sliceLen}ch]`;
    }
    return out;
  }

  function redactValue(value: unknown): unknown {
    if (value == null) return value;
    if (typeof value === "string") return redactString(value);
    if (Array.isArray(value)) return value.map(redactValue);
    if (typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (keySet.has(k.toLowerCase())) {
          out[k] = REDACTED;
        } else {
          out[k] = redactValue(v);
        }
      }
      return out;
    }
    return value;
  }

  return (input) => redactValue(input) as Record<string, unknown>;
}

export async function loadPolicy(path: string): Promise<RedactionPolicy> {
  const text = await Bun.file(path).text();
  return JSON.parse(text) as RedactionPolicy;
}
