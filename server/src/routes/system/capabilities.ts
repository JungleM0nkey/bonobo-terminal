import { Hono } from "hono";

import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import {
  CAPABILITIES,
  getCapability,
} from "../../services/capabilities/registry.js";
import { getProvider, listProviders } from "../../services/providers/registry.js";
import type { CapabilityId } from "../../services/capabilities/types.js";

/**
 * /api/capabilities routes (Phase D PD-4).
 *
 * Consumed by the Capabilities settings tab:
 *   - GET    /api/capabilities             list all capabilities + binding status
 *   - PUT    /api/capabilities/:id/binding bind a capability to a host+provider
 *   - DELETE /api/capabilities/:id/binding clear the binding (idempotent)
 *
 * The PUT validator enforces the compatibility invariant — a binding is only
 * accepted when `provider.offers ⊇ capability.requires`. This keeps the
 * operator from binding (e.g.) ollama to a capability that needs a feature
 * ollama doesn't advertise (vector-search, video-gen, ...).
 *
 * Returns 503 when the capabilities runtime is not initialized (boot gate
 * didn't fire). 400 on validation failures. 404 on unknown capability ids.
 */

export const capabilityRoutes = new Hono();

function runtimeOrNull(): ReturnType<typeof getCapabilitiesRuntime> | null {
  try {
    return getCapabilitiesRuntime();
  } catch {
    return null;
  }
}

function isValidCapability(id: string): id is CapabilityId {
  return CAPABILITIES.some((c) => c.id === id);
}

/**
 * Static registry — capability + provider metadata (label, description, iconKey).
 * Consumed by onboarding (`BindStep`) and the Capabilities settings tab so they
 * can render icons + human-readable copy instead of raw IDs. No runtime
 * dependency: returns even when the capabilities subsystem isn't initialised,
 * since it's pure metadata.
 */
capabilityRoutes.get("/capabilities/registry", (c) => {
  return c.json({
    capabilities: CAPABILITIES.map((cap) => ({
      id: cap.id,
      label: cap.label,
      description: cap.description,
      iconKey: cap.iconKey,
      optional: cap.optional ?? false,
    })),
    providers: listProviders().map((p) => ({
      id: p.id,
      label: p.label,
      defaultPort: p.defaultPort,
      iconKey: p.meta.iconKey,
      description: p.meta.description,
      docsUrl: p.meta.docsUrl,
    })),
  });
});

capabilityRoutes.get("/capabilities", (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const capabilities = CAPABILITIES.map((cap) =>
    rt.resolver.describeBinding(cap.id),
  );
  return c.json({ capabilities });
});

capabilityRoutes.put("/capabilities/:id/binding", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const id = c.req.param("id");
  if (!isValidCapability(id)) {
    return c.json({ error: "unknown capability" }, 404);
  }

  const body = (await c.req
    .json<{ hostId?: unknown; providerId?: unknown; model?: unknown }>()
    .catch(() => null)) as
    | { hostId?: unknown; providerId?: unknown; model?: unknown }
    | null;
  if (!body || typeof body.hostId !== "string" || typeof body.providerId !== "string") {
    return c.json(
      { error: "validation: hostId and providerId required" },
      400,
    );
  }

  if (!rt.hosts.get(body.hostId)) {
    return c.json({ error: "host not found" }, 400);
  }
  const provider = getProvider(body.providerId);
  if (!provider) {
    return c.json({ error: "provider not registered" }, 400);
  }

  // Compatibility check: provider.offers must be a superset of cap.requires.
  const cap = getCapability(id);
  if (cap) {
    const offered = new Set(provider.offers);
    const missing = cap.requires.filter((r) => !offered.has(r));
    if (missing.length > 0) {
      return c.json(
        {
          error: `provider incompatible with capability (missing offers: ${missing.join(", ")})`,
        },
        400,
      );
    }
  }

  const binding = {
    hostId: body.hostId,
    providerId: body.providerId,
    ...(typeof body.model === "string" ? { model: body.model } : {}),
  };
  rt.bindings.set(id, binding);
  return c.json({ binding, capability: id });
});

capabilityRoutes.delete("/capabilities/:id/binding", (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const id = c.req.param("id");
  if (!isValidCapability(id)) {
    return c.json({ error: "unknown capability" }, 404);
  }
  rt.bindings.delete(id);
  return c.json({ capability: id });
});
