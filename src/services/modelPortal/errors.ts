import type { TokenHint } from "@bonobo/shared-schemas";

// ---------------------------------------------------------------------------
// PortalError — first-class error class for every failure path out of the
// modelPortal client. `kind` is a discriminator the store branches on to
// decide whether to open the HF-token modal, surface a shape-drift banner,
// or render a generic toast.
//
// Silent `console.error` + swallow is explicitly the anti-pattern Cluster C
// prevents — every catch site that reaches the UI inspects `kind` and routes
// accordingly.
// ---------------------------------------------------------------------------

export type PortalErrorKind =
  | "shape-drift"
  | "needs-token"
  | "gated"
  | "ratelimit"
  | "http-error"
  | "network";

export class PortalError extends Error {
  readonly kind: PortalErrorKind;
  readonly endpoint: string;
  readonly detail: string;
  readonly status?: number;
  /**
   * Preserved for legacy callers. The store's older `try/catch` branches read
   * `err.tokenHint` directly — keep it populated on the auth-error kinds so
   * those call sites keep working during the migration.
   */
  readonly tokenHint: TokenHint | null;

  constructor(init: {
    kind: PortalErrorKind;
    endpoint: string;
    detail: string;
    status?: number;
    tokenHint?: TokenHint | null;
  }) {
    super(`${init.kind} @ ${init.endpoint}: ${init.detail}`);
    this.name = "PortalError";
    this.kind = init.kind;
    this.endpoint = init.endpoint;
    this.detail = init.detail;
    this.status = init.status;
    // Auth-error kinds populate tokenHint automatically so legacy store
    // branches that still read `err.tokenHint` keep behaving.
    this.tokenHint =
      init.tokenHint ??
      (init.kind === "needs-token" || init.kind === "gated" || init.kind === "ratelimit"
        ? (init.kind as TokenHint)
        : null);
  }
}
