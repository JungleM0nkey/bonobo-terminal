import { Alert } from "@bonobo/ui";
import { useModelsStore } from "../../../stores/modelsStore.js";

/**
 * Surfaces `searchError` from the models store — failures of the HF search
 * endpoint that shouldn't silently fall back to a different sort. Rendered
 * as a dismissible red alert strip at the top of the Models panel.
 *
 * Reuses the same placement slot as `<ShapeDriftBanner>` so both can render
 * above the sub-tabs without fighting for vertical space.
 */
export function SearchErrorBanner() {
  const searchError = useModelsStore((s) => s.searchError);
  const clearSearchError = useModelsStore((s) => s.clearSearchError);

  if (!searchError) return null;

  return (
    <Alert
      color="red"
      variant="light"
      withCloseButton
      onClose={clearSearchError}
      title={`Search failed (sort: ${searchError.sort})`}
    >
      {searchError.message}
    </Alert>
  );
}
