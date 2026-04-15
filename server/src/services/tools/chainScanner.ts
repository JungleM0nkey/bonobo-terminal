export interface ScanResult {
  safe: boolean;
  violations: string[];
}

/**
 * Patterns banned from model-generated chain code.
 *
 * The upfront approval gate (user sees the code before it runs) is the primary
 * safety layer. This scan closes obvious escape hatches: host process access,
 * network bypass (fetch), dynamic module loading, and prototype pollution.
 */
const BANNED: Array<{ label: string; pattern: RegExp }> = [
  { label: "globalThis",      pattern: /\bglobalThis\b/ },
  { label: "process",         pattern: /\bprocess\b/ },
  { label: "require",         pattern: /\brequire\s*\(/ },
  { label: "dynamic import",  pattern: /\bimport\s*\(/ },
  { label: "fetch",           pattern: /\bfetch\s*\(/ },
  { label: "Bun",             pattern: /\bBun\b/ },
  { label: "__proto__",       pattern: /__proto__/ },
  { label: "prototype chain", pattern: /\.constructor\s*\[/ },
];

export function scanCode(code: string): ScanResult {
  const violations: string[] = [];
  for (const { label, pattern } of BANNED) {
    if (pattern.test(code)) {
      violations.push(label);
    }
  }
  return { safe: violations.length === 0, violations };
}
