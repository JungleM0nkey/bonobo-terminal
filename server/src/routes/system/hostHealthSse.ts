/**
 * SSE channels for host health + circuit breaker transitions (Phase D PD-5).
 *
 * Two endpoints, both gated by the standard /api auth middleware:
 *
 *   GET /api/system/host-health   — emits the current host list as a
 *     `snapshot` frame, then forwards every `transition` event from the
 *     background `hostHealthMonitor` as a `host-health` frame.
 *
 *   GET /api/system/circuit-state — forwards every breaker transition (as
 *     deduped by `lastEmittedState` in `services/capabilities/breaker.ts`)
 *     as a `circuit-state` frame. No initial snapshot — the breaker is
 *     transient state derived from request flow, not a persisted store.
 *
 * Both return 503 if the capabilities subsystem isn't initialized on this
 * boot. As of Phase G init always runs, so the 503 path only fires for
 * tests that explicitly reset the runtime.
 */
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  getCapabilitiesRuntime,
  type CapabilitiesRuntime,
  type CircuitStateTransition,
} from "../../bootstrap/initCapabilities.js";
import type { HostHealthTransition } from "../../services/hosts/index.js";

function runtimeOrNull(): CapabilitiesRuntime | null {
  try {
    return getCapabilitiesRuntime();
  } catch {
    return null;
  }
}

export const hostHealthSseRoutes = new Hono();

hostHealthSseRoutes.get("/system/host-health", (c) => {
  const rt = runtimeOrNull();
  if (!rt) return c.json({ error: "capabilities subsystem not initialized" }, 503);

  return streamSSE(c, async (stream) => {
    let aborted = false;
    const safeWrite = async (event: string, payload: unknown): Promise<void> => {
      if (aborted) return;
      try {
        await stream.writeSSE({ event, data: JSON.stringify(payload) });
      } catch {
        aborted = true;
      }
    };

    const handler = (transition: HostHealthTransition): void => {
      void safeWrite("host-health", transition);
    };
    rt.hostHealthEmitter.on("transition", handler);

    const cleanup = (): void => {
      aborted = true;
      rt.hostHealthEmitter.off("transition", handler);
    };

    // Initial snapshot so clients don't wait for the first transition.
    await safeWrite("snapshot", { hosts: rt.hosts.list() });

    // Keep the response open until the client disconnects.
    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        cleanup();
        resolve();
      });
    });
  });
});

hostHealthSseRoutes.get("/system/circuit-state", (c) => {
  const rt = runtimeOrNull();
  if (!rt) return c.json({ error: "capabilities subsystem not initialized" }, 503);

  return streamSSE(c, async (stream) => {
    let aborted = false;
    const safeWrite = async (event: string, payload: unknown): Promise<void> => {
      if (aborted) return;
      try {
        await stream.writeSSE({ event, data: JSON.stringify(payload) });
      } catch {
        aborted = true;
      }
    };

    const handler = (transition: CircuitStateTransition): void => {
      void safeWrite("circuit-state", transition);
    };
    rt.circuitStateEmitter.on("transition", handler);

    const cleanup = (): void => {
      aborted = true;
      rt.circuitStateEmitter.off("transition", handler);
    };

    // No snapshot — breaker state is transient (derived from request flow).
    // Send a no-op `ready` frame so clients see the connection is alive.
    await safeWrite("ready", { ts: new Date().toISOString() });

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        cleanup();
        resolve();
      });
    });
  });
});
