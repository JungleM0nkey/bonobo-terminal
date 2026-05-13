// Sentry-style error fingerprinting. Buckets identical-shaped events together
// so the UI can show "this happened 47 times" rather than 47 separate rows.
//
// The seed is `kind|errorMessage|first-stack-frame` — later frames are
// intentionally ignored because they often differ only in line numbers or
// async boundaries, fragmenting otherwise-identical bugs.

import { createHash } from "node:crypto";

interface FingerprintInput {
  kind: string;
  attrs: Record<string, unknown>;
}

function firstStackFrame(stack: unknown): string {
  if (typeof stack !== "string") return "";
  for (const line of stack.split("\n")) {
    const t = line.trim();
    if (t.startsWith("at ")) return t;
  }
  return "";
}

export function fingerprint(e: FingerprintInput): string {
  const errorMessage = typeof e.attrs.errorMessage === "string" ? e.attrs.errorMessage : "";
  const frame = firstStackFrame(e.attrs.stack);
  const seed = `${e.kind}|${errorMessage}|${frame}`;
  return createHash("sha256").update(seed).digest("hex").slice(0, 16);
}
