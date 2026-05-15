/**
 * CRUD facade over `/api/hosts` for the Hosts settings tab + onboarding flow.
 * Backend route definitions live in `server/src/routes/system/hosts.ts`.
 *
 * Returns the full host list on every mutation (cheap — the list is small
 * and the source of truth is the on-disk JSON store). Errors are surfaced
 * as thrown `Error`s so the caller can wire a notification toast.
 */
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fetchJson } from "../../services/api.js";
import type { Host, HostService } from "../../types/capabilities.js";

export interface CreateHostDraft {
  label: string;
  hostname: string;
  services?: HostService[];
}

export interface UseHostsReturn {
  hosts: Host[];
  loading: boolean;
  refresh: () => Promise<void>;
  createDraft: (draft: CreateHostDraft) => Promise<Host>;
  update: (id: string, patch: Partial<Host>) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export function useHosts(): UseHostsReturn {
  const [hosts, setHosts] = useState<Host[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchJson<{ hosts: Host[] }>("/api/hosts");
      setHosts(data?.hosts ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const createDraft = useCallback(
    async (draft: CreateHostDraft): Promise<Host> => {
      const res = await apiFetch("/api/hosts", {
        method: "POST",
        body: JSON.stringify(draft),
      });
      if (!res.ok) {
        throw new Error(`Failed to create host: ${res.status}`);
      }
      const data = (await res.json()) as { host: Host };
      await refresh();
      return data.host;
    },
    [refresh],
  );

  const update = useCallback(
    async (id: string, patch: Partial<Host>): Promise<void> => {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        throw new Error(`Failed to update host: ${res.status}`);
      }
      await refresh();
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(`Failed to delete host: ${res.status}`);
      }
      await refresh();
    },
    [refresh],
  );

  return { hosts, loading, refresh, createDraft, update, remove };
}
