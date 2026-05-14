/**
 * resolveCapabilityBaseUrl helper tests.
 *
 * Builds an in-memory capabilities runtime and installs it via
 * `_setCapabilitiesRuntimeForTesting`, then walks the four null paths and
 * the happy path.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";

import { resolveCapabilityBaseUrl } from "../../../services/capabilities/resolveUrl.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import type { CapabilityId } from "../../../services/capabilities/types.js";

let dir: string;

interface BuildOpts {
  hosts?: Array<{
    id: string;
    hostname: string;
    services: Array<{ providerId: string; port: number }>;
  }>;
  bindings?: Array<{
    capability: CapabilityId;
    hostId: string;
    providerId: string;
  }>;
}

function buildRuntime(opts: BuildOpts): CapabilitiesRuntime {
  const hosts = createHostStore(join(dir, "hosts.json"));
  const history = createBindingHistory(join(dir, "history.json"));
  const bindings = createBindingStore({
    bindingsPath: join(dir, "bindings.json"),
    history,
  });
  for (const h of opts.hosts ?? []) {
    hosts.upsert({
      id: h.id,
      label: h.id,
      hostname: h.hostname,
      createdAt: "1",
      services: h.services.map((s) => ({
        providerId: s.providerId,
        port: s.port,
        enabled: true,
        auth: null,
      })),
    });
  }
  for (const b of opts.bindings ?? []) {
    bindings.set(b.capability, { hostId: b.hostId, providerId: b.providerId });
  }
  const breaker = createBreaker({ now: () => 0 });
  const resolver = createResolver({ hosts, bindings, breaker });
  const runtime: CapabilitiesRuntime = {
    resolver,
    hosts,
    bindings,
    hostHealthEmitter: new EventEmitter(),
    circuitStateEmitter: new EventEmitter(),
    monitor: null,
  };
  _setCapabilitiesRuntimeForTesting(runtime);
  return runtime;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "resolveurl-"));
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("resolveCapabilityBaseUrl", () => {
  it("returns null when runtime is not initialized", () => {
    _setCapabilitiesRuntimeForTesting(null);
    expect(resolveCapabilityBaseUrl("vector-store")).toBeNull();
  });

  it("returns null when capability is unbound", () => {
    buildRuntime({ hosts: [], bindings: [] });
    expect(resolveCapabilityBaseUrl("vector-store")).toBeNull();
  });

  it("returns null when bound host doesn't exist", () => {
    buildRuntime({
      hosts: [],
      bindings: [
        { capability: "vector-store", hostId: "h-missing", providerId: "qdrant" },
      ],
    });
    expect(resolveCapabilityBaseUrl("vector-store")).toBeNull();
  });

  it("returns null when provider has no matching service on host", () => {
    buildRuntime({
      hosts: [
        {
          id: "h1",
          hostname: "nas",
          services: [{ providerId: "qdrant", port: 6333 }],
        },
      ],
      bindings: [
        { capability: "vector-store", hostId: "h1", providerId: "openai-compat" },
      ],
    });
    expect(resolveCapabilityBaseUrl("vector-store")).toBeNull();
  });

  it("returns http://hostname:port when fully bound", () => {
    buildRuntime({
      hosts: [
        {
          id: "h1",
          hostname: "nas",
          services: [{ providerId: "qdrant", port: 6333 }],
        },
      ],
      bindings: [
        { capability: "vector-store", hostId: "h1", providerId: "qdrant" },
      ],
    });
    expect(resolveCapabilityBaseUrl("vector-store")).toBe("http://nas:6333");
  });
});
