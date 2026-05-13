import { describe, it, expect } from "bun:test";
import { ulid } from "../../../../services/diagnostics/utils/ulid.js";

describe("ulid", () => {
  it("returns a 26-char Crockford base32 string", () => {
    const id = ulid();
    expect(id).toHaveLength(26);
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("is monotonic when called with the same timestamp", () => {
    const t = 1715501230000;
    const a = ulid(t);
    const b = ulid(t);
    const c = ulid(t);
    expect(a < b).toBe(true);
    expect(b < c).toBe(true);
  });

  it("sorts lexicographically by timestamp", () => {
    const early = ulid(1715501230000);
    const later = ulid(1715501231000);
    expect(early < later).toBe(true);
  });
});
