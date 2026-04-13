/** Delay before resetting "copied" / "ran" feedback state (ms) */
export const FEEDBACK_RESET_MS = 2000;

/** Toast notification display duration (ms) */
export const TOAST_DURATION_MS = 3000;

/** Toast fade-out animation duration (ms) */
export const TOAST_FADE_MS = 400;

/** Search input debounce (ms) */
export const SEARCH_DEBOUNCE_MS = 300;

/** SSE stream reconnect delay (ms) */
export const STREAM_RECONNECT_MS = 3000;

/** SSE read timeout — if no data (including heartbeats) within this window, reconnect (ms) */
export const SSE_READ_TIMEOUT_MS = 25_000;

/** Melmbox health check poll interval (ms) */
export const HEALTH_POLL_MS = 30_000;

/** Knowledge map refresh interval (ms) */
export const KMAP_POLL_MS = 60_000;

/** Memory graph debounce after streaming event (ms) */
export const GRAPH_DEBOUNCE_MS = 600;

/** Memory graph debounce after response completes (ms) */
export const GRAPH_POST_RESPONSE_MS = 1000;

/** Confirm-clear reset delay in sidebar (ms) */
export const CONFIRM_RESET_MS = 3000;

/** VRAM usage poll interval (ms) */
export const VRAM_POLL_MS = 5000;
