import type { CapabilityId } from "./types.js";

export class CapabilityUnboundError extends Error {
  constructor(public readonly capability: CapabilityId) {
    super(`Capability "${capability}" is not bound`);
    this.name = "CapabilityUnboundError";
  }
}

export class CapabilityOfflineError extends Error {
  constructor(
    public readonly capability: CapabilityId,
    public readonly hostId: string,
  ) {
    super(`Capability "${capability}" is bound to host "${hostId}" but the host is offline`);
    this.name = "CapabilityOfflineError";
  }
}

export class CapabilityCircuitOpenError extends Error {
  constructor(
    public readonly capability: CapabilityId,
    public readonly retryAt: Date,
  ) {
    super(`Capability "${capability}" circuit breaker is open until ${retryAt.toISOString()}`);
    this.name = "CapabilityCircuitOpenError";
  }
}
