/**
 * mcpAnnotationTier — pure resolver tests.
 *
 * Trust semantics (per spec §4.4):
 *   - destructiveHint:true → ALWAYS escalates to "destructive" (regardless of trust).
 *   - readOnlyHint:true → only HONORED when trusted.
 *   - idempotentHint, openWorldHint → no tier signal.
 */
import { describe, it, expect } from "bun:test";
import { mcpAnnotationTier } from "../../../services/mcp/mcpAnnotationTier.js";
import type { ToolAnnotations } from "../../../types/index.js";

describe("mcpAnnotationTier", () => {
  it("returns undefined for missing annotations", () => {
    expect(mcpAnnotationTier(undefined, true)).toBeUndefined();
    expect(mcpAnnotationTier(undefined, false)).toBeUndefined();
  });

  it("returns undefined when trusted server has only idempotentHint or openWorldHint", () => {
    expect(mcpAnnotationTier({ idempotentHint: true }, true)).toBeUndefined();
    expect(mcpAnnotationTier({ openWorldHint: true }, true)).toBeUndefined();
    expect(mcpAnnotationTier({ idempotentHint: true, openWorldHint: true }, true)).toBeUndefined();
  });

  it("ignores readOnlyHint:true from untrusted server", () => {
    const annotations: ToolAnnotations = { readOnlyHint: true };
    expect(mcpAnnotationTier(annotations, false)).toBeUndefined();
  });

  it("honors readOnlyHint:true from trusted server", () => {
    const annotations: ToolAnnotations = { readOnlyHint: true };
    expect(mcpAnnotationTier(annotations, true)).toBe("read");
  });

  it("honors destructiveHint:true from untrusted server (escalation always)", () => {
    const annotations: ToolAnnotations = { destructiveHint: true };
    expect(mcpAnnotationTier(annotations, false)).toBe("destructive");
  });

  it("honors destructiveHint:true from trusted server", () => {
    const annotations: ToolAnnotations = { destructiveHint: true };
    expect(mcpAnnotationTier(annotations, true)).toBe("destructive");
  });

  it("destructive takes precedence over readOnly when both somehow set", () => {
    const annotations: ToolAnnotations = { readOnlyHint: true, destructiveHint: true };
    expect(mcpAnnotationTier(annotations, true)).toBe("destructive");
    expect(mcpAnnotationTier(annotations, false)).toBe("destructive");
  });

  it("ignores hints set explicitly to false (only true triggers an override)", () => {
    expect(mcpAnnotationTier({ readOnlyHint: false }, true)).toBeUndefined();
    expect(mcpAnnotationTier({ destructiveHint: false }, true)).toBeUndefined();
  });
});
