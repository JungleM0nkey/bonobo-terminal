import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";

export function useBindingSuggestions(): {
  fetch: (hostId: string) => Promise<BindingSuggestion[]>;
  loading: boolean;
} {
  const [loading, setLoading] = useState(false);
  const fetch_ = useCallback(async (hostId: string) => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/onboarding/recommend-bindings", {
        method: "POST",
        body: JSON.stringify({ hostId }),
      });
      if (!res.ok) throw new Error(`recommend-bindings failed: ${res.status}`);
      const data = (await res.json()) as { data: BindingSuggestion[] };
      return data.data;
    } finally {
      setLoading(false);
    }
  }, []);
  return { fetch: fetch_, loading };
}
