/**
 * useMemoryBody — lazy-load the full body of a Qdrant memory chunk on
 * demand. The 3D-context graph response stopped inlining `fullContent` for
 * memory nodes after the 2026-05-11 redesign; clicking a memory node now
 * fires a single round-trip to GET /api/system/memory/:id.
 *
 * Results are cached in a session-scoped Map keyed by pointId. Memories
 * are immutable so no staleness logic is needed.
 */

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../services/api.js";

export interface MemoryBody {
  id: string;
  content: string;
  source?: string;
  createdAt?: string;
}

export interface UseMemoryBodyResult {
  data: MemoryBody | null;
  loading: boolean;
  error: string | null;
}

/** Module-scoped cache. Memory bodies are immutable, so cross-instance
 *  reuse is safe and the cache lifetime matches the page session. */
const cache = new Map<string, MemoryBody>();

const IDLE: UseMemoryBodyResult = { data: null, loading: false, error: null };

export function useMemoryBody(pointId: string | null | undefined): UseMemoryBodyResult {
  const [state, setState] = useState<UseMemoryBodyResult>(() => {
    if (!pointId) return IDLE;
    const cached = cache.get(pointId);
    if (cached) return { data: cached, loading: false, error: null };
    return { data: null, loading: true, error: null };
  });

  // Track the in-flight pointId so a stale response from an earlier ID
  // doesn't overwrite the current one when the user clicks rapidly.
  const inflightRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pointId) {
      setState(IDLE);
      inflightRef.current = null;
      return;
    }
    const cached = cache.get(pointId);
    if (cached) {
      setState({ data: cached, loading: false, error: null });
      inflightRef.current = null;
      return;
    }

    inflightRef.current = pointId;
    setState({ data: null, loading: true, error: null });

    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/api/system/memory/${encodeURIComponent(pointId)}`);
        if (cancelled || inflightRef.current !== pointId) return;
        if (!res.ok) {
          setState({
            data: null,
            loading: false,
            error: res.status === 404 ? "Memory not found" : `HTTP ${res.status}`,
          });
          return;
        }
        const body = (await res.json()) as MemoryBody;
        cache.set(pointId, body);
        setState({ data: body, loading: false, error: null });
      } catch (err) {
        if (cancelled || inflightRef.current !== pointId) return;
        setState({
          data: null,
          loading: false,
          error: err instanceof Error ? err.message : "Memory lookup failed",
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pointId]);

  return state;
}
