import { useEffect, useState } from "react";

export function useAuthBootstrapStatus(): { tokenFileExists: boolean | null } {
  const [tokenFileExists, set] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/system/auth-bootstrap-status");
        const data = (await res.json()) as { tokenFileExists: boolean };
        if (!cancelled) set(data.tokenFileExists);
      } catch {
        if (!cancelled) set(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return { tokenFileExists };
}
