import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type { ModelGap } from "@bonobo/shared-schemas";

export function useModelGaps(): {
  fetch: (hostId?: string) => Promise<ModelGap[]>;
  loading: boolean;
} {
  const [loading, setLoading] = useState(false);
  const fetch_ = useCallback(async (hostId?: string) => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/onboarding/model-gaps", {
        method: "POST",
        body: JSON.stringify(hostId ? { hostId } : {}),
      });
      if (!res.ok) throw new Error(`model-gaps failed: ${res.status}`);
      const data = (await res.json()) as { data: ModelGap[] };
      return data.data;
    } finally {
      setLoading(false);
    }
  }, []);
  return { fetch: fetch_, loading };
}
