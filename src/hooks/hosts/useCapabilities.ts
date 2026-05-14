/**
 * Wraps `/api/capabilities` for the Capabilities settings tab.
 * Backend route definitions live in `server/src/routes/system/capabilities.ts`.
 *
 * `setBinding` enforces server-side compatibility validation
 * (`provider.offers ⊇ capability.requires`); on a 400 the response body
 * carries a human-readable error string which we forward to the caller.
 */
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fetchJson } from "../../services/api.js";
import type {
  BindingDescription,
  CapabilityId,
} from "../../types/capabilities.js";

export interface BindingPayload {
  hostId: string;
  providerId: string;
  model?: string;
}

export interface UseCapabilitiesReturn {
  capabilities: BindingDescription[];
  loading: boolean;
  refresh: () => Promise<void>;
  setBinding: (cap: CapabilityId, binding: BindingPayload) => Promise<void>;
  clearBinding: (cap: CapabilityId) => Promise<void>;
}

async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return typeof body?.error === "string" ? body.error : fallback;
  } catch {
    return fallback;
  }
}

export function useCapabilities(): UseCapabilitiesReturn {
  const [capabilities, setCapabilities] = useState<BindingDescription[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchJson<{ capabilities: BindingDescription[] }>(
        "/api/capabilities",
      );
      setCapabilities(data?.capabilities ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setBinding = useCallback(
    async (cap: CapabilityId, binding: BindingPayload): Promise<void> => {
      const res = await apiFetch(
        `/api/capabilities/${encodeURIComponent(cap)}/binding`,
        {
          method: "PUT",
          body: JSON.stringify(binding),
        },
      );
      if (!res.ok) {
        const msg = await extractErrorMessage(res, `HTTP ${res.status}`);
        throw new Error(msg);
      }
      await refresh();
    },
    [refresh],
  );

  const clearBinding = useCallback(
    async (cap: CapabilityId): Promise<void> => {
      const res = await apiFetch(
        `/api/capabilities/${encodeURIComponent(cap)}/binding`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const msg = await extractErrorMessage(res, `HTTP ${res.status}`);
        throw new Error(msg);
      }
      await refresh();
    },
    [refresh],
  );

  return { capabilities, loading, refresh, setBinding, clearBinding };
}
