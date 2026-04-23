import { useEffect } from "react";
import { useModelsStore } from "../../../stores/modelsStore.js";

/** Runs the search whenever query/sort changes, debounced 250ms. */
export function useModelSearch(): void {
  const query = useModelsStore((s) => s.searchQuery);
  const sort = useModelsStore((s) => s.searchSort);
  const run = useModelsStore((s) => s.runSearch);
  useEffect(() => {
    const t = window.setTimeout(() => void run(), 250);
    return () => window.clearTimeout(t);
  }, [query, sort, run]);
}
