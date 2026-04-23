import { useEffect } from "react";
import { useModelsStore } from "../../../stores/modelsStore.js";

/** On mount: load installed + cached updates, then fire an update check. */
export function useModelDownloads(): void {
  const loadInstalled = useModelsStore((s) => s.loadInstalled);
  const loadUpdatesCached = useModelsStore((s) => s.loadUpdatesCached);
  const runUpdateCheck = useModelsStore((s) => s.runUpdateCheck);
  useEffect(() => {
    void loadInstalled();
    void loadUpdatesCached();
    void runUpdateCheck();
  }, [loadInstalled, loadUpdatesCached, runUpdateCheck]);
}
