/**
 * Module-wide EventEmitter for the Models portal. Other modules (routes,
 * SSE handlers, knowledgeMapEvents) subscribe to it for download progress,
 * verifying/complete/error frames, and update-check notifications.
 *
 * Carved out of the monolith so any module that needs to emit doesn't have
 * to depend on the whole portal surface.
 */

import { EventEmitter } from "events";

export const modelPortalEvents = new EventEmitter();
