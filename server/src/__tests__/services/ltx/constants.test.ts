/**
 * getLtxSshAlias resolves the SSH alias for the video-gen bound host.
 *
 * Mirrors getLtxHost: walks bindings.get("video-gen") → hosts.get(hostId);
 * returns host.sshAlias when set, falls back to host.hostname when not,
 * and "" on any throw (runtime not initialized, binding absent, host gone).
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";

import { getLtxSshAlias } from "../../../services/ltx/constants.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";

let dir: string;

function buildRuntime(opts: {
  hostId: string;
  hostname: string;
  sshAlias?: string;
}): CapabilitiesRuntime {
  const hosts = createHostStore(join(dir, "hosts.json"));
  const history = createBindingHistory(join(dir, "history.json"));
  const bindings = createBindingStore({
    bindingsPath: join(dir, "bindings.json"),
    history,
  });
  hosts.upsert({
    id: opts.hostId,
    label: opts.hostId,
    hostname: opts.hostname,
    sshAlias: opts.sshAlias,
    createdAt: "1",
    services: [],
  });
  bindings.set("video-gen", { hostId: opts.hostId, providerId: "comfyui" });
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
  dir = mkdtempSync(join(tmpdir(), "ltx-constants-"));
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("getLtxSshAlias", () => {
  it("returns the sshAlias when set on the bound host", () => {
    buildRuntime({ hostId: "melmbox", hostname: "192.168.30.50", sshAlias: "melmbox" });
    expect(getLtxSshAlias()).toBe("melmbox");
  });

  it("falls back to hostname when sshAlias is undefined", () => {
    buildRuntime({ hostId: "melmbox", hostname: "192.168.30.50" });
    expect(getLtxSshAlias()).toBe("192.168.30.50");
  });

  it("returns \"\" when capabilities runtime is not initialized", () => {
    _setCapabilitiesRuntimeForTesting(null);
    expect(getLtxSshAlias()).toBe("");
  });

  it("returns \"\" when video-gen is unbound", () => {
    // Build a runtime with a host but no video-gen binding
    const hosts = createHostStore(join(dir, "hosts.json"));
    const history = createBindingHistory(join(dir, "history.json"));
    const bindings = createBindingStore({
      bindingsPath: join(dir, "bindings.json"),
      history,
    });
    hosts.upsert({
      id: "melmbox",
      label: "melmbox",
      hostname: "192.168.30.50",
      createdAt: "1",
      services: [],
    });
    const breaker = createBreaker({ now: () => 0 });
    const resolver = createResolver({ hosts, bindings, breaker });
    _setCapabilitiesRuntimeForTesting({
      resolver,
      hosts,
      bindings,
      hostHealthEmitter: new EventEmitter(),
      circuitStateEmitter: new EventEmitter(),
      monitor: null,
    });
    expect(getLtxSshAlias()).toBe("");
  });
});
