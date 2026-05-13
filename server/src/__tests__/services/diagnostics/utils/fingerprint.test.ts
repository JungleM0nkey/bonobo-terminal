import { describe, it, expect } from "bun:test";
import { fingerprint } from "../../../../services/diagnostics/utils/fingerprint.js";

describe("fingerprint", () => {
  it("is stable for identical inputs", () => {
    const a = fingerprint({ kind: "llama.crash", attrs: { exitCode: 134 } });
    const b = fingerprint({ kind: "llama.crash", attrs: { exitCode: 134 } });
    expect(a).toBe(b);
  });

  it("varies on kind", () => {
    const a = fingerprint({ kind: "llama.crash", attrs: { exitCode: 134 } });
    const b = fingerprint({ kind: "process.uncaught", attrs: { exitCode: 134 } });
    expect(a).not.toBe(b);
  });

  it("uses the first stack frame, ignoring later frames", () => {
    const a = fingerprint({
      kind: "process.uncaught",
      attrs: { errorMessage: "boom", stack: "Error: boom\n  at foo:1:1\n  at bar:2:2" },
    });
    const b = fingerprint({
      kind: "process.uncaught",
      attrs: { errorMessage: "boom", stack: "Error: boom\n  at foo:1:1\n  at qux:9:9" },
    });
    expect(a).toBe(b);
  });

  it("returns a 16-char hex string", () => {
    expect(fingerprint({ kind: "x", attrs: {} })).toMatch(/^[0-9a-f]{16}$/);
  });
});
