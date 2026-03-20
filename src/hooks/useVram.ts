import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../services/api";
import { VRAM_POLL_MS } from "../config/timing";

/** Poll GPU VRAM usage every 5s. */
export function useVram(): { usedMB: number; totalMB: number } | null {
  const [vram, setVram] = useState<{ usedMB: number; totalMB: number } | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const check = () => {
      apiFetch("/api/system/vram")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.usedMB != null && data?.totalMB != null) {
            setVram({ usedMB: data.usedMB, totalMB: data.totalMB });
          }
        })
        .catch(() => {});
    };

    check();
    intervalRef.current = setInterval(check, VRAM_POLL_MS);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, []);

  return vram;
}
