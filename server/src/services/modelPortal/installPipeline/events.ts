/**
 * Module-local EventEmitter for install pipeline progress.
 * Mirrors the modelPortal/events.ts pattern.
 */

import { EventEmitter } from "events";
import type { PipelineEvent } from "./types.js";

class InstallPipelineEvents extends EventEmitter {
  emitEvent(event: PipelineEvent): void {
    this.emit("event", event);
    this.emit(`run:${event.runId}`, event);
  }
}

export const installPipelineEvents = new InstallPipelineEvents();
