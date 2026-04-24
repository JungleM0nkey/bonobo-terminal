/**
 * Coarse event bus for the 2D knowledge-map SSE subscription.
 *
 * One event name — `"changed"` — fires whenever any input to
 * `buildKnowledgeMapPayload()` may have changed: LLM status, active preset,
 * embedding/summarizer availability, MCP server list, or Qdrant stats.
 * The SSE endpoint debounces bursts and re-computes the full payload on
 * each flush; subscribers don't carry per-field diff responsibility.
 *
 * Intentionally distinct from `modelPortalEvents` (which streams download
 * progress) and `llamaManager`'s own EventEmitter (which fires granular
 * process-lifecycle events). The map endpoint adapts all of those into
 * this one coarse channel.
 */
import { EventEmitter } from "node:events";

export type KnowledgeMapEvent = "changed";

class KnowledgeMapEventBus extends EventEmitter {}

export const knowledgeMapEvents = new KnowledgeMapEventBus();

// A default max-listener bump: the SSE route adds one listener per connected
// client, and the backend wiring in Phase B2 adds ~5 internal emitters.
// 50 keeps us clear of the Node.js leak warning at 10.
knowledgeMapEvents.setMaxListeners(50);

export function emitKnowledgeMapChanged(): void {
  knowledgeMapEvents.emit("changed");
}

/**
 * One-time wiring that forwards relevant events from existing emitters
 * (llamaManager, modelPortalEvents) into this coarse "changed" channel.
 *
 * Called exactly once from server/src/index.ts during startup. Kept here
 * rather than inline so the SSE test file can skip this bridge and drive
 * events directly via `emitKnowledgeMapChanged()`.
 */
let bridgesWired = false;
export function wireKnowledgeMapBridges(): void {
  if (bridgesWired) return;
  bridgesWired = true;

  void (async () => {
    const [{ llamaManager }, { modelPortalEvents }] = await Promise.all([
      import("./llama/llamaManager.js"),
      import("./modelPortal.js"),
    ]);

    // LLM status + preset changes.
    llamaManager.on("status", () => emitKnowledgeMapChanged());

    // Finishing a download adds a new installed model — reflects nothing in
    // the knowledge-map today, but cheap to wire and future-proof for when
    // we surface installed counts on the map.
    modelPortalEvents.on("download.complete", () => emitKnowledgeMapChanged());
  })().catch((err) => {
    // Don't crash the server if one of the emitters failed to import;
    // map stays on fallback polling.
    // eslint-disable-next-line no-console
    console.warn("[knowledgeMapEvents] failed to wire bridges:", err);
  });
}
