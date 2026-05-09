import { useEffect } from "react";
import { fetchJson } from "../../../services/api.js";

// Boot-time check for available ik_llama.cpp updates. Fires the
// `ta:update-available` window CustomEvent which the right-panel update
// toast listens for (see right-panel/useUpdateAvailability.ts).
export function useUpdateCheck() {
  useEffect(() => {
    fetchJson<{ available: boolean; latest?: { build: number }; current?: { build: number } }>("/api/llama/updates/check")
      .then(async (data) => {
        if (data?.available && data.latest) {
          let currentBuild: string | number = data.current?.build ?? "unknown";
          if (!data.current) {
            // No managed build — try to get source build tag (e.g. "b4568-12-g93ae47e").
            try {
              const info = await fetchJson<{ sourceBuild?: { tag: string } }>("/api/llama/updates/info");
              if (info?.sourceBuild?.tag) currentBuild = info.sourceBuild.tag;
            } catch { /* non-fatal */ }
          }
          window.dispatchEvent(new CustomEvent("ta:update-available", {
            detail: { latestBuild: data.latest.build, currentBuild },
          }));
        }
      })
      .catch(() => {});
  }, []);
}
