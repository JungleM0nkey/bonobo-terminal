import { Hono } from "hono";
import { randomUUID } from "node:crypto";

import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import { probeHost } from "../../services/hosts/hostProbeService.js";
import { listProviders } from "../../services/providers/registry.js";
import type {
  Host,
  HostService,
} from "../../services/hosts/types.js";
import type { CapabilityId } from "../../services/capabilities/types.js";

/**
 * /api/hosts CRUD + probe surface (Phase D PD-3).
 *
 * Consumed by the Add Host wizard and the Hosts settings tab:
 *   - GET    /api/hosts           list all hosts
 *   - POST   /api/hosts           create a host draft (server-assigned id)
 *   - POST   /api/hosts/probe     probe a draft without persisting
 *   - PATCH  /api/hosts/:id       partial update (label / services / auth)
 *   - DELETE /api/hosts/:id       remove host and cascade-unbind any
 *                                 capability bindings that referenced it
 *
 * Returns 503 if the capabilities runtime is not initialized (e.g. boot
 * gate didn't fire). 400 on validation failures. 404 on unknown ids.
 */

export const hostRoutes = new Hono();

function runtimeOrNull(): ReturnType<typeof getCapabilitiesRuntime> | null {
  try {
    return getCapabilitiesRuntime();
  } catch {
    return null;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeServices(input: unknown): HostService[] | null {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return null;
  const out: HostService[] = [];
  for (const raw of input) {
    if (!isObject(raw)) return null;
    if (typeof raw.providerId !== "string" || typeof raw.port !== "number") {
      return null;
    }
    out.push({
      providerId: raw.providerId,
      port: raw.port,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      auth: (raw.auth ?? null) as HostService["auth"],
      ...(isObject(raw.lastProbe) ? { lastProbe: raw.lastProbe as unknown as HostService["lastProbe"] } : {}),
    });
  }
  return out;
}

hostRoutes.get("/hosts", (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  return c.json({ hosts: rt.hosts.list() });
});

hostRoutes.post("/hosts", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const body = (await c.req.json().catch(() => null)) as unknown;
  if (!isObject(body)) {
    return c.json({ error: "validation: body must be a JSON object" }, 400);
  }
  if (typeof body.label !== "string" || body.label.length === 0) {
    return c.json({ error: "validation: label (non-empty string) required" }, 400);
  }
  if (typeof body.hostname !== "string" || body.hostname.length === 0) {
    return c.json({ error: "validation: hostname (non-empty string) required" }, 400);
  }
  const services = normalizeServices(body.services);
  if (services === null) {
    return c.json(
      { error: "validation: services must be an array of {providerId, port}" },
      400,
    );
  }

  const host: Host = {
    id: `host_${randomUUID().slice(0, 8)}`,
    label: body.label,
    hostname: body.hostname,
    createdAt: new Date().toISOString(),
    bootstrappedFromEnv:
      typeof body.bootstrappedFromEnv === "boolean"
        ? body.bootstrappedFromEnv
        : false,
    services,
  };
  rt.hosts.upsert(host);
  return c.json({ host });
});

hostRoutes.post("/hosts/probe", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const body = (await c.req.json().catch(() => null)) as unknown;
  if (!isObject(body) || !isObject(body.host)) {
    return c.json({ error: "validation: { host: Host } required" }, 400);
  }
  const draft = body.host as Partial<Host>;
  if (
    typeof draft.hostname !== "string" ||
    !Array.isArray(draft.services)
  ) {
    return c.json(
      { error: "validation: host must have hostname and services[]" },
      400,
    );
  }
  const services = normalizeServices(draft.services);
  if (services === null) {
    return c.json(
      { error: "validation: services must be an array of {providerId, port}" },
      400,
    );
  }
  const probeTarget: Host = {
    id: typeof draft.id === "string" ? draft.id : "draft",
    label: typeof draft.label === "string" ? draft.label : "draft",
    hostname: draft.hostname,
    createdAt:
      typeof draft.createdAt === "string"
        ? draft.createdAt
        : new Date().toISOString(),
    bootstrappedFromEnv: draft.bootstrappedFromEnv ?? false,
    services,
  };
  const results = await probeHost(probeTarget, new AbortController().signal);
  return c.json({ results });
});

/**
 * POST /api/hosts/probe-all
 *
 * Fan-out probe across ALL registered providers using a caller-supplied
 * hostname. Constructs a draft Host with one service per provider (on its
 * default port) and delegates to the same `probeHost` pipeline as /probe.
 *
 * Body: { hostname: string }
 * Response: { results: ServiceProbeResult[] }
 */
hostRoutes.post("/hosts/probe-all", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const body = (await c.req.json().catch(() => null)) as unknown;
  if (
    !isObject(body) ||
    typeof body.hostname !== "string" ||
    body.hostname.length === 0
  ) {
    return c.json(
      { error: "validation: hostname (non-empty string) required" },
      400,
    );
  }
  const hostname = body.hostname;
  const services: HostService[] = listProviders().map((p) => ({
    providerId: p.id,
    port: p.defaultPort,
    enabled: true,
    auth: null,
  }));
  const draft: Host = {
    id: "draft",
    label: hostname,
    hostname,
    createdAt: new Date().toISOString(),
    bootstrappedFromEnv: false,
    services,
  };
  const results = await probeHost(draft, new AbortController().signal);
  return c.json({ results });
});

hostRoutes.patch("/hosts/:id", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const id = c.req.param("id");
  const existing = rt.hosts.get(id);
  if (!existing) {
    return c.json({ error: "host not found" }, 404);
  }
  const patch = (await c.req.json().catch(() => null)) as unknown;
  if (!isObject(patch)) {
    return c.json({ error: "validation: body must be a JSON object" }, 400);
  }
  const next: Host = { ...existing };
  if (patch.label !== undefined) {
    if (typeof patch.label !== "string" || patch.label.length === 0) {
      return c.json({ error: "validation: label must be a non-empty string" }, 400);
    }
    next.label = patch.label;
  }
  if (patch.services !== undefined) {
    const services = normalizeServices(patch.services);
    if (services === null) {
      return c.json(
        { error: "validation: services must be an array of {providerId, port}" },
        400,
      );
    }
    next.services = services;
  }
  if (patch.hostname !== undefined) {
    if (typeof patch.hostname !== "string" || patch.hostname.length === 0) {
      return c.json({ error: "validation: hostname must be a non-empty string" }, 400);
    }
    next.hostname = patch.hostname;
  }
  rt.hosts.upsert(next);
  return c.json({ host: next });
});

hostRoutes.delete("/hosts/:id", (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const id = c.req.param("id");
  if (!rt.hosts.get(id)) {
    return c.json({ error: "host not found" }, 404);
  }

  // Cascade-unbind: any capability binding that referenced this host
  // becomes orphaned, which the resolver surfaces as CapabilityOfflineError.
  // Pre-delete them and return the list so the UI can toast "X capabilities
  // are now unbound".
  const unboundCapabilities: CapabilityId[] = [];
  const all = rt.bindings.getAll();
  for (const [cap, binding] of Object.entries(all)) {
    if (binding && binding.hostId === id) {
      rt.bindings.delete(cap as CapabilityId);
      unboundCapabilities.push(cap as CapabilityId);
    }
  }

  rt.hosts.delete(id);
  return c.json({ deletedHostId: id, unboundCapabilities });
});
