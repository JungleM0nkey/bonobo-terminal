import { Alert } from "@bonobo/ui";
import { useModelsStore } from "../../../stores/modelsStore.js";

/**
 * Developer-facing banner that appears at the top of the Models panel when
 * any `apiXXX` call in `modelPortalApi.ts` threw `PortalError{kind:"shape-drift"}`.
 * Dismiss-only by design — the drift indicates the server is emitting a
 * shape the frontend schema doesn't accept, and silently auto-clearing the
 * warning would mask the regression. Surfaces the offending endpoint and
 * the first Zod-issue detail so the engineer can jump straight to the
 * server's route emit.
 */
export function ShapeDriftBanner() {
  const shapeDriftError = useModelsStore((s) => s.shapeDriftError);
  const clearShapeDriftError = useModelsStore((s) => s.clearShapeDriftError);

  if (!shapeDriftError) return null;

  return (
    <Alert
      color="red"
      variant="light"
      withCloseButton
      onClose={clearShapeDriftError}
      title="Developer error: backend schema drift"
    >
      Shape drift on <code>{shapeDriftError.endpoint}</code>. Detail:{" "}
      <code>{shapeDriftError.detail}</code>. Check the server build — its
      response no longer matches the shared schema declared in{" "}
      <code>@bonobo/shared-schemas</code>.
    </Alert>
  );
}
