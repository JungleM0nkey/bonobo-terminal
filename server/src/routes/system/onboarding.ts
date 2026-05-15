/**
 * /api/onboarding/* routes (Phase 1 Task 7).
 *
 * POST /api/onboarding/recommend-bindings
 *   Calls recommendBindingsForHost() for a known host and returns binding
 *   suggestions shaped as { data: BindingSuggestion[] }.
 */
import { Hono } from "hono";

import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import { CAPABILITIES } from "../../services/capabilities/registry.js";
import { recommendBindingsForHost } from "../../services/onboarding/bindingRecommender.js";
import type { CurrentBindingInfo } from "../../services/onboarding/bindingRecommender.js";
import {
  detectModelGaps,
  defaultListOllamaTags,
} from "../../services/onboarding/modelGapDetector.js";
import { findPreset } from "../../config/modelPresets.js";
import { getOnboardingStore } from "../../services/onboarding/onboardingStore.js";

export const onboardingRoutes = new Hono();

function runtimeOrNull(): ReturnType<typeof getCapabilitiesRuntime> | null {
  try {
    return getCapabilitiesRuntime();
  } catch {
    return null;
  }
}

onboardingRoutes.post("/onboarding/recommend-bindings", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }

  const body = (await c.req.json().catch(() => null)) as { hostId?: unknown } | null;
  if (!body || typeof body.hostId !== "string") {
    return c.json({ error: "validation: hostId required" }, 400);
  }

  const host = rt.hosts.get(body.hostId);
  if (!host) {
    return c.json({ error: "host not found" }, 404);
  }

  // Build current binding info by describing each capability's current state.
  // The resolver exposes describeBinding(cap.id) per-capability; there is no
  // describeAllBindings() method on the Resolver interface.
  const allBindings = CAPABILITIES.map((cap) => rt.resolver.describeBinding(cap.id));
  const currentBindings: CurrentBindingInfo[] = allBindings
    .filter((b) => b.bound && b.hostId != null && b.providerId != null)
    .map((b) => ({
      capability: b.capability,
      binding: { hostId: b.hostId!, providerId: b.providerId! },
      hostLabel: b.hostLabel ?? b.hostId!,
    }));

  const suggestions = await recommendBindingsForHost(host, currentBindings);
  return c.json({ data: suggestions });
});

onboardingRoutes.post("/onboarding/model-gaps", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) return c.json({ error: "capabilities subsystem not initialized" }, 503);
  const body = (await c.req.json().catch(() => ({}))) as { hostId?: unknown };
  const hostId = typeof body.hostId === "string" ? body.hostId : undefined;

  const hosts = rt.hosts.list();
  const bindings = CAPABILITIES.map((cap) => rt.resolver.describeBinding(cap.id));
  const gaps = await detectModelGaps(
    hosts,
    bindings,
    {
      listOllamaTags: defaultListOllamaTags,
      hasLocalPreset: (capability) => {
        try {
          return findPreset(capability) != null;
        } catch {
          return false;
        }
      },
    },
    hostId ? { hostId } : {},
  );
  return c.json({ data: gaps });
});

onboardingRoutes.post("/onboarding/dismiss", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { dismissed?: unknown } | null;
  if (!body || typeof body.dismissed !== "boolean") {
    return c.json({ error: "validation: { dismissed: boolean } required" }, 400);
  }
  const store = getOnboardingStore();
  store.dismiss(body.dismissed);
  return c.json({ data: store.read() });
});

onboardingRoutes.get("/onboarding/state", (c) => {
  return c.json({ data: getOnboardingStore().read() });
});
