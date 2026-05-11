import type { TokenHint } from "@bonobo/shared-schemas";
import { PortalError } from "../../../services/modelPortalApi.js";

// ---------------------------------------------------------------------------
// PortalError → store-side reaction. Every action's catch block routes the
// error here so we have a single place that decides: (a) is this a shape
// drift? surface the banner; (b) does it carry a tokenHint? open the prompt.
// Legacy plain Error values fall through with the tokenHint-compat read kept
// intact so the migration doesn't regress any flow.
// ---------------------------------------------------------------------------

export type PortalErrorSink = {
  openTokenPrompt: (reason: TokenHint) => void;
  setShapeDrift: (detail: { endpoint: string; detail: string }) => void;
};

export function routePortalError(err: unknown, sink: PortalErrorSink): void {
  if (err instanceof PortalError) {
    if (err.kind === "shape-drift") {
      sink.setShapeDrift({ endpoint: err.endpoint, detail: err.detail });
      return;
    }
    if (err.tokenHint) {
      sink.openTokenPrompt(err.tokenHint);
      return;
    }
    // http-error / network / unknown — intentionally silent; each caller
    // already console.error's before reaching here.
    return;
  }
  // Legacy compat: plain Error with `.tokenHint` attached (pre-PortalError
  // call sites). Preserves existing behaviour until those sites are gone.
  const hint = (err as { tokenHint?: TokenHint }).tokenHint;
  if (hint) sink.openTokenPrompt(hint);
}
