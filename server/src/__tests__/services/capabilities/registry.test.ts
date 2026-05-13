import { describe, it, expect } from "bun:test";
import { CAPABILITIES, getCapability } from "../../../services/capabilities/registry.js";

describe("capability registry", () => {
  it("contains all 10 capabilities", () => {
    const ids = CAPABILITIES.map((c) => c.id).sort();
    expect(ids).toEqual([
      "embed",
      "media-download",
      "research",
      "search-index",
      "summarize",
      "summarize.fast",
      "vector-store",
      "video-gen",
      "vision",
      "web-fetch",
    ]);
  });

  it("each capability has a positive SLO and at least one require", () => {
    for (const cap of CAPABILITIES) {
      expect(cap.slo.probeMs).toBeGreaterThan(0);
      expect(cap.slo.requestMs).toBeGreaterThan(0);
      expect(cap.slo.freshnessMs).toBeGreaterThan(0);
      expect(cap.requires.length).toBeGreaterThan(0);
    }
  });

  it("getCapability returns the def for a known id", () => {
    expect(getCapability("vision")?.id).toBe("vision");
  });

  it("getCapability returns undefined for an unknown id", () => {
    // @ts-expect-error — testing runtime guard
    expect(getCapability("nope")).toBeUndefined();
  });

  it("summarize.fast is marked optional", () => {
    expect(getCapability("summarize.fast")?.optional).toBe(true);
  });
});
