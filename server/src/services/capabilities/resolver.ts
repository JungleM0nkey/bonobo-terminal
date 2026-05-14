import type { CapabilityId, BindingDescription } from "./types.js";
import type {
  CapabilityClient,
  CapabilityProvider,
  ServiceHandle,
} from "../providers/types.js";
import { getProvider } from "../providers/registry.js";
import type { HostStore } from "../hosts/hostStore.js";
import type { BindingStore } from "../hosts/bindingStore.js";
import type { Breaker } from "./breaker.js";
import {
  CapabilityUnboundError,
  CapabilityOfflineError,
  CapabilityCircuitOpenError,
} from "./errors.js";

export interface Resolver {
  getClient<C extends CapabilityId>(capability: C): CapabilityClient<C>;
  tryGetClient<C extends CapabilityId>(capability: C): CapabilityClient<C> | null;
  describeBinding(capability: CapabilityId): BindingDescription;
}

export interface ResolverOptions {
  hosts: HostStore;
  bindings: BindingStore;
  breaker: Breaker;
}

function buildHandle(
  hostId: string,
  hostname: string,
  port: number,
  auth: import("../providers/types.js").AuthSpec,
): ServiceHandle {
  const baseUrl = `http://${hostname}:${port}`;
  return {
    hostId,
    hostname,
    port,
    auth,
    baseUrl,
    getHeaders() {
      if (!auth) return {};
      switch (auth.kind) {
        case "bearer": {
          const token = "token" in auth ? auth.token : process.env[auth.tokenEnv];
          return token ? { Authorization: `Bearer ${token}` } : {};
        }
        case "header": {
          const value = "value" in auth ? auth.value : process.env[auth.valueEnv];
          return value ? { [auth.name]: value } : {};
        }
      }
    },
  };
}

export function createResolver(opts: ResolverOptions): Resolver {
  function resolveProvider(capability: CapabilityId, throwOnMissing: true): {
    provider: CapabilityProvider;
    handle: ServiceHandle;
    binding: NonNullable<ReturnType<BindingStore["get"]>>;
  };
  function resolveProvider(capability: CapabilityId, throwOnMissing: false): {
    provider: CapabilityProvider;
    handle: ServiceHandle;
    binding: NonNullable<ReturnType<BindingStore["get"]>>;
  } | null;
  function resolveProvider(capability: CapabilityId, throwOnMissing: boolean) {
    const binding = opts.bindings.get(capability);
    if (!binding) {
      if (throwOnMissing) throw new CapabilityUnboundError(capability);
      return null;
    }
    const host = opts.hosts.get(binding.hostId);
    if (!host) {
      if (throwOnMissing) throw new CapabilityOfflineError(capability, binding.hostId);
      return null;
    }
    const service = host.services.find((s) => s.providerId === binding.providerId && s.enabled);
    if (!service) {
      if (throwOnMissing) throw new CapabilityOfflineError(capability, binding.hostId);
      return null;
    }
    const provider = getProvider(binding.providerId);
    if (!provider) {
      if (throwOnMissing) throw new CapabilityOfflineError(capability, binding.hostId);
      return null;
    }
    const breakerState = opts.breaker.state(binding.hostId, binding.providerId);
    if (breakerState === "open") {
      if (throwOnMissing) {
        const retry = opts.breaker.retryAt(binding.hostId, binding.providerId) ?? new Date();
        throw new CapabilityCircuitOpenError(capability, retry);
      }
      return null;
    }
    const handle = buildHandle(host.id, host.hostname, service.port, service.auth);
    return { provider, handle, binding };
  }

  return {
    getClient<C extends CapabilityId>(capability: C): CapabilityClient<C> {
      const { provider, handle, binding } = resolveProvider(capability, true);
      return provider.client(handle, capability, binding);
    },
    tryGetClient<C extends CapabilityId>(capability: C): CapabilityClient<C> | null {
      const r = resolveProvider(capability, false);
      if (!r) return null;
      return r.provider.client(r.handle, capability, r.binding);
    },
    describeBinding(capability) {
      const binding = opts.bindings.get(capability);
      if (!binding) return { capability, bound: false, status: "unbound" };
      const host = opts.hosts.get(binding.hostId);
      if (!host) return { capability, bound: true, hostId: binding.hostId, providerId: binding.providerId, model: binding.model, status: "offline" };
      // Intentional: unlike resolveProvider, we DON'T filter by service.enabled here
      // so a disabled service still surfaces as "offline" instead of being treated
      // as if the binding referenced a missing provider.
      const service = host.services.find((s) => s.providerId === binding.providerId);
      const breakerState = opts.breaker.state(binding.hostId, binding.providerId);
      let status: BindingDescription["status"] = "online";
      if (breakerState === "open") status = "circuit-open";
      else if (!service?.enabled) status = "offline";
      else if (service.lastProbe && !service.lastProbe.ok) status = "offline";
      return {
        capability, bound: true,
        hostId: binding.hostId, hostLabel: host.label,
        providerId: binding.providerId, model: binding.model,
        status,
        lastProbeAt: service?.lastProbe?.at,
      };
    },
  };
}
