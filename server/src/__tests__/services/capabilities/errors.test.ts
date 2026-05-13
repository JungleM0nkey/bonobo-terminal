import { describe, it, expect } from "bun:test";
import {
  CapabilityUnboundError,
  CapabilityOfflineError,
  CapabilityCircuitOpenError,
} from "../../../services/capabilities/errors.js";

describe("capability errors", () => {
  it("CapabilityUnboundError carries the capability id", () => {
    const e = new CapabilityUnboundError("vision");
    expect(e.capability).toBe("vision");
    expect(e.message).toContain("vision");
    expect(e).toBeInstanceOf(Error);
  });

  it("CapabilityOfflineError carries capability + hostId", () => {
    const e = new CapabilityOfflineError("embed", "host_01");
    expect(e.capability).toBe("embed");
    expect(e.hostId).toBe("host_01");
  });

  it("CapabilityCircuitOpenError carries retryAt", () => {
    const at = new Date("2026-05-13T10:00:00Z");
    const e = new CapabilityCircuitOpenError("vector-store", at);
    expect(e.retryAt).toBe(at);
    expect(e.capability).toBe("vector-store");
  });
});
