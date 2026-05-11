// ---------------------------------------------------------------------------
// Module-scoped SSE controllers — not part of React/Zustand state to avoid
// serialization issues with AbortController.
// ---------------------------------------------------------------------------

const sseCtrls = new Map<string, AbortController>();

export const sseRegistry = {
  register(bundleId: string, ctrl: AbortController): void {
    sseCtrls.set(bundleId, ctrl);
  },
  abort(bundleId: string): void {
    const ctrl = sseCtrls.get(bundleId);
    if (ctrl) {
      ctrl.abort();
      sseCtrls.delete(bundleId);
    }
  },
  del(bundleId: string): void {
    sseCtrls.delete(bundleId);
  },
};
