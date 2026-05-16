import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import {
  CapabilityUnboundError,
  CapabilityCircuitOpenError,
} from "../../../services/capabilities/errors.js";
import type {
  CapabilityProvider,
  ServiceHandle,
  CapabilityClient,
} from "../../../services/providers/types.js";
import type { CapabilityId, BindingRecord } from "../../../services/capabilities/types.js";

const sentinel = { isStubClient: true };

function makeStub(id: string): CapabilityProvider {
  return {
    id, label: id, defaultPort: 11434,
    offers: ["chat", "vision-input"],
    meta: {},
    async probe() { return null; },
    async listResources() { return []; },
    client<C extends CapabilityId>(
      _host: ServiceHandle,
      _capability: C,
      _binding: BindingRecord,
    ): CapabilityClient<C> {
      return sentinel as unknown as CapabilityClient<C>;
    },
  };
}

function freshFs(): { dir: string; hostsPath: string; bindingsPath: string; historyPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "resolver-"));
  return {
    dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

describe("resolver", () => {
  beforeEach(() => _resetProvidersForTesting());

  it("tryGetClient returns null when unbound", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(r.tryGetClient("vision")).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient throws CapabilityUnboundError when unbound", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityUnboundError);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient returns provider.client(...) when bound and breaker closed", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      registerProvider(makeStub("ollama"));
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "192.168.1.50", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama", model: "x" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(r.getClient("vision")).toBe(sentinel as unknown as import("../../../services/capabilities/contracts.js").VisionClient);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient throws CapabilityCircuitOpenError when breaker open", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      registerProvider(makeStub("ollama"));
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      let t = 0;
      const breaker = createBreaker({ now: () => t });
      for (let i = 0; i < 5; i++) { breaker.recordFailure("h1", "ollama"); t += 1000; }
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityCircuitOpenError);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ServiceHandle.getHeaders builds Authorization from plaintext bearer", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      let captured: unknown = null;
      const provider: CapabilityProvider = {
        id: "ollama", label: "ollama", defaultPort: 11434,
        offers: ["chat", "vision-input"], meta: {},
        async probe() { return null; },
        async listResources() { return []; },
        client<C extends CapabilityId>(
          handle: ServiceHandle,
          _capability: C,
          _binding: BindingRecord,
        ): CapabilityClient<C> {
          captured = handle;
          return sentinel as unknown as CapabilityClient<C>;
        },
      };
      registerProvider(provider);
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: { kind: "bearer", token: "abc" } }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      r.getClient("vision");
      const handle = captured as { baseUrl: string; getHeaders(): Record<string, string> };
      expect(handle.baseUrl).toBe("http://x:11434");
      expect(handle.getHeaders()).toEqual({ Authorization: "Bearer abc" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ServiceHandle.getHeaders reads env var lazily for bearer.tokenEnv", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      let captured: unknown = null;
      registerProvider({
        id: "ollama", label: "ollama", defaultPort: 11434,
        offers: ["chat", "vision-input"], meta: {},
        async probe() { return null; },
        async listResources() { return []; },
        client<C extends CapabilityId>(
          handle: ServiceHandle,
          _capability: C,
          _binding: BindingRecord,
        ): CapabilityClient<C> {
          captured = handle;
          return sentinel as unknown as CapabilityClient<C>;
        },
      });
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: { kind: "bearer", tokenEnv: "MY_TOKEN" } }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      r.getClient("vision");
      const handle = captured as { getHeaders(): Record<string, string> };
      process.env.MY_TOKEN = "rotated";
      expect(handle.getHeaders()).toEqual({ Authorization: "Bearer rotated" });
      delete process.env.MY_TOKEN;
      expect(handle.getHeaders()).toEqual({});
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("describeBinding reports unbound state", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      const desc = r.describeBinding("vision");
      expect(desc.bound).toBe(false);
      expect(desc.status).toBe("unbound");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
