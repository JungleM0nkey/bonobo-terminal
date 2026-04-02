/**
 * Typed wrapper for the ta:auth-required window event.
 * This is the only custom event that stays on window.dispatchEvent
 * because it fires from non-React code (api.ts, chatService.ts).
 */

export function onAuthRequired(handler: () => void): () => void {
  window.addEventListener("ta:auth-required", handler);
  return () => window.removeEventListener("ta:auth-required", handler);
}

export function emitAuthRequired(): void {
  window.dispatchEvent(new CustomEvent("ta:auth-required"));
}
